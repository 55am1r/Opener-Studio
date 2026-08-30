/* ================= export.js — frame-accurate MP4 export via WebCodecs + mp4-muxer ================= */
"use strict";

const Exporter = {
  cancelled: false,

  sleep(ms) { return new Promise(r => setTimeout(r, ms)); },

  /* macrotask yield via MessageChannel — unlike setTimeout it is NOT throttled in
     background/occluded tabs, so long exports keep running at full speed */
  _mc: null, _mcQueue: [],
  yieldTask() {
    if (!this._mc) {
      this._mc = new MessageChannel();
      this._mc.port1.onmessage = () => { const r = this._mcQueue.shift(); if (r) r(); };
    }
    return new Promise((res) => { this._mcQueue.push(res); this._mc.port2.postMessage(0); });
  },

  // slot that backs a video scene (null for scenes drawn purely on canvas)
  videoSlotFor(name) { return name === "intro" ? "introvid" : name === "title" ? "titlevid" : null; },

  // a standalone timeline holding just one scene, shifted to start at 0 — used for section exports
  sceneTimeline(scene) {
    const s = Object.assign({}, scene, { start: 0, xfIn: false, fadeOutEnd: true });
    const isUI = s.name === "choose" || s.name === "title" || s.name === "episodes";
    return {
      scenes: [s], total: scene.dur,
      introScene: s.name === "intro" ? s : null,
      chooseScene: s.name === "choose" ? s : null,
      titleScene: s.name === "title" ? s : null,
      episodesScene: s.name === "episodes" ? s : null,
      playerScene: s.name === "player" ? s : null,
      nextepScene: s.name === "nextep" ? s : null,
      events: isUI && s.clickT != null ? [{ type: "click", t: s.clickT }] : [],
      musicStart: null,
    };
  },

  async seekVideo(video, t) {
    if (!video) return;
    const target = clamp(t, 0, Math.max(0, (video.duration || t) - 0.05));
    if (Math.abs(video.currentTime - target) < 0.004) return;
    await new Promise((res) => {
      let done = false;
      const finish = () => { if (!done) { done = true; video.removeEventListener("seeked", finish); res(); } };
      video.addEventListener("seeked", finish);
      try { video.currentTime = target; } catch (e) { finish(); }
      setTimeout(finish, 700);
    });
  },

  // choose the best supported encoder. tenBit prefers HEVC Main10 (10-bit) for less banding,
  // then HEVC Main (8-bit), then H.264 High. Returns {vCfg, muxCodec, tenBit, label} or null.
  async pickEncoder({ width, height, fps, bitrate, tenBit }) {
    const attempts = [];
    if (tenBit) {
      attempts.push({ codec: "hvc1.2.4.L153.B0", mux: "hevc", tenBit: true, label: "HEVC Main10 · 10-bit" });
      attempts.push({ codec: "hev1.2.4.L153.B0", mux: "hevc", tenBit: true, label: "HEVC Main10 · 10-bit" });
      attempts.push({ codec: "hvc1.1.6.L153.B0", mux: "hevc", tenBit: false, label: "HEVC Main · 8-bit" });
    }
    attempts.push({ codec: "avc1.640033", mux: "avc", tenBit: false, label: "H.264 High · 8-bit" });
    attempts.push({ codec: "avc1.4d0028", mux: "avc", tenBit: false, label: "H.264 Main · 8-bit" });
    for (const a of attempts) {
      const vCfg = { codec: a.codec, width, height, framerate: fps, bitrate, bitrateMode: "variable" };
      const sup = await VideoEncoder.isConfigSupported(vCfg).catch(() => ({ supported: false }));
      if (sup && sup.supported) return { vCfg, muxCodec: a.mux, tenBit: a.tenBit, label: a.label };
    }
    return null;
  },

  async exportVideo({ width = 1920, height = 1080, fps = 24, onProgress = () => {}, maxSeconds = null, timeline = null, bitrate = null, startSec = 0, endSec = null, tenBit = false } = {}) {
    this.cancelled = false;
    if (!("VideoEncoder" in window)) throw new Error("This browser has no WebCodecs — use Chrome or Edge to export.");

    const tl = timeline || computeTimeline();
    // export window [s,e] — full opener by default, or a trimmed range
    const fullTotal = tl.total;
    const s = Math.max(0, Math.min(startSec || 0, fullTotal));
    let e = endSec == null ? fullTotal : Math.min(endSec, fullTotal);
    if (e <= s) e = fullTotal;
    if (maxSeconds) e = Math.min(e, s + maxSeconds);
    const total = Math.max(1 / fps, e - s);
    const frames = Math.max(1, Math.round(total * fps));

    onProgress(0, "Mixing audio…");
    let audioBuf = null;
    try { audioBuf = await AudioEngine.renderMixdown(fullTotal, tl); } catch (e2) { console.warn("audio mixdown failed", e2); }

    // decide audio support
    let useAudio = false;
    const aCfg = { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
    if (audioBuf && "AudioEncoder" in window) {
      try { useAudio = (await AudioEncoder.isConfigSupported(aCfg)).supported; } catch (e) { useAudio = false; }
    }

    // video codec: prefer 10-bit HEVC when asked, with graceful fallback to 8-bit H.264
    const bps = bitrate || (height > 1080 ? 80_000_000 : 24_000_000);
    const enc = await this.pickEncoder({ width, height, fps, bitrate: bps, tenBit });
    if (!enc) {
      throw new Error(height > 1080
        ? "4K export isn’t supported by this browser’s encoder — try 1080p, or use Chrome/Edge."
        : "Video encoding isn’t supported in this browser — use Chrome or Edge.");
    }
    const vCfg = enc.vCfg;
    this.lastCodecLabel = enc.label; // surfaced in the done message

    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxOpts = {
      target,
      fastStart: "in-memory",
      firstTimestampBehavior: "offset",
      video: { codec: enc.muxCodec, width, height, frameRate: fps },
    };
    if (useAudio) muxOpts.audio = { codec: "aac", sampleRate: 48000, numberOfChannels: 2 };
    const muxer = new Mp4Muxer.Muxer(muxOpts);

    let encErr = null;
    const venc = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { encErr = e; },
    });
    venc.configure(vCfg);

    let aenc = null;
    if (useAudio) {
      aenc = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => { encErr = e; },
      });
      aenc.configure(aCfg);
      // feed the whole mixdown up-front (it is small compared to video)
      const ch0 = audioBuf.getChannelData(0);
      const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : ch0;
      const CH = 4800 * 2; // 0.2s chunks
      const startSample = Math.floor(s * 48000);
      const endSample = Math.min(audioBuf.length, Math.floor(e * 48000));
      for (let off = startSample; off < endSample; off += CH) {
        const n = Math.min(CH, endSample - off);
        const data = new Float32Array(n * 2);
        data.set(ch0.subarray(off, off + n), 0);
        data.set(ch1.subarray(off, off + n), n);
        const ad = new AudioData({
          format: "f32-planar", sampleRate: 48000,
          numberOfFrames: n, numberOfChannels: 2,
          timestamp: Math.round(((off - startSample) / 48000) * 1e6), data,
        });
        aenc.encode(ad);
        ad.close();
      }
    }

    // offscreen render canvas
    const cvs = document.createElement("canvas");
    cvs.width = width; cvs.height = height;
    const ctx = cvs.getContext("2d", { alpha: false });

    // prepare the video-backed scenes (intro / title) for precise seeking
    const vidScenes = tl.scenes
      .map((s) => ({ s, slot: this.videoSlotFor(s.name) }))
      .filter((x) => x.slot && Assets.videos[x.slot])
      .map((x) => ({ scene: x.s, video: Assets.videos[x.slot] }));
    for (const { video } of vidScenes) { video.pause(); video.muted = true; }

    try {
      for (let f = 0; f < frames; f++) {
        if (this.cancelled) throw new Error("cancelled");
        if (encErr) throw encErr;
        const t = s + f / fps; // absolute time within the (possibly trimmed) window
        for (const { scene, video } of vidScenes) {
          if (t >= scene.start && t <= scene.start + scene.dur) await this.seekVideo(video, t - scene.start);
        }
        Rdr.render(ctx, t, { timeline: tl, forExport: true });
        const vf = new VideoFrame(cvs, {
          timestamp: Math.round((f * 1e6) / fps),
          duration: Math.round(1e6 / fps),
        });
        venc.encode(vf, { keyFrame: f % (fps * 2) === 0 });
        vf.close();
        while (venc.encodeQueueSize > 6) await this.yieldTask();
        if (f % 3 === 0) {
          onProgress(f / frames, `Rendering frame ${f + 1} / ${frames}`);
          await this.yieldTask(); // let encoder callbacks & UI run
        }
      }
      onProgress(0.98, "Finalizing…");
      await venc.flush();
      if (aenc) await aenc.flush();
      muxer.finalize();
      if (encErr) throw encErr;
      return new Blob([target.buffer], { type: "video/mp4" });
    } finally {
      try { venc.close(); } catch (e) {}
      try { if (aenc) aenc.close(); } catch (e) {}
    }
  },
};

/* hidden hook used for automated testing: renders and POSTs the file to the dev server */
window.__exportForTest = async function (opts = {}) {
  const { seconds = null, width = 1280, height = 720, fps = 24, name = "test.mp4" } = opts;
  const blob = await Exporter.exportVideo({ width, height, fps, maxSeconds: seconds, onProgress: () => {} });
  const resp = await fetch("/__save?name=" + encodeURIComponent(name), { method: "POST", body: blob });
  return { size: blob.size, saved: await resp.text() };
};
