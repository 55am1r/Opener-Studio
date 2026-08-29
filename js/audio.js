/* ================= audio.js — synth sounds, preview playback, export mixdown ================= */
"use strict";

const AudioEngine = {
  ctx: null,
  buffers: {},        // key -> AudioBuffer (music, introvidAudio, click)
  live: [],           // currently playing nodes (preview)

  ensureCtx() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  },

  dropBuffer(slot) {
    if (slot === "music") delete this.buffers.music;
    if (VIDEO_SLOTS.has(slot)) delete this.buffers[slot + "Audio"];
  },

  /* ---------- deterministic synth click (used for the cursor clicks) ---------- */
  synthClickData(sr) {
    const dur = 0.09, n = Math.floor(dur * sr);
    const L = new Float32Array(n), R = new Float32Array(n);
    const rnd = mulberry32(3);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.exp(-t / 0.012);
      const s = ((rnd() * 2 - 1) * 0.5 + Math.sin(2 * Math.PI * 2100 * t) * 0.5) * env * 0.5;
      L[i] = s; R[i] = s;
    }
    return { L, R, dur };
  },

  makeBuffer(ctx, data) {
    const buf = ctx.createBuffer(2, data.L.length, ctx.sampleRate);
    buf.copyToChannel(data.L, 0); buf.copyToChannel(data.R, 1);
    return buf;
  },

  getSynth(ctx, key) {
    const cacheKey = key + "@" + ctx.sampleRate;
    if (!this._synthCache) this._synthCache = {};
    if (!this._synthCache[cacheKey]) {
      this._synthCache[cacheKey] = this.makeBuffer(ctx, this.synthClickData(ctx.sampleRate));
    }
    return this._synthCache[cacheKey];
  },

  /* ---------- decoding uploads ---------- */
  async decode(slot) {
    const key = VIDEO_SLOTS.has(slot) ? slot + "Audio" : slot;
    if (this.buffers[key]) return this.buffers[key];
    const it = Assets.items[slot];
    if (!it) return null;
    try {
      const ab = await it.blob.arrayBuffer();
      const ctx = this.ensureCtx();
      const buf = await ctx.decodeAudioData(ab.slice(0));
      this.buffers[key] = buf;
      return buf;
    } catch (e) {
      console.warn("audio decode failed for", slot, e);
      return null;
    }
  },
  async preloadAll() {
    if (Assets.has("music")) await this.decode("music");
    if (Assets.has("introvid")) await this.decode("introvid");
  },

  /* ---------- the full sound plan, shared by preview & export ----------
     returns [{buffer, at, offset, dur, gain, fade:{from,to,fromGain,toGain} }] with absolute times.
     `tl` defaults to the full timeline; export passes a single-scene timeline for section exports. */
  async buildPlan(tl = computeTimeline()) {
    await this.preloadAll();
    const ctx = this.ensureCtx();
    const plan = [];
    for (const ev of tl.events) {
      if (ev.type === "click") plan.push({ buffer: this.getSynth(ctx, "click"), at: ev.t, gain: 0.8 });
    }
    // the logo-intro video plays its own soundtrack
    if (tl.introScene && this.buffers.introvidAudio) {
      plan.push({
        buffer: this.buffers.introvidAudio, at: tl.introScene.start,
        gain: 1.0, stopAt: tl.introScene.start + tl.introScene.dur,
      });
    }
    if (tl.musicStart != null && this.buffers.music) {
      const item = { buffer: this.buffers.music, at: tl.musicStart, gain: state.music.volume, rampIn: 0.5 };
      const end = tl.total;
      if (state.music.fadeOut) item.fade = { from: Math.max(tl.musicStart, end - 1.4), to: end };
      item.stopAt = end;
      plan.push(item);
    }
    return { plan, total: tl.total };
  },

  /* ---------- preview scheduling ---------- */
  async startPreview(fromT) {
    const ctx = this.ensureCtx();
    this.stopPreview();
    const { plan } = await this.buildPlan();
    const now = ctx.currentTime + 0.03;
    for (const p of plan) {
      const src = ctx.createBufferSource();
      src.buffer = p.buffer;
      const g = ctx.createGain();
      src.connect(g); g.connect(ctx.destination);
      const baseGain = p.gain != null ? p.gain : 1;
      const startDelay = p.at - fromT;
      let when = now + Math.max(0, startDelay);
      let offset = startDelay < 0 ? -startDelay : 0;
      if (offset >= p.buffer.duration) continue;
      if (p.stopAt != null && p.stopAt <= fromT) continue;
      g.gain.setValueAtTime(baseGain, when);
      if (p.rampIn && offset < p.rampIn) {
        g.gain.setValueAtTime(baseGain * (offset / p.rampIn || 0.001), when);
        g.gain.linearRampToValueAtTime(baseGain, when + (p.rampIn - offset));
      }
      if (p.fade) {
        const fFrom = now + (p.fade.from - fromT), fTo = now + (p.fade.to - fromT);
        if (fTo > now) {
          g.gain.setValueAtTime(baseGain, Math.max(now, fFrom));
          g.gain.linearRampToValueAtTime(0.0001, Math.max(now + 0.01, fTo));
        }
      }
      src.start(when, offset);
      if (p.stopAt != null) src.stop(now + (p.stopAt - fromT));
      this.live.push(src);
    }
  },
  stopPreview() {
    for (const s of this.live) { try { s.stop(); } catch (e) {} }
    this.live = [];
  },

  /* ---------- offline mixdown for export ---------- */
  async renderMixdown(totalSec, tl) {
    const { plan } = await this.buildPlan(tl);
    if (!plan.length) return null;
    const sr = 48000;
    const oc = new OfflineAudioContext(2, Math.ceil(totalSec * sr), sr);
    for (const p of plan) {
      if (p.at >= totalSec) continue;
      // resample-safe: buffers were decoded at 48k ctx; OfflineAudioContext resamples if needed
      const src = oc.createBufferSource();
      src.buffer = p.buffer;
      const g = oc.createGain();
      src.connect(g); g.connect(oc.destination);
      const baseGain = p.gain != null ? p.gain : 1;
      g.gain.setValueAtTime(p.rampIn ? 0.001 : baseGain, Math.max(0, p.at));
      if (p.rampIn) g.gain.linearRampToValueAtTime(baseGain, p.at + p.rampIn);
      if (p.fade) {
        g.gain.setValueAtTime(baseGain, Math.max(0, p.fade.from));
        g.gain.linearRampToValueAtTime(0.0001, Math.max(0.01, p.fade.to));
      }
      src.start(Math.max(0, p.at));
      const stopAt = Math.min(p.stopAt != null ? p.stopAt : totalSec, totalSec);
      try { src.stop(stopAt); } catch (e) {}
    }
    return await oc.startRendering();
  },
};
