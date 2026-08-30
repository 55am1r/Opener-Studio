/* ================= app.js — UI wiring, preview playback, uploads, export dialog ================= */
"use strict";

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// is the element a text box you'd type spaces into? (untyped <input> defaults to text)
function isTextEntry(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const t = (el.getAttribute("type") || "text").toLowerCase();
    return !["checkbox", "radio", "range", "button", "submit", "reset", "file", "color", "number"].includes(t);
  }
  return false;
}

/* ---------------- preview playback ---------------- */
const Player = {
  t: 0, playing: false, raf: 0, lastNow: 0,
  tl: null, fullTl: null, mode: "full", activeScene: null, sectionScene: null,
  canvas: null, ctx: null,

  init() {
    this.canvas = $("#preview");
    this.ctx = this.canvas.getContext("2d", { alpha: false, desynchronized: true });
    this.sizeCanvas();
    this.refreshTimeline();
    if (!this.activeScene && this.fullTl.scenes[0]) this.activeScene = this.fullTl.scenes[0].name;
  },
  // render the preview at its displayed size (not a fixed 1920×1080) — big per-frame win
  sizeCanvas() {
    const wrap = this.canvas.parentElement;
    const cssW = (wrap && wrap.clientWidth) || 960;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cap = document.fullscreenElement ? 2560 : 1600; // sharper when fullscreen
    const w = Math.max(640, Math.min(cap, Math.round(cssW * dpr)));
    const h = Math.round((w * 9) / 16);
    if (this.canvas.width !== w) { this.canvas.width = w; this.canvas.height = h; }
  },
  refreshTimeline() {
    this.fullTl = computeTimeline();
    if (this.mode === "section") {
      let scene = this.fullTl.scenes.find((s) => s.name === this.activeScene) || this.fullTl.scenes[0];
      this.sectionScene = scene || null;
      this.tl = scene ? Exporter.sceneTimeline(scene) : this.fullTl;
    } else {
      this.sectionScene = null;
      this.tl = this.fullTl;
    }
    this.t = clamp(this.t, 0, this.tl.total);
    $("#scrub").max = Math.round(this.tl.total * 1000);
    this.updateUI();
    renderChips();
    updateTrimBar();
  },
  // switch preview tab (full opener <-> current section), keeping the same moment
  setMode(mode) {
    if (mode === this.mode) return;
    const wasPlaying = this.playing;
    this.pause();
    const globalT = (this.mode === "section" && this.sectionScene) ? this.sectionScene.start + this.t : this.t;
    this.mode = mode;
    $$(".ptab").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    this.refreshTimeline();
    this.t = (mode === "section" && this.sectionScene)
      ? clamp(globalT - this.sectionScene.start, 0, this.tl.total)
      : clamp(globalT, 0, this.tl.total);
    this.seek(this.t);
    if (wasPlaying) this.play();
  },
  // the section being edited drives the "This section" tab
  setActiveScene(name, fromStart = false) {
    if (!name || name === this.activeScene) { if (this.mode === "full") this.updateUI(); return; }
    this.activeScene = name;
    if (this.mode === "section") {
      this.refreshTimeline();
      this.seek(fromStart ? 0 : this.t);
    } else {
      this.updateUI(); // just move the chip highlight
    }
  },
  renderFrame() {
    Rdr.render(this.ctx, this.t, { timeline: this.tl });
    this.updateUI();
  },
  updateUI() {
    $("#curTime").textContent = this.t.toFixed(1);
    $("#totTime").textContent = this.tl.total.toFixed(1);
    const scrub = $("#scrub");
    scrub.value = Math.round(this.t * 1000);
    const pct = this.tl.total > 0 ? (this.t / this.tl.total) * 100 : 0;
    scrub.style.background = `linear-gradient(to right, var(--red) ${pct}%, #2a2a31 ${pct}%)`;
    $$("#sceneChips .chip").forEach((chip) => {
      const s = this.fullTl.scenes[+chip.dataset.i];
      const active = this.mode === "section"
        ? (s && s.name === this.activeScene)
        : (s && this.t >= s.start && this.t < s.start + s.dur);
      chip.classList.toggle("active", !!active);
    });
  },

  videoScenes() {
    return [
      [Assets.videos.introvid, this.tl.introScene],
      [Assets.videos.titlevid, this.tl.titleScene],
    ].filter(([v, sc]) => v && sc);
  },
  syncVideos() {
    for (const [v, sc] of this.videoScenes()) {
      const inScene = this.t >= sc.start - 0.05 && this.t < sc.start + sc.dur;
      if (this.playing && inScene) {
        v.muted = true; // audio comes from the mixdown plan via WebAudio for consistency
        const want = clamp(this.t - sc.start, 0, Math.max(0, (v.duration || 1) - 0.05));
        if (v.paused) { try { v.currentTime = want; } catch (e) {} v.play().catch(() => {}); }
        else if (Math.abs(v.currentTime - want) > 0.3) { try { v.currentTime = want; } catch (e) {} }
      } else if (!v.paused) {
        v.pause();
      }
    }
  },

  async play() {
    if (this.playing) return;
    if (this.t >= this.tl.total - 0.05) this.t = 0;
    this.playing = true;
    $("#btnPlay").innerHTML = '<i class="fa-solid fa-pause"></i>';
    await AudioEngine.startPreview(this.t);
    this.lastNow = performance.now();
    const loop = (now) => {
      if (!this.playing) return;
      this.t += Math.min(0.1, (now - this.lastNow) / 1000); // clamp dt so a stall doesn't jump the playhead
      this.lastNow = now;
      if (this.t >= this.tl.total) {
        this.t = this.tl.total;
        this.renderFrame();
        this.pause(true);
        return;
      }
      this.syncVideos();
      this.renderFrame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  },
  pause(atEnd = false) {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    $("#btnPlay").innerHTML = '<i class="fa-solid fa-play"></i>';
    AudioEngine.stopPreview();
    for (const [v] of this.videoScenes()) { if (!v.paused) v.pause(); }
    if (atEnd) return;
  },
  toggle() { this.playing ? this.pause() : this.play(); },
  async seek(t) {
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.t = clamp(t, 0, this.tl.total);
    for (const [v, sc] of this.videoScenes()) {
      if (this.t < sc.start - 0.5 || this.t >= sc.start + sc.dur) continue;
      const want = clamp(this.t - sc.start, 0, Math.max(0, (v.duration || 1) - 0.05));
      try { v.currentTime = want; } catch (e) {}
      if (!v._seekWired) {
        v._seekWired = true;
        v.addEventListener("seeked", () => { if (!this.playing) this.renderFrame(); });
      }
    }
    this.renderFrame();
    if (wasPlaying) this.play();
  },
};

/* ---------------- scene chips ---------------- */
function renderChips() {
  const wrap = $("#sceneChips");
  wrap.innerHTML = "";
  const names = { intro: "1 · Intro", choose: "2 · Choose", title: "3 · Title", episodes: "4 · Episodes", player: "5 · Player", nextep: "6 · Next" };
  (Player.fullTl || Player.tl).scenes.forEach((s, i) => {
    const el = document.createElement("button");
    el.className = "chip";
    el.dataset.i = i;
    el.textContent = Player.mode === "section" ? names[s.name] : `${names[s.name]}  ${s.start.toFixed(1)}s`;
    el.onclick = () => {
      if (Player.mode === "section") Player.setActiveScene(s.name, true);
      else Player.seek(s.start + 0.05);
    };
    wrap.appendChild(el);
  });
  Player.updateUI();
}

/* ---------------- trim (export a range of the full opener) ---------------- */
function trimTotal() { return (Player.fullTl && Player.fullTl.total) || 0; }
function updateTrimBar() {
  const bar = $("#trimBar");
  if (!bar) return;
  bar.hidden = Player.mode !== "full"; // only under the Full opener tab
  const en = !!(state.trim && state.trim.enabled);
  const total = trimTotal();
  if (!state.trim) state.trim = { enabled: false, from: 0, to: total };
  if (state.trim.to <= 0 || state.trim.to > total) state.trim.to = total;
  state.trim.from = clamp(state.trim.from, 0, Math.max(0, state.trim.to - 0.5));
  const chk = $("#trimEnable"), fromInp = $("#trimFrom"), toInp = $("#trimTo");
  chk.checked = en;
  bar.classList.toggle("off", !en);
  fromInp.max = total; toInp.max = total;
  fromInp.value = state.trim.from.toFixed(1);
  toInp.value = state.trim.to.toFixed(1);
  fromInp.disabled = toInp.disabled = !en;
  $$("#trimBar .grab").forEach((b) => (b.disabled = !en));
  $("#trimHint").textContent = en
    ? `Exports ${(state.trim.to - state.trim.from).toFixed(1)}s of ${total.toFixed(1)}s`
    : "Only the trimmed range exports.";
}
function wireTrim() {
  $("#trimEnable").addEventListener("change", (e) => {
    state.trim.enabled = e.target.checked;
    if (state.trim.enabled && state.trim.to <= state.trim.from) { state.trim.from = 0; state.trim.to = trimTotal(); }
    saveState(); updateTrimBar();
  });
  const set = (which, v) => {
    const total = trimTotal();
    if (which === "from") v = clamp(v, 0, state.trim.to - 0.5);
    else v = clamp(v, state.trim.from + 0.5, total);
    state.trim[which] = parseFloat(v.toFixed(1));
    saveState(); updateTrimBar();
  };
  $$("#trimBar .stepper").forEach((st) => {
    const which = st.dataset.trim;
    const inp = st.querySelector("input");
    makeScrubbable(inp);
    st.querySelector(".step-dn").onclick = () => set(which, state.trim[which] - 0.5);
    st.querySelector(".step-up").onclick = () => set(which, state.trim[which] + 0.5);
    inp.addEventListener("change", () => {
      const v = parseFloat(inp.value);
      set(which, isNaN(v) ? state.trim[which] : v);
    });
  });
  // grab the current playhead into In / Out
  $$("#trimBar .grab").forEach((b) => (b.onclick = () => set(b.dataset.grab, Player.t)));
}

/* ---------------- generic input bindings ---------------- */
function applyBindings() {
  $$("[data-bind]").forEach((el) => {
    const path = el.dataset.bind, type = el.dataset.type;
    const val = getPath(state, path);
    if (type === "check") el.checked = !!val;
    else el.value = val;
    if (el._wired) return;
    el._wired = true;
    const evt = el.tagName === "SELECT" || type === "check" ? "change" : "input";
    el.addEventListener(evt, () => {
      let v = el.value;
      if (type === "num") v = parseFloat(v);
      if (type === "check") v = el.checked;
      setPath(state, path, v);
      onStateChanged(path);
    });
  });
  updateValueLabels();
}
function updateValueLabels() { /* values now shown inside the number steppers */ }

/* DaVinci-style scrubbing: click-drag left/right on a value field to change it live.
   Works on every stepper — it just sets the field and fires input+change, which the
   field's own listeners already turn into a state update. Double-click still lets you type. */
function makeScrubbable(inp) {
  if (!inp || inp._scrub) return;
  inp._scrub = true;
  inp.classList.add("scrub");
  const step = parseFloat(inp.step) || 1;
  const min = parseFloat(inp.min), max = parseFloat(inp.max);
  const dec = (String(step).split(".")[1] || "").length;

  inp.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || inp.disabled) return;
    const startX = e.clientX;
    const startVal = parseFloat(inp.value) || 0;
    let moved = false;

    // listeners live ONLY for this drag; removed on pointerup so nothing lingers
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (!moved) {
        if (Math.abs(dx) < 3) return;            // small threshold: distinguish click from drag
        moved = true;
        inp.blur();                              // leave text-edit — we're scrubbing, not typing
        document.body.classList.add("scrubbing");
      }
      const pxPerStep = ev.shiftKey ? 18 : 6;    // hold Shift for fine control
      let v = startVal + Math.round(dx / pxPerStep) * step;
      if (!isNaN(min)) v = Math.max(min, v);
      if (!isNaN(max)) v = Math.min(max, v);
      v = parseFloat(v.toFixed(dec));
      if (String(v) !== inp.value) {
        inp.value = v;
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        inp.dispatchEvent(new Event("change", { bubbles: true }));
      }
      ev.preventDefault();
    };
    const onUp = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      document.body.classList.remove("scrubbing");
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);       // safety: window loses focus mid-drag
  });
}

/* +/- steppers (replace range sliders); the number input carries the data-bind.
   Per-image adjustment steppers ([data-adj]) are wired separately by wireAdjControl. */
function wireSteppers() {
  $$(".stepper:not([data-adj])").forEach((st) => {
    if (st._wired) return;
    st._wired = true;
    const inp = st.querySelector("input");
    const min = parseFloat(inp.min), max = parseFloat(inp.max), step = parseFloat(inp.step) || 1;
    const dec = (String(step).split(".")[1] || "").length;
    const clampVal = (v) => {
      if (!isNaN(min)) v = Math.max(min, v);
      if (!isNaN(max)) v = Math.min(max, v);
      return parseFloat(v.toFixed(dec));
    };
    const commit = (v) => { inp.value = clampVal(v); inp.dispatchEvent(new Event("input", { bubbles: true })); };
    makeScrubbable(inp);
    st.querySelector(".step-dn").onclick = () => commit((parseFloat(inp.value) || 0) - step);
    st.querySelector(".step-up").onclick = () => commit((parseFloat(inp.value) || 0) + step);
    inp.addEventListener("change", () => {
      const v = parseFloat(inp.value);
      commit(isNaN(v) ? (isNaN(min) ? 0 : min) : v);
    });
  });
}
function onStateChanged() {
  saveState();
  updateValueLabels();
  Player.refreshTimeline();
  Player.renderFrame();
}

/* ---------------- per-image adjustment (choose cards & episodes) ---------------- */
function adjControlHTML() {
  const row = (label, field, min, max, step) =>
    `<label class="row"><span>${label}</span><div class="stepper" data-adj="${field}" data-min="${min}" data-max="${max}" data-step="${step}">` +
    `<button type="button" class="step step-dn" tabindex="-1">−</button>` +
    `<input type="number" min="${min}" max="${max}" step="${step}">` +
    `<button type="button" class="step step-up" tabindex="-1">＋</button></div></label>`;
  return `<details class="adj-ed"><summary><i class="fa-solid fa-sliders"></i> Image adjustment</summary>` +
    row("Zoom", "zoom", 1, 3, 0.1) + row("Position X", "fx", 0, 1, 0.1) + row("Position Y", "fy", 0, 1, 0.1) +
    `</details>`;
}
function wireAdjControl(div, obj) {
  if (!obj.adj) obj.adj = imgAdj();
  div.querySelectorAll(".adj-ed .stepper").forEach((st) => {
    const field = st.dataset.adj;
    const min = parseFloat(st.dataset.min), max = parseFloat(st.dataset.max), step = parseFloat(st.dataset.step);
    const dec = (String(step).split(".")[1] || "").length;
    const inp = st.querySelector("input");
    inp.value = obj.adj[field];
    const commit = (v) => {
      v = parseFloat(Math.min(max, Math.max(min, v)).toFixed(dec));
      obj.adj[field] = v; inp.value = v;
      onStateChanged();
    };
    makeScrubbable(inp);
    st.querySelector(".step-dn").onclick = () => commit((parseFloat(inp.value) || 0) - step);
    st.querySelector(".step-up").onclick = () => commit((parseFloat(inp.value) || 0) + step);
    inp.addEventListener("change", () => { const v = parseFloat(inp.value); commit(isNaN(v) ? min : v); });
  });
}

/* ---------------- cards editor ---------------- */
function renderCardsEditor() {
  const wrap = $("#cardsEditor");
  wrap.innerHTML = "";
  const cards = state.choose.cards;
  state.choose.selected = clamp(state.choose.selected, 0, cards.length - 1);
  cards.forEach((card, i) => {
    const slot = card.img;
    const div = document.createElement("div");
    div.className = "card-ed";
    div.innerHTML = `
      <div class="card-head">
        <img class="cthumb" id="thumb-${slot}" alt="">
        <b>Card ${i + 1}</b>
        <button class="btn tiny" data-file="${slot}" data-accept="image/*">Photo…</button>
        <label class="pick"><input type="radio" name="pickCard" ${state.choose.selected === i ? "checked" : ""}> cursor picks</label>
        <button class="btn tiny del" title="Remove card" ${cards.length <= 2 ? "disabled" : ""}><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="fields">
        <input type="text" placeholder="Label" value="${escapeAttr(card.label)}" data-k="label">
        <input type="text" placeholder="Badge (optional)" value="${escapeAttr(card.badge)}" data-k="badge">
      </div>
      ${adjControlHTML()}`;
    wrap.appendChild(div);
    wireAdjControl(div, card);
    div.querySelector('input[type="radio"]').addEventListener("change", () => {
      state.choose.selected = i; onStateChanged();
    });
    div.querySelector(".del").addEventListener("click", async () => {
      await Assets.remove(card.img);
      cards.splice(i, 1);
      if (state.choose.selected >= cards.length) state.choose.selected = cards.length - 1;
      else if (state.choose.selected > i) state.choose.selected--;
      renderCardsEditor(); onStateChanged();
    });
    div.querySelectorAll("[data-k]").forEach((inp) => {
      inp.addEventListener("input", () => { card[inp.dataset.k] = inp.value; onStateChanged(); });
    });
    updateThumb(slot);
  });
  wireFileButtons();
}

/* ---------------- episodes editor ---------------- */
function autoEpisodeLabel() {
  const eps = state.episodes.eps;
  if (!eps.length) return;
  const i = clamp(state.episodes.selected, 0, eps.length - 1);
  state.player.episode = `S01:E${String(i + 1).padStart(2, "0")} “${(eps[i].title || "").toUpperCase()}”`;
  const inp = $('[data-bind="player.episode"]');
  if (inp) inp.value = state.player.episode;
}

function renderEpisodesEditor() {
  const wrap = $("#episodesEditor");
  wrap.innerHTML = "";
  const eps = state.episodes.eps;
  state.episodes.selected = clamp(state.episodes.selected, 0, eps.length - 1);
  eps.forEach((ep, i) => {
    const slot = ep.img;
    const div = document.createElement("div");
    div.className = "card-ed";
    div.innerHTML = `
      <div class="card-head">
        <img class="cthumb ep" id="thumb-${slot}" alt="">
        <b>Ep ${i + 1}</b>
        <button class="btn tiny" data-file="${slot}" data-accept="image/*">Photo…</button>
        <label class="pick"><input type="radio" name="pickEp" ${state.episodes.selected === i ? "checked" : ""}> cursor picks</label>
        <button class="btn tiny del" title="Remove episode" ${eps.length <= 2 ? "disabled" : ""}><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="fields">
        <input type="text" placeholder="Event title" value="${escapeAttr(ep.title)}" data-k="title">
        <input type="text" placeholder="Length" value="${escapeAttr(ep.len)}" data-k="len" class="lenf">
      </div>
      <div class="fields">
        <input type="text" placeholder="One-line description (optional)" value="${escapeAttr(ep.desc)}" data-k="desc">
      </div>
      ${adjControlHTML()}`;
    wrap.appendChild(div);
    wireAdjControl(div, ep);
    div.querySelector('input[type="radio"]').addEventListener("change", () => {
      state.episodes.selected = i; autoEpisodeLabel(); onStateChanged();
    });
    div.querySelector(".del").addEventListener("click", async () => {
      await Assets.remove(ep.img);
      eps.splice(i, 1);
      if (state.episodes.selected >= eps.length) state.episodes.selected = eps.length - 1;
      else if (state.episodes.selected > i) state.episodes.selected--;
      autoEpisodeLabel();
      renderEpisodesEditor(); onStateChanged();
    });
    div.querySelectorAll("[data-k]").forEach((inp) => {
      inp.addEventListener("input", () => {
        ep[inp.dataset.k] = inp.value;
        if (inp.dataset.k === "title" && i === state.episodes.selected) autoEpisodeLabel();
        onStateChanged();
      });
    });
    updateThumb(slot);
  });
  wireFileButtons();
}

/* ---------------- title stars (clickable, bordered vs filled) ---------------- */
function renderStarPicker() {
  const wrap = $("#starPicker");
  if (!wrap) return;
  wrap.innerHTML = "";
  for (let i = 0; i < 5; i++) {
    const on = i < state.title.stars;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "starbtn" + (on ? " on" : "");
    b.innerHTML = on ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
    b.onclick = () => {
      // clicking the current top star clears it, so 1..5 and 0 are all reachable
      state.title.stars = state.title.stars === i + 1 ? i : i + 1;
      renderStarPicker();
      onStateChanged();
    };
    wrap.appendChild(b);
  }
}

/* ---------------- next-episode placement grid (9 icons) ---------------- */
const NEXT_POSITIONS = [
  "top-left", "top-center", "top-right",
  "middle-left", "center", "middle-right",
  "bottom-left", "bottom-center", "bottom-right",
];
function updateNextSizeUI() {
  const row = $("#posterScaleRow");
  if (row) row.style.display = state.nextep.size === "poster" ? "" : "none";
}
function renderNextPlacement() {
  const wrap = $("#nextPlacement");
  if (!wrap) return;
  wrap.innerHTML = "";
  const colX = { left: 7, center: 15.5, right: 24 };
  const rowY = { top: 6, middle: 11, bottom: 16 };
  NEXT_POSITIONS.forEach((pos) => {
    let row = "middle", col = "center";
    if (pos !== "center") { const p = pos.split("-"); row = p[0]; col = p[1]; }
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pos-cell" + (state.nextep.placement === pos ? " on" : "");
    b.title = pos.replace("-", " ");
    b.innerHTML =
      `<svg width="40" height="28" viewBox="0 0 40 28" aria-hidden="true">` +
      `<rect x="3" y="3" width="34" height="22" rx="6" fill="none" stroke="currentColor" stroke-width="2"/>` +
      `<rect x="${colX[col]}" y="${rowY[row]}" width="9" height="6" rx="2" fill="currentColor"/></svg>`;
    b.onclick = () => { state.nextep.placement = pos; renderNextPlacement(); onStateChanged(); };
    wrap.appendChild(b);
  });
}

function escapeAttr(s) { return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }

const EMPTY_GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
function updateThumb(slot) {
  const img = document.getElementById("thumb-" + slot);
  const it = Assets.items[slot];
  if (img) {
    if (it && it.url) { img.src = it.url; img.hidden = false; }
    else if (slot === "titlebg") { img.hidden = true; }
    else { img.src = EMPTY_GIF; }
  }
  const fn = document.getElementById("fname-" + slot);
  if (fn) fn.textContent = it ? it.name : "—";
}
// title now has one merged upload slot backed by either titlevid or titlebg
function updateTitleMedia() {
  const vid = Assets.items["titlevid"], img = Assets.items["titlebg"];
  const it = vid || img;
  const fn = $("#fname-titlemedia"); if (fn) fn.textContent = it ? it.name : "—";
  const thumb = $("#thumb-titlebg");
  if (thumb) {
    if (img && img.url) { thumb.src = img.url; thumb.hidden = false; }
    else thumb.hidden = true;
  }
}
function refreshAllFileUI() {
  ["introvid", "nextepimg"].forEach(updateThumb);
  updateTitleMedia();
  state.choose.cards.forEach((c) => updateThumb(c.img));
  state.episodes.eps.forEach((e) => updateThumb(e.img));
}

/* ---------------- file uploads ---------------- */
function wireFileButtons() {
  $$("[data-file]").forEach((btn) => {
    if (btn._wired) return;
    btn._wired = true;
    btn.addEventListener("click", () => {
      const input = $("#hiddenFile");
      input.accept = btn.dataset.accept || "*/*";
      input.onchange = async () => {
        const f = input.files[0];
        input.value = "";
        if (!f) return;
        btn.textContent = "…";
        const slot = btn.dataset.file;
        if (slot === "titlemedia") {
          // one upload → route to the video or the photo slot, clearing the other
          const isVideo = /^video\//.test(f.type) || /\.(mp4|mov|webm|m4v)$/i.test(f.name);
          await Assets.remove(isVideo ? "titlebg" : "titlevid");
          await Assets.put(isVideo ? "titlevid" : "titlebg", f, f.name);
        } else {
          await Assets.put(slot, f, f.name);
        }
        btn.textContent = slot.startsWith("card") ? "Photo…" : "Upload…";
        // the logo intro's own length drives the intro scene length
        if (slot === "introvid" && Assets.videoMeta.introvid) {
          state.intro.duration = clamp(Assets.videoMeta.introvid.duration || state.intro.duration, 0.5, 30);
        }
        refreshAllFileUI();
        onStateChanged();
      };
      input.click();
    });
  });
}

/* ---------------- demo project ---------------- */
async function loadDemo() {
  const files = [
    ["card1", "samples/card1.jpg"], ["card2", "samples/card2.jpg"], ["card3", "samples/card3.jpg"],
    ["titlebg", "samples/title-bg.jpg"], ["introvid", "samples/clip.mp4"], ["nextepimg", "samples/ep5.jpg"],
    ["ep1", "samples/ep1.jpg"], ["ep2", "samples/ep2.jpg"], ["ep3", "samples/ep3.jpg"],
    ["ep4", "samples/ep4.jpg"], ["ep5", "samples/ep5.jpg"], ["ep6", "samples/ep6.jpg"],
  ];
  const btn = $("#btnDemo");
  btn.disabled = true; btn.textContent = "Loading…";
  try {
    for (const [slot, url] of files) {
      const r = await fetch(url);
      if (!r.ok) throw new Error("fetch failed " + url);
      const blob = await r.blob();
      await Assets.put(slot, blob, url.split("/").pop());
    }
    state = DEFAULT_STATE();
    state.intro.duration = clamp(Assets.videoMeta.introvid ? Assets.videoMeta.introvid.duration : 4, 0.5, 30);
    state.nextep.enabled = true;
    autoEpisodeLabel();
    saveState();
    applyBindings();
    renderCardsEditor();
    renderEpisodesEditor();
    renderStarPicker();
    renderNextPlacement();
    updateNextSizeUI();
    refreshAllFileUI();
    Player.refreshTimeline();
    Player.seek(0);
  } catch (e) {
    alert("Could not load the demo files — run the app via serve.py (see README) or upload your own photos.\n" + e.message);
  }
  btn.disabled = false; btn.textContent = "Load demo project";
}

/* ---------------- export dialog ---------------- */
const ExportUI = {
  lastBlobUrl: null,
  setDefaultName() {
    const slug = (state.title.title || "opener").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const el = $("#expName");
    if (el) el.value = slug || "wedding-opener";
  },
  resetForm() {
    $("#exportForm").hidden = false;
    $("#exportProgress").hidden = true;
    $("#exportDone").hidden = true;
  },
  saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  },
  bitrateFor(h) {
    const is4k = h > 1080;
    const table = {
      std:   is4k ? 40_000_000  : 14_000_000,
      high:  is4k ? 80_000_000  : 28_000_000,
      vhigh: is4k ? 120_000_000 : 45_000_000,
      max:   is4k ? 180_000_000 : 70_000_000,
    };
    return table[$("#expQuality").value] || table.high;
  },
  async start() {
    const w = parseInt($("#expRes").value, 10);
    const h = w === 3840 ? 2160 : 1080;
    const fps = parseInt($("#expFps").value, 10);
    const base = ($("#expName").value.trim() || "wedding-opener");
    const mode = $("#expMode").value;
    const bitrate = this.bitrateFor(h);
    const tenBit = !!($("#exp10bit") && $("#exp10bit").checked);
    $("#exportForm").hidden = true;
    $("#exportProgress").hidden = false;
    Player.pause();
    try {
      if (mode === "sections") {
        const scenes = computeTimeline().scenes;
        const n = scenes.length;
        if (!n) throw new Error("No scenes are enabled to export.");
        const saved = [];
        for (let i = 0; i < n; i++) {
          const sc = scenes[i];
          const blob = await Exporter.exportVideo({
            width: w, height: h, fps, bitrate, tenBit, timeline: Exporter.sceneTimeline(sc),
            onProgress: (p, msg) => {
              $("#expBar").style.width = Math.round(((i + p) / n) * 100) + "%";
              $("#expStatus").textContent = `Section ${i + 1}/${n} · ${sc.name} — ${msg}`;
            },
          });
          const fname = `${base}-${i + 1}-${sc.name}.mp4`;
          this.saveBlob(blob, fname);
          saved.push(fname);
          await Exporter.sleep(400); // give each download a moment to start
        }
        $("#exportProgress").hidden = true;
        $("#exportDone").hidden = false;
        $("#expDownload").style.display = "none";
        $("#expDoneMsg").textContent = `Done — ${saved.length} section files (${Exporter.lastCodecLabel}) saved to your Downloads.`;
      } else {
        // full opener — honour the trim range if enabled
        const trim = (state.trim && state.trim.enabled) ? state.trim : null;
        const blob = await Exporter.exportVideo({
          width: w, height: h, fps, bitrate, tenBit,
          startSec: trim ? trim.from : 0,
          endSec: trim ? trim.to : null,
          onProgress: (p, msg) => {
            $("#expBar").style.width = Math.round(p * 100) + "%";
            $("#expStatus").textContent = msg;
          },
        });
        if (this.lastBlobUrl) URL.revokeObjectURL(this.lastBlobUrl);
        this.lastBlobUrl = URL.createObjectURL(blob);
        const a = $("#expDownload");
        a.href = this.lastBlobUrl; a.download = base + ".mp4"; a.style.display = "";
        a.click(); // trigger the save immediately
        $("#exportProgress").hidden = true;
        $("#exportDone").hidden = false;
        $("#expDoneMsg").textContent = `Done — ${base}.mp4 · ${Exporter.lastCodecLabel} · ${(blob.size / 1e6).toFixed(1)} MB, saved to your Downloads.`;
      }
    } catch (e) {
      $("#exportProgress").hidden = true;
      $("#exportForm").hidden = false;
      if (String(e.message) !== "cancelled") alert("Export failed: " + e.message);
    }
  },
};

/* ---------------- boot ---------------- */
(async function boot() {
  loadState();
  await Assets.openDB();
  await Assets.loadAll();
  try {
    await document.fonts.load('80px Anton');
    await document.fonts.load('900 20px "Font Awesome 6 Free"'); // for the hand cursor drawn on canvas
    await document.fonts.ready;
  } catch (e) {}

  Player.init();
  applyBindings();
  renderCardsEditor();
  renderEpisodesEditor();
  renderStarPicker();
  renderNextPlacement();
  updateNextSizeUI();
  refreshAllFileUI();
  wireFileButtons();
  wireSteppers();
  wireTrim();
  Player.renderFrame();

  $('[data-bind="nextep.size"]').addEventListener("change", updateNextSizeUI);

  // preview tabs (full opener <-> current section) + active-section tracking
  $$(".ptab").forEach((b) => (b.onclick = () => Player.setMode(b.dataset.mode)));
  const activeFromEvent = (e) => {
    const sec = e.target.closest(".sec");
    const chk = sec && sec.querySelector(".sec-check[data-bind]");
    if (chk) Player.setActiveScene(chk.dataset.bind.split(".")[0]);
  };
  $("#panel").addEventListener("focusin", activeFromEvent);
  $("#panel").addEventListener("click", activeFromEvent, true);

  $("#btnAddCard").onclick = () => {
    if (state.choose.cards.length >= MAX_CARDS) return alert("Maximum " + MAX_CARDS + " cards.");
    state.choose.cards.push({ img: newAssetId(), label: "New Event", badge: "", adj: imgAdj() });
    renderCardsEditor(); onStateChanged();
  };
  $("#btnAddEp").onclick = () => {
    if (state.episodes.eps.length >= MAX_EPISODES) return alert("Maximum " + MAX_EPISODES + " episodes.");
    state.episodes.eps.push({ img: newAssetId(), title: "New Event", len: "30m", desc: "", adj: imgAdj() });
    renderEpisodesEditor(); onStateChanged();
  };

  $("#btnPlay").onclick = () => Player.toggle();
  $("#btnStop").onclick = () => Player.seek(0);
  $("#scrub").addEventListener("input", (e) => Player.seek(+e.target.value / 1000));
  $("#btnDemo").onclick = loadDemo;
  $("#btnReset").onclick = async () => {
    if (!confirm("Reset the whole project to a blank template and remove all uploaded photos/videos?")) return;
    state = blankProject();
    saveState();
    for (const slot of Object.keys(Assets.items)) await Assets.remove(slot);
    applyBindings(); renderCardsEditor(); renderEpisodesEditor(); renderStarPicker(); renderNextPlacement(); updateNextSizeUI(); refreshAllFileUI();
    updateTrimBar();
    $("#expName").value = ""; // fall back to the placeholder
    Player.refreshTimeline(); Player.seek(0);
  };
  $("#btnPng").onclick = () => {
    // render this frame at full 1920×1080 regardless of the preview's display resolution
    const c = document.createElement("canvas");
    c.width = 1920; c.height = 1080;
    Rdr.render(c.getContext("2d", { alpha: false }), Player.t, { timeline: Player.tl });
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = "opener-frame.png";
    a.click();
  };

  // keep the preview crisp when the window/pane resizes
  let _rz;
  window.addEventListener("resize", () => {
    clearTimeout(_rz);
    _rz = setTimeout(() => { Player.sizeCanvas(); Player.renderFrame(); }, 150);
  });

  // fullscreen the preview (works for whichever tab is active)
  $("#btnFull").onclick = () => {
    const wrap = Player.canvas.parentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
  };
  document.addEventListener("fullscreenchange", () => {
    const icon = $("#btnFull i");
    if (icon) icon.className = document.fullscreenElement ? "fa-solid fa-compress" : "fa-solid fa-expand";
    Player.sizeCanvas();
    Player.renderFrame();
  });
  ExportUI.setDefaultName();
  $("#expStart").onclick = () => ExportUI.start();
  $("#expAgain").onclick = () => ExportUI.resetForm();
  $("#expAbort").onclick = () => { Exporter.cancelled = true; };

  window.addEventListener("keydown", (e) => {
    const active = document.activeElement;
    if (e.code === "Space") {
      if (isTextEntry(active)) return;   // typing in a text box → let it insert a space
      e.preventDefault();
      // otherwise space is play/pause only — blur so it doesn't also toggle/activate a control
      if (active && active.blur && active.tagName !== "BODY") active.blur();
      Player.toggle();
      return;
    }
    // arrow scrubbing only when no form control is focused
    if (active && (isTextEntry(active) || /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName))) return;
    if (e.code === "ArrowRight") Player.seek(Player.t + (e.shiftKey ? 1 : 1 / 24));
    if (e.code === "ArrowLeft") Player.seek(Player.t - (e.shiftKey ? 1 : 1 / 24));
  });

  // re-render when structural inputs change (enable toggles change the timeline)
  $$(".sec-check").forEach((el) => {
    el.addEventListener("change", () => { Player.refreshTimeline(); Player.renderFrame(); });
  });
  // keep the summary toggle from firing when clicking the enable checkbox
  $$(".sec-check").forEach((el) => el.addEventListener("click", (e) => e.stopPropagation()));
})();
