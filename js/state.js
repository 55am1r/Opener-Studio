/* ================= state.js — project state, persistence, assets, timeline ================= */
"use strict";

const MAX_CARDS = 8;
const MAX_EPISODES = 10;
const VIDEO_SLOTS = new Set(["introvid", "titlevid"]); // slots stored as HTMLVideoElements
const CHROMA_GREEN = "#00B140"; // standard digital-green key colour for compositing

const imgAdj = () => ({ zoom: 1, fx: 0.5, fy: 0.5 }); // reframe: which section of an image shows

const DEFAULT_STATE = () => ({
  meta: { nextId: 100 },
  brand: { wordmark: "NETFLIX", accent: "#e50914" },
  cursor: { style: "arrow", size: 1 }, // on-screen cursor shape/size
  intro: { enabled: true, duration: 4.0 }, // plays an uploaded logo-intro video
  choose: {
    enabled: true, duration: 4.6,
    heading: "Choose one to watch",
    moreText: "More Episodes",
    selected: 2,
    cards: [
      { img: "card1", label: "Engagement", badge: "", adj: imgAdj() },
      { img: "card2", label: "Wedding", badge: "", adj: imgAdj() },
      { img: "card3", label: "Baby Shower", badge: "New Season", adj: imgAdj() },
    ],
  },
  title: {
    enabled: true, duration: 4.6,
    badgeLetter: "N", badgeText: "SERIES",
    title: "NIHITHA BABY SHOWER",
    stars: 5,
    desc: "A day filled with smiles, blessings, and quiet excitement as two hearts await a tiny miracle.\nSurrounded by love and laughter, every moment becomes a memory in the making.\nThis baby shower isn’t just a celebration — it’s the beginning of a beautiful new chapter.",
    playText: "Play", moreText: "More Info", closeText: "Close",
    nav: "Home, TV Shows, Movies, New & Popular",
    tabs: "Overview, Episodes, Trailers & More, More Like This",
  },
  episodes: {
    enabled: true, duration: 5.6,
    heading: "Episodes", seasonText: "Season 1",
    selected: 5,
    eps: [
      { img: "ep1", title: "Bride Making", len: "34m", desc: "Every brushstroke and bangle brings her closer to the moment she has dreamed of.", adj: imgAdj() },
      { img: "ep2", title: "Groom Making", len: "28m", desc: "Calm outside, butterflies inside — the groom gets ready for his biggest day.", adj: imgAdj() },
      { img: "ep3", title: "Haldi", len: "41m", desc: "Turmeric, laughter and happy tears as both families bless the couple.", adj: imgAdj() },
      { img: "ep4", title: "Sangeeth", len: "52m", desc: "A night of music and dance where two families become one big celebration.", adj: imgAdj() },
      { img: "ep5", title: "Reception", len: "45m", desc: "An evening of lights, smiles and wishes from everyone they love.", adj: imgAdj() },
      { img: "ep6", title: "Wedding", len: "1h 12m", desc: "Two hearts, one promise — the moment everything was leading to.", adj: imgAdj() },
    ],
  },
  player: {
    enabled: true, duration: 8,
    episode: "S01:E06 “WEDDING”",
    speedText: "Speed(1x)", lockText: "Lock", subsText: "Subtitles",
    chromeHold: 2.6, fade: true, // fade in/out from black at the scene edges
  },
  nextep: {
    enabled: false, duration: 5.5, fade: true,
    label: "Next Episode", title: "Reception",
    subtitle: "Playing in {Timer}...",
    timer: 5, placement: "bottom-right", animation: "slide-up", animOut: "match",
    size: "compact",                    // compact | banner | poster
    posterScale: "large",               // small | medium | large (poster only)
    img: { zoom: 1, fx: 0.5, fy: 0.5 }, // reframe: which section of the image shows
  },
  music: { volume: 0.8, from: "choose", fadeOut: true },
  trim: { enabled: false, from: 0, to: 0 }, // export only [from,to] of the full opener when enabled
});

function newAssetId() {
  if (!state.meta) state.meta = { nextId: 100 };
  return "u" + (state.meta.nextId++);
}

/* A blank template: keeps the Netflix-style UI wording (headings, buttons, nav) but
   replaces every piece of USER content — titles, descriptions, card/episode names,
   labels, timings — with neutral placeholders. Reset uses this and drops all uploads. */
function blankProject() {
  const s = DEFAULT_STATE();
  s.choose.cards = s.choose.cards.map((c, i) => ({ img: c.img, label: "Event " + (i + 1), badge: "", adj: imgAdj() }));
  s.title.title = "Your Title";
  s.title.desc = "Add your description here.\nTell your story in a line or two.\nAnd a closing line.";
  s.title.badgeText = "SERIES";
  s.title.stars = 5;
  s.episodes.eps = s.episodes.eps.map((e, i) => ({ img: e.img, title: "Episode " + (i + 1), len: "30m", desc: "Add a one-line description.", adj: imgAdj() }));
  s.player.episode = 'S01:E01 "EPISODE 1"';
  s.nextep.title = "Episode name";
  return s;
}

let state = DEFAULT_STATE();

/* ---------- persistence: settings in localStorage ---------- */
const LS_KEY = "opener-studio-state-v1";
function saveState() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
}
function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    const base = DEFAULT_STATE();
    // shallow-merge each section so new fields keep defaults
    for (const k of Object.keys(base)) {
      if (saved[k] && typeof saved[k] === "object") Object.assign(base[k], saved[k]);
    }
    if (saved.choose && Array.isArray(saved.choose.cards)) {
      base.choose.cards = saved.choose.cards.map((c, i) =>
        Object.assign({ img: "card" + (i + 1), label: "", badge: "", adj: imgAdj() }, c));
      // migrate pre-episodes saves that used a separate count field
      if (typeof saved.choose.count === "number") {
        base.choose.cards = base.choose.cards.slice(0, clamp(saved.choose.count, 2, MAX_CARDS));
      }
      delete base.choose.count;
    }
    if (saved.episodes && Array.isArray(saved.episodes.eps)) {
      base.episodes.eps = saved.episodes.eps.map((e, i) =>
        Object.assign({ img: "ep" + (i + 1), title: "", len: "", desc: "", adj: imgAdj() }, e));
    }
    base.choose.selected = clamp(base.choose.selected, 0, base.choose.cards.length - 1);
    base.episodes.selected = clamp(base.episodes.selected, 0, base.episodes.eps.length - 1);
    state = base;
  } catch (e) { console.warn("loadState failed", e); }
}

function getPath(obj, path) { return path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj); }
function setPath(obj, path, val) {
  const keys = path.split("."); const last = keys.pop();
  const target = keys.reduce((o, k) => o[k], obj);
  target[last] = val;
}

/* ---------- assets: blobs in IndexedDB, decoded caches in memory ---------- */
/* slots: card1..card4, titlebg, clip, music, tadum */
const Assets = {
  db: null,
  items: {},           // slot -> { blob, name, url }
  images: {},          // slot -> HTMLImageElement (full-res, used for export)
  previews: {},        // slot -> downscaled canvas (used for the fast preview)
  videos: {},          // slot -> HTMLVideoElement (introvid, titlevid)
  videoMeta: {},       // slot -> { duration, w, h }

  // downscale a big upload so the preview stays fast; still crisp at preview resolution
  makePreview(img, maxEdge = 1600) {
    const w = img.naturalWidth, h = img.naturalHeight;
    const s = Math.min(1, maxEdge / Math.max(w, h));
    if (s >= 1) return img; // already small enough
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const x = c.getContext("2d");
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
    x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  },

  async openDB() {
    return new Promise((res) => {
      const req = indexedDB.open("opener-studio", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("assets");
      req.onsuccess = () => { this.db = req.result; res(); };
      req.onerror = () => { console.warn("IndexedDB unavailable"); res(); };
    });
  },
  idb(mode, fn) {
    return new Promise((res, rej) => {
      if (!this.db) return res(undefined);
      const tx = this.db.transaction("assets", mode);
      const store = tx.objectStore("assets");
      const out = fn(store);
      tx.oncomplete = () => res(out && out.result);
      tx.onerror = () => rej(tx.error);
    });
  },

  async put(slot, blob, name) {
    await this.idb("readwrite", (s) => s.put({ blob, name }, slot));
    await this.attach(slot, blob, name);
  },
  async remove(slot) {
    await this.idb("readwrite", (s) => s.delete(slot));
    this.detach(slot);
  },
  async loadAll() {
    if (!this.db) return;
    const keys = await this.idb("readonly", (s) => s.getAllKeys());
    if (!keys) return;
    for (const slot of keys) {
      const rec = await this.idb("readonly", (s) => s.get(slot));
      if (rec && rec.blob) await this.attach(slot, rec.blob, rec.name);
    }
  },

  detach(slot) {
    const it = this.items[slot];
    if (it && it.url) URL.revokeObjectURL(it.url);
    delete this.items[slot];
    delete this.images[slot];
    delete this.previews[slot];
    if (VIDEO_SLOTS.has(slot)) { delete this.videos[slot]; delete this.videoMeta[slot]; }
    AudioEngine.dropBuffer(slot);
  },

  async attach(slot, blob, name) {
    this.detach(slot);
    const url = URL.createObjectURL(blob);
    this.items[slot] = { blob, name: name || "file", url };
    if (VIDEO_SLOTS.has(slot)) {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous";
      v.src = url;
      await new Promise((res) => {
        v.onloadedmetadata = () => res();
        v.onerror = () => res();
        setTimeout(res, 4000);
      });
      this.videos[slot] = v;
      this.videoMeta[slot] = { duration: v.duration || 0, w: v.videoWidth, h: v.videoHeight };
      try { v.currentTime = 0.03; } catch (e) {}
    } else if (slot === "music") {
      /* decoded lazily by AudioEngine when needed */
    } else {
      // image slots
      const img = new Image();
      img.src = url;
      await new Promise((res) => { img.onload = res; img.onerror = res; setTimeout(res, 4000); });
      if (img.naturalWidth) { this.images[slot] = img; this.previews[slot] = this.makePreview(img); }
    }
  },

  has(slot) { return !!this.items[slot]; },
  name(slot) { return this.items[slot] ? this.items[slot].name : ""; },
};

/* ---------- timeline ---------- */
const XFADE = 0.7; // crossfade between the UI pages (choose / title / episodes)
function computeTimeline(st = state) {
  const scenes = [];
  let t = 0, prevUI = false;
  let introScene = null, chooseScene = null, titleScene = null, episodesScene = null, playerScene = null, nextepScene = null;
  if (st.intro.enabled) { introScene = { name: "intro", start: t, dur: st.intro.duration }; scenes.push(introScene); t += st.intro.duration; }
  if (st.choose.enabled) {
    chooseScene = { name: "choose", start: t, dur: st.choose.duration, clickT: st.choose.duration - 1.35, xfIn: false };
    scenes.push(chooseScene); t += st.choose.duration; prevUI = true;
  }
  if (st.title.enabled) {
    const start = prevUI ? t - XFADE : t;
    titleScene = { name: "title", start, dur: st.title.duration, clickT: st.title.duration - 1.25, xfIn: prevUI };
    scenes.push(titleScene); t = start + st.title.duration; prevUI = true;
  }
  if (st.episodes.enabled) {
    const start = prevUI ? t - XFADE : t;
    episodesScene = { name: "episodes", start, dur: st.episodes.duration, clickT: st.episodes.duration - 1.15, xfIn: prevUI };
    scenes.push(episodesScene); t = start + st.episodes.duration; prevUI = true;
  }
  if (st.player.enabled) { playerScene = { name: "player", start: t, dur: st.player.duration }; scenes.push(playerScene); t += st.player.duration; }
  if (st.nextep.enabled) { nextepScene = { name: "nextep", start: t, dur: st.nextep.duration }; scenes.push(nextepScene); t += st.nextep.duration; }
  const total = Math.max(t, 0.1);

  // a UI page fades to black at its end only when nothing crossfades over it
  const isUI = (s) => s && (s.name === "choose" || s.name === "title" || s.name === "episodes");
  scenes.forEach((s, i) => {
    if (isUI(s)) s.fadeOutEnd = !isUI(scenes[i + 1]);
  });

  // interaction moments (used by the renderer's cursor and by audio for click sounds)
  const events = [];
  for (const s of [chooseScene, titleScene, episodesScene]) {
    if (s) events.push({ type: "click", t: s.start + s.clickT });
  }
  // music span
  let musicStart = null;
  if (Assets.has("music")) {
    if (st.music.from === "intro") musicStart = 0.05;
    else musicStart = chooseScene ? chooseScene.start : (titleScene ? titleScene.start : 0.05);
  }
  return { scenes, total, events, musicStart, introScene, chooseScene, titleScene, episodesScene, playerScene, nextepScene };
}

/* utils shared everywhere */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, p) => a + (b - a) * p;
const prog = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const easeInOut = (p) => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
const easeIn = (p) => p * p * p;
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let z = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}
