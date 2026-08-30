/* ================= renderer.js — deterministic frame renderer (preview = export) =================
   All layout is in a virtual 1920×1080 space; the target canvas can be any 16:9 size. */
"use strict";

const Rdr = {
  W: 1920, H: 1080,
  ANTON: '"Anton", "Arial Narrow", Impact, sans-serif',
  UI: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  _layers: {},
  _placeholders: {},

  /* ---------------- helpers ---------------- */
  layer(ctx, key) {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    let L = this._layers[key];
    if (!L || L.canvas.width !== w || L.canvas.height !== h) {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      L = this._layers[key] = { canvas: c, ctx: c.getContext("2d") };
    }
    return L;
  },
  rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  },
  cover(ctx, src, sw, sh, x, y, w, h, zoom = 1, fx = 0.5, fy = 0.5) {
    if (!sw || !sh) return;
    const sc = Math.max(w / sw, h / sh) * zoom;
    const dw = sw * sc, dh = sh * sc;
    // fx/fy in [0,1] pan the (over-sized) image within the region: 0 = show left/top edge, 1 = right/bottom
    ctx.drawImage(src, x + (w - dw) * fx, y + (h - dh) * fy, dw, dh);
  },
  // fit the WHOLE image inside the region (letterboxed), zoom>1 crops in; fx/fy pan
  contain(ctx, src, sw, sh, x, y, w, h, zoom = 1, fx = 0.5, fy = 0.5) {
    if (!sw || !sh) return;
    const sc = Math.min(w / sw, h / sh) * zoom;
    const dw = sw * sc, dh = sh * sc;
    ctx.drawImage(src, x + (w - dw) * fx, y + (h - dh) * fy, dw, dh);
  },
  // preview uses a downscaled copy for speed; export uses the full-resolution image
  imgFor(slot, fallback) {
    const full = slot && Assets.images[slot];
    if (!full) return fallback;
    return this.exportMode ? full : (Assets.previews[slot] || full);
  },
  star(ctx, cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.45;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath();
  },

  placeholder(kind, i = 0) {
    const key = kind + i;
    if (this._placeholders[key]) return this._placeholders[key];
    const c = document.createElement("canvas");
    if (kind === "bg") { c.width = 1920; c.height = 1080; }
    else if (kind === "ep") { c.width = 600; c.height = 338; }
    else { c.width = 600; c.height = 680; }
    const x = c.getContext("2d");
    const hues = kind === "ep" ? [340, 28, 45, 285, 200, 350, 160, 220, 20, 310] : [348, 20, 210, 280];
    const hue = hues[i % hues.length];
    const g = x.createLinearGradient(0, 0, c.width, c.height);
    g.addColorStop(0, `hsl(${hue}, 32%, 16%)`);
    g.addColorStop(1, `hsl(${hue + 30}, 38%, 8%)`);
    x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
    const rg = x.createRadialGradient(c.width / 2, c.height * 0.42, 10, c.width / 2, c.height * 0.42, c.width * 0.5);
    rg.addColorStop(0, "rgba(255,255,255,0.10)"); rg.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = rg; x.fillRect(0, 0, c.width, c.height);
    x.font = `${kind === "bg" ? 260 : kind === "ep" ? 130 : 190}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    x.textAlign = "center"; x.textBaseline = "middle";
    const emo = kind === "bg" ? "💍"
      : kind === "ep" ? ["💄", "🤵", "💛", "💃", "🎉", "💍", "🥁", "📸", "🪔", "🎊"][i % 10]
      : ["💍", "💒", "👶", "🎉"][i % 4];
    x.globalAlpha = 0.85;
    x.fillText(emo, c.width / 2, c.height * (kind === "ep" ? 0.5 : 0.45));
    if (kind !== "ep") {
      x.globalAlpha = 0.5;
      x.font = `700 ${kind === "bg" ? 34 : 26}px ${this.UI}`;
      x.fillStyle = "#fff";
      x.fillText("upload a photo", c.width / 2, c.height * (kind === "bg" ? 0.72 : 0.78));
    }
    this._placeholders[key] = c;
    return c;
  },
  cardImage(i) {
    const card = state.choose.cards[i];
    return this.imgFor(card && card.img, this.placeholder("card", i));
  },
  epImage(i) {
    const ep = state.episodes.eps[i];
    return this.imgFor(ep && ep.img, this.placeholder("ep", i));
  },
  bgImage() {
    return this.imgFor("titlebg", this.placeholder("bg"));
  },
  measureCtx() {
    if (!this._measure) this._measure = document.createElement("canvas").getContext("2d");
    return this._measure;
  },
  wrapText(ctx, text, maxW, maxLines) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "", overflow = false;
    for (const w of words) {
      const tryLine = cur ? cur + " " + w : w;
      if (ctx.measureText(tryLine).width <= maxW || !cur) { cur = tryLine; continue; }
      lines.push(cur); cur = w;
      if (lines.length === maxLines) { overflow = true; cur = ""; break; }
    }
    if (cur) lines.push(cur);
    if (overflow && lines.length) {
      let last = lines[lines.length - 1];
      while (last && ctx.measureText(last + "…").width > maxW) last = last.replace(/\s*\S+$/, "");
      lines[lines.length - 1] = last + "…";
    }
    return lines;
  },

  drawWordmark(ctx, x, y, size, alpha = 1) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.font = `${size}px ${this.ANTON}`;
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = state.brand.accent;
    ctx.letterSpacing = "1px";
    ctx.translate(x, y);
    ctx.scale(1.06, 1);
    const word = (state.brand.wordmark || "").toUpperCase();
    ctx.shadowColor = "rgba(0,0,0,0.55)"; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    ctx.fillText(word, 0, 0);
    ctx.restore();
    ctx.letterSpacing = "0px";
  },

  drawCursor(ctx, x, y, alpha = 1, clickP = 0) {
    if (alpha <= 0) return;
    const cur = state.cursor || {};
    const style = cur.style || "arrow";
    const size = cur.size || 1;
    ctx.save();
    ctx.globalAlpha *= alpha;
    if (clickP > 0 && clickP < 1) {
      ctx.beginPath();
      ctx.arc(x, y, (12 + 46 * clickP) * size, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${0.8 * (1 - clickP)})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.translate(x, y);
    ctx.scale(2.3 * size, 2.3 * size);
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "rgba(0,0,0,0.75)";
    ctx.lineWidth = 1.2;
    ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;

    if (style === "dot" || style === "ring") {
      ctx.beginPath();
      ctx.arc(0, 8, 8, 0, Math.PI * 2);
      if (style === "dot") { ctx.fill(); ctx.shadowColor = "transparent"; ctx.stroke(); }
      else { ctx.lineWidth = 2.4; ctx.strokeStyle = "#fff"; ctx.stroke(); ctx.shadowColor = "transparent";
        ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineWidth = 0.8; ctx.stroke(); }
    } else if (style === "cross") {
      ctx.lineCap = "round"; ctx.lineWidth = 2.6; ctx.strokeStyle = "#fff";
      ctx.beginPath();
      ctx.moveTo(-9, 8); ctx.lineTo(9, 8); ctx.moveTo(0, -1); ctx.lineTo(0, 17);
      ctx.stroke(); ctx.shadowColor = "transparent";
    } else if (style === "hand") {
      // exact "hand-pointer" shape, filled white (FontAwesome glyph); index fingertip ≈ (0,0)
      ctx.textAlign = "left"; ctx.textBaseline = "top";
      ctx.font = '900 18px "Font Awesome 6 Free"';
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineWidth = 0.6;
      ctx.fillText("", -6, -1);
      ctx.shadowColor = "transparent";
      ctx.strokeText("", -6, -1);
      ctx.textBaseline = "alphabetic";
    } else { // arrow (default)
      const pts = [[0, 0], [0, 19], [4.6, 14.6], [8.0, 21.6], [11.0, 20.2], [7.6, 13.3], [13.4, 13.3]];
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      ctx.closePath(); ctx.fill(); ctx.shadowColor = "transparent"; ctx.stroke();
    }
    ctx.restore();
  },
  cursorPath(from, to, p) {
    // curved swoop with ease
    const e = easeInOut(p);
    const mx = (from[0] + to[0]) / 2 + (to[1] - from[1]) * 0.14;
    const my = (from[1] + to[1]) / 2 - (to[0] - from[0]) * 0.10;
    const x = lerp(lerp(from[0], mx, e), lerp(mx, to[0], e), e);
    const y = lerp(lerp(from[1], my, e), lerp(my, to[1], e), e);
    return [x, y];
  },

  /* ---------------- INTRO scene (uploaded logo video) ---------------- */
  drawIntro(ctx, lt, dur) {
    const v = Assets.videos.introvid;
    if (v && v.readyState >= 2) {
      this.cover(ctx, v, v.videoWidth, v.videoHeight, 0, 0, this.W, this.H);
    } else {
      ctx.fillStyle = "#0d0d0f"; ctx.fillRect(0, 0, this.W, this.H);
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.font = `700 44px ${this.UI}`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("Upload your logo intro video in section 1", 960, 540);
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
    // clean fades so the uploaded intro cuts nicely into the opener
    const inB = 1 - prog(lt, 0, 0.18);
    if (inB > 0) { ctx.fillStyle = `rgba(0,0,0,${inB})`; ctx.fillRect(0, 0, this.W, this.H); }
    const out = prog(lt, dur - 0.3, dur);
    if (out > 0) { ctx.fillStyle = `rgba(0,0,0,${out})`; ctx.fillRect(0, 0, this.W, this.H); }
  },

  /* ---------------- CHOOSE scene ---------------- */
  cardLayout(count) {
    // single row that shrinks to fit up to MAX_CARDS cards
    let cw = 342, gap = count <= 3 ? 170 : count === 4 ? 120 : 90;
    const maxRow = 1760;
    if (count * cw + (count - 1) * gap > maxRow) {
      cw = Math.floor((maxRow - (count - 1) * gap) / count);
    }
    const s = cw / 342;                      // shrink factor for fonts etc.
    const ch = Math.round(386 * s);
    const cy0 = 541;                         // vertical center of the row stays put
    const y = Math.round(cy0 - ch / 2);
    const totalW = count * cw + (count - 1) * gap;
    const x0 = (this.W - totalW) / 2;
    const cards = [];
    for (let i = 0; i < count; i++) {
      const x = x0 + i * (cw + gap);
      cards.push({ x, y, w: cw, h: ch, cx: x + cw / 2, cy: y + ch / 2, s });
    }
    cards.s = s;
    return cards;
  },
  chooseClickPoint() {
    const st = state.choose;
    const count = st.cards.length;
    const sel = clamp(st.selected, 0, count - 1);
    const c = this.cardLayout(count)[sel];
    return [c.cx + 44 * c.s, c.cy + 66 * c.s];
  },

  drawChoose(ctx, lt, sc) {
    const dur = sc.dur;
    const st = state.choose;
    const count = st.cards.length;
    const sel = clamp(st.selected, 0, count - 1);
    const cards = this.cardLayout(count);
    const cs = cards.s;
    const clickT = dur - 1.35;
    const hoverT = clickT - 0.75;

    // wordmark + heading
    this.drawWordmark(ctx, 70, 92, 58, prog(lt, 0, 0.35));
    ctx.save();
    const hA = prog(lt, 0.1, 0.55);
    ctx.globalAlpha = hA;
    ctx.fillStyle = "#fff";
    ctx.font = `700 78px ${this.UI}`;
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.fillText(st.heading, 960, 240 + (1 - easeOut(hA)) * 26);
    ctx.restore();

    // cards + numbers
    for (let i = 0; i < count; i++) {
      const c = cards[i];
      const aIn = prog(lt, 0.18 + i * 0.11, 0.55 + i * 0.11);
      if (aIn <= 0) continue;
      const rise = (1 - easeOut(aIn)) * 46;
      const hovered = i === sel && lt >= hoverT - 0.12;
      const clickPulse = i === sel ? 1 - Math.abs(prog(lt, clickT - 0.06, clickT + 0.22) - 0.5) * 2 : 0;
      const scl = 1 + (hovered ? 0.025 : 0) + (i === sel ? clickPulse * -0.02 : 0);

      ctx.save();
      ctx.globalAlpha = aIn;
      ctx.translate(c.cx, c.cy + rise);
      ctx.scale(scl, scl);
      ctx.translate(-c.cx, -(c.cy + rise));
      ctx.translate(0, rise);

      // outlined number behind the card
      ctx.save();
      ctx.font = `${Math.round(380 * cs)}px ${this.ANTON}`;
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.lineWidth = Math.max(2, 3 * cs);
      ctx.strokeText(String(i + 1), c.x + 64 * cs, c.cy + 14 * cs);
      ctx.restore();

      // card image
      const img = this.cardImage(i);
      const cadj = (st.cards[i] && st.cards[i].adj) || {};
      ctx.save();
      this.rr(ctx, c.x, c.y, c.w, c.h, 18 * cs);
      ctx.clip();
      this.cover(ctx, img, img.naturalWidth || img.width, img.naturalHeight || img.height, c.x, c.y, c.w, c.h, cadj.zoom || 1, cadj.fx ?? 0.5, cadj.fy ?? 0.5);
      if (hovered) { ctx.fillStyle = "rgba(255,255,255,0.06)"; ctx.fillRect(c.x, c.y, c.w, c.h); }
      // badge
      const badge = (st.cards[i].badge || "").trim();
      if (badge) {
        const bh = Math.round(54 * Math.max(cs, 0.75));
        ctx.fillStyle = state.brand.accent;
        ctx.fillRect(c.x, c.y + c.h - bh - 8 * cs, c.w, bh);
        ctx.fillStyle = "#fff";
        ctx.font = `700 ${Math.round(30 * Math.max(cs, 0.72))}px ${this.UI}`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(badge, c.cx, c.y + c.h - 8 * cs - bh / 2 + 1);
      }
      ctx.restore();

      // hover border
      if (hovered) {
        ctx.save();
        this.rr(ctx, c.x - 3, c.y - 3, c.w + 6, c.h + 6, 20 * cs);
        ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(3.5, 5 * cs);
        ctx.stroke();
        ctx.restore();
      }

      // label
      ctx.fillStyle = "#fff";
      ctx.font = `700 ${Math.round(36 * Math.max(cs, 0.72))}px ${this.UI}`;
      ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      ctx.fillText(st.cards[i].label, c.cx, c.y + c.h + 56 * Math.max(cs, 0.8));
      ctx.restore();
    }

    // more episodes button
    const mA = prog(lt, 0.55, 0.9);
    if (mA > 0 && (st.moreText || "").trim()) {
      ctx.save();
      ctx.globalAlpha = mA;
      ctx.font = `700 31px ${this.UI}`;
      const tw = ctx.measureText(st.moreText).width;
      const bw = tw + 56, bh = 58, bx = 960 - bw / 2, by = 936;
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(st.moreText, 960, by + bh / 2 + 2);
      ctx.restore();
    }

    // cursor
    const enterT = Math.max(0.9, hoverT - 1.35);
    if (lt >= enterT) {
      const from = [1560, 1014];
      const to = this.chooseClickPoint();
      const p = prog(lt, enterT, hoverT);
      const [x, y] = this.cursorPath(from, to, p);
      const idle = lt > hoverT ? Math.sin((lt - hoverT) * 5) * 1.5 : 0;
      const clickP = prog(lt, clickT, clickT + 0.4);
      this.drawCursor(ctx, x + idle, y, prog(lt, enterT, enterT + 0.25), clickP);
    }

    if (sc.fadeOutEnd) {
      const out = prog(lt, dur - 0.55, dur - 0.05);
      if (out > 0) { ctx.fillStyle = `rgba(0,0,0,${easeInOut(out)})`; ctx.fillRect(0, 0, this.W, this.H); }
    }
  },

  /* ---------------- TITLE scene ---------------- */
  titleTabsLayout() {
    const m = this.measureCtx();
    m.font = `600 27px ${this.UI}`;
    const tabs = (state.title.tabs || "").split(",").map(s => s.trim()).filter(Boolean);
    const widths = tabs.map(tb => m.measureText(tb).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + Math.max(0, tabs.length - 1) * 56;
    let x = 960 - totalW / 2;
    const out = tabs.map((text, i) => {
      const item = { text, x, w: widths[i] };
      x += widths[i] + 56;
      return item;
    });
    return out;
  },
  episodesTabIndex(tabs) {
    const i = tabs.findIndex(t => /episode/i.test(t.text));
    return i >= 0 ? i : Math.min(1, tabs.length - 1);
  },
  titleClickPoint() {
    if (state.episodes.enabled) {
      const tabs = this.titleTabsLayout();
      if (tabs.length) {
        const tab = tabs[this.episodesTabIndex(tabs)];
        return [tab.x + tab.w / 2, 1002];
      }
      return [960, 1002];
    }
    return [88 + 80, 754 + 66 / 2 + 8]; // on the Play button
  },
  drawTitleContent(ctx, lt, sc) {
    const dur = sc.dur;
    const st = state.title;
    const accent = state.brand.accent;

    // background: the WHOLE image/video shown at a fixed size (contained), with a soft
    // blurred fill behind so any letterbox area is filled instead of hard black bars
    const drawBgFill = (src, sw, sh) => {
      if (!sw || !sh) return;
      ctx.save();
      ctx.filter = "blur(22px) brightness(0.5)";
      this.cover(ctx, src, sw, sh, -60, -60, this.W + 120, this.H + 120);
      ctx.restore();
      this.contain(ctx, src, sw, sh, 0, 0, this.W, this.H);
    };
    const vid = Assets.videos.titlevid;
    if (vid && vid.readyState >= 2) drawBgFill(vid, vid.videoWidth, vid.videoHeight);
    else { const bg = this.bgImage(); drawBgFill(bg, bg.naturalWidth || bg.width, bg.naturalHeight || bg.height); }
    // scrims
    let g = ctx.createLinearGradient(0, 0, 1250, 0);
    g.addColorStop(0, "rgba(0,0,0,0.88)"); g.addColorStop(0.55, "rgba(0,0,0,0.42)"); g.addColorStop(1, "rgba(0,0,0,0.05)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, this.W, this.H);
    g = ctx.createLinearGradient(0, this.H, 0, this.H - 420);
    g.addColorStop(0, "rgba(0,0,0,0.72)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, this.H - 420, this.W, 420);
    g = ctx.createLinearGradient(0, 0, 0, 190);
    g.addColorStop(0, "rgba(0,0,0,0.62)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, this.W, 190);

    // top nav
    this.drawWordmark(ctx, 70, 92, 58);
    ctx.font = `600 30px ${this.UI}`;
    ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
    let nx = 380;
    (st.nav || "").split(",").map(s => s.trim()).filter(Boolean).forEach((item, i) => {
      ctx.fillStyle = i === 0 ? "#fff" : "rgba(255,255,255,0.72)";
      ctx.fillText(item, nx, 86);
      nx += ctx.measureText(item).width + 44;
    });

    const rise = (1 - easeOut(prog(lt, 0, 0.8))) * 26;
    ctx.save();
    ctx.translate(0, rise);

    // badge
    ctx.font = `64px ${this.ANTON}`;
    ctx.fillStyle = accent; ctx.textAlign = "left";
    ctx.fillText(st.badgeLetter || "", 88, 330);
    ctx.font = `700 30px ${this.UI}`;
    ctx.fillStyle = "#fff";
    ctx.letterSpacing = "10px";
    ctx.fillText(st.badgeText || "", 88 + (st.badgeLetter ? 52 : 0), 322);
    ctx.letterSpacing = "0px";

    // title (auto-fit)
    const titleText = (st.title || "").toUpperCase();
    let fs = 150;
    ctx.font = `${fs}px ${this.ANTON}`;
    while (ctx.measureText(titleText).width > 1160 && fs > 60) {
      fs -= 4; ctx.font = `${fs}px ${this.ANTON}`;
    }
    ctx.fillStyle = "#fff";
    ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
    ctx.fillText(titleText, 84, 500);
    ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

    // stars
    for (let i = 0; i < 5; i++) {
      if (i >= st.stars) break;
      this.star(ctx, 112 + i * 62, 566, 26);
      ctx.fillStyle = accent; ctx.fill();
    }

    // description
    ctx.font = `600 29px ${this.UI}`;
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    const lines = (st.desc || "").split("\n").slice(0, 5);
    lines.forEach((ln, i) => ctx.fillText(ln, 88, 652 + i * 42));

    // buttons
    const by = 754, bh = 66;
    ctx.font = `700 33px ${this.UI}`;
    const playW = ctx.measureText(st.playText).width + 106;
    this.rr(ctx, 88, by, playW, bh, 8);
    ctx.fillStyle = accent; ctx.fill();
    const clickFlash = 1 - Math.abs(prog(lt, sc.clickT - 0.05, sc.clickT + 0.3) - 0.5) * 2;
    if (!state.episodes.enabled && clickFlash > 0) {
      this.rr(ctx, 88, by, playW, bh, 8); ctx.fillStyle = `rgba(255,255,255,${clickFlash * 0.35})`; ctx.fill();
    }
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(118, by + 17); ctx.lineTo(118, by + bh - 17); ctx.lineTo(146, by + bh / 2);
    ctx.closePath(); ctx.fill();
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(st.playText, 162, by + bh / 2 + 2);

    const moreW = ctx.measureText(st.moreText).width + 118;
    this.rr(ctx, 88 + playW + 22, by, moreW, bh, 8);
    ctx.fillStyle = "rgba(115,115,118,0.55)"; ctx.fill();
    const ix = 88 + playW + 22 + 36;
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(ix, by + bh / 2, 15, 0, Math.PI * 2); ctx.stroke();
    ctx.font = `700 24px ${this.UI}`; ctx.textAlign = "center";
    ctx.fillStyle = "#fff"; ctx.fillText("i", ix, by + bh / 2 + 2);
    ctx.font = `700 33px ${this.UI}`; ctx.textAlign = "left";
    ctx.fillText(st.moreText, ix + 30, by + bh / 2 + 2);

    // close button
    const cy2 = by + bh + 26, ch2 = 58;
    ctx.font = `700 30px ${this.UI}`;
    const closeW = ctx.measureText(st.closeText).width + 104;
    this.rr(ctx, 88, cy2, closeW, ch2, 8);
    ctx.fillStyle = "rgba(50,50,54,0.85)"; ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 3.5;
    const xx = 120, xy = cy2 + ch2 / 2;
    ctx.beginPath();
    ctx.moveTo(xx - 10, xy - 10); ctx.lineTo(xx + 10, xy + 10);
    ctx.moveTo(xx + 10, xy - 10); ctx.lineTo(xx - 10, xy + 10);
    ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
    ctx.fillText(st.closeText, xx + 26, xy + 2);

    ctx.restore(); // rise

    // bottom tabs (highlight + underline the Episodes tab when the cursor goes there)
    ctx.font = `600 27px ${this.UI}`;
    ctx.textBaseline = "alphabetic";
    const tabs = this.titleTabsLayout();
    const epTab = state.episodes.enabled && tabs.length ? this.episodesTabIndex(tabs) : -1;
    const tabHover = epTab >= 0 ? prog(lt, sc.clickT - 0.55, sc.clickT - 0.25) : 0;
    tabs.forEach((tb, i) => {
      let a = i === 0 ? 0.92 : 0.58;
      if (i === epTab) a = lerp(0.58, 1, tabHover);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.textAlign = "left";
      ctx.fillText(tb.text, tb.x, 1012);
      if (i === epTab && tabHover > 0) {
        ctx.fillStyle = `rgba(229,9,20,${tabHover})`;
        ctx.fillRect(tb.x, 1024, tb.w * tabHover, 4);
      }
    });

    // cursor: from the choose click point to Play (or to the Episodes tab)
    const clickT = sc.clickT;
    const from = state.choose.enabled ? this.chooseClickPoint() : [1500, 950];
    const to = this.titleClickPoint();
    const moveP = prog(lt, 0.85, clickT - 0.45);
    const [cx3, cy3] = this.cursorPath(from, to, moveP);
    const clickP = prog(lt, clickT, clickT + 0.4);
    this.drawCursor(ctx, cx3, cy3, 1, clickP);
  },

  drawTitle(ctx, lt, sc, scale) {
    const aIn = sc.xfIn ? easeInOut(prog(lt, 0, XFADE)) : prog(lt, 0, 0.5);
    if (aIn < 1) {
      const L = this.layer(ctx, "scene");
      const lc = L.ctx;
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, L.canvas.width, L.canvas.height);
      lc.setTransform(scale, 0, 0, scale, 0, 0);
      lc.fillStyle = "#000";
      if (!sc.xfIn) lc.fillRect(0, 0, this.W, this.H);
      this.drawTitleContent(lc, lt, sc);
      ctx.save();
      ctx.globalAlpha = aIn;
      ctx.drawImage(L.canvas, 0, 0, L.canvas.width, L.canvas.height, 0, 0, this.W, this.H);
      ctx.restore();
    } else {
      this.drawTitleContent(ctx, lt, sc);
    }
    // fade to black into the player (only when the episodes page doesn't crossfade over us)
    if (sc.fadeOutEnd) {
      const out = prog(lt, sc.dur - 0.6, sc.dur - 0.05);
      if (out > 0) { ctx.fillStyle = `rgba(0,0,0,${easeInOut(out)})`; ctx.fillRect(0, 0, this.W, this.H); }
    }
  },

  /* ---------------- EPISODES scene ---------------- */
  episodesLayout() {
    const eps = state.episodes.eps;
    const rowH = 186;
    const viewTop = 300, viewBot = 1040;
    const viewH = viewBot - viewTop;
    const contentH = eps.length * rowH;
    const maxScroll = Math.max(0, contentH - viewH + 10);
    const sel = clamp(state.episodes.selected, 0, eps.length - 1);
    const selTop = sel * rowH;
    const targetScroll = clamp(selTop - (viewH / 2 - rowH / 2), 0, maxScroll);
    return { rowH, viewTop, viewBot, viewH, contentH, maxScroll, sel, selTop, targetScroll };
  },
  episodesClickPoint() {
    const L = this.episodesLayout();
    const selY = L.viewTop + 10 + L.selTop - L.targetScroll;
    return [170 + 165, clamp(selY + 85, L.viewTop + 40, L.viewBot - 40)];
  },
  drawEpisodesContent(ctx, lt, sc) {
    const dur = sc.dur;
    const st = state.episodes;
    const accent = state.brand.accent;
    const L = this.episodesLayout();
    const clickT = sc.clickT;
    const hoverT = clickT - 0.7;

    // header
    this.drawWordmark(ctx, 70, 92, 58);
    ctx.fillStyle = "#fff";
    ctx.font = `700 54px ${this.UI}`;
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillText(st.heading, 88, 218);
    // series title, dimmed, next to the heading
    ctx.font = `34px ${this.ANTON}`;
    ctx.fillStyle = "rgba(255,255,255,0.4)";
    const headW = (() => { ctx.save(); ctx.font = `700 54px ${this.UI}`; const w = ctx.measureText(st.heading).width; ctx.restore(); return w; })();
    ctx.fillText((state.title.title || "").toUpperCase(), 88 + headW + 34, 214);
    // season pill on the right
    if ((st.seasonText || "").trim()) {
      ctx.font = `600 28px ${this.UI}`;
      const sw = ctx.measureText(st.seasonText).width;
      const px = 1832 - sw - 56, py = 172, pw = sw + 76, ph = 56;
      this.rr(ctx, px, py, pw, ph, 6);
      ctx.strokeStyle = "rgba(255,255,255,0.45)"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "rgba(20,20,22,0.7)"; this.rr(ctx, px, py, pw, ph, 6); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
      ctx.fillText(st.seasonText, px + 24, py + ph / 2 + 2);
      // chevron
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px + pw - 34, py + ph / 2 - 5);
      ctx.lineTo(px + pw - 24, py + ph / 2 + 6);
      ctx.lineTo(px + pw - 14, py + ph / 2 - 5);
      ctx.stroke();
      ctx.textBaseline = "alphabetic";
    }
    // divider
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(60, 262, 1800, 2);

    // scroll position
    const scrollY = L.targetScroll * easeInOut(prog(lt, 1.05, clickT - 0.7));

    // rows
    ctx.save();
    ctx.beginPath();
    ctx.rect(40, L.viewTop - 4, 1840, L.viewH + 8);
    ctx.clip();
    for (let i = 0; i < st.eps.length; i++) {
      const ep = st.eps[i];
      const y = L.viewTop + 10 + i * L.rowH - scrollY;
      if (y + L.rowH < L.viewTop - 20 || y > L.viewBot + 20) continue;
      const aIn = prog(lt, 0.25 + i * 0.07, 0.6 + i * 0.07);
      if (aIn <= 0) continue;
      const hovered = i === L.sel && lt >= hoverT;
      const clickPulse = i === L.sel ? 1 - Math.abs(prog(lt, clickT - 0.06, clickT + 0.22) - 0.5) * 2 : 0;

      ctx.save();
      ctx.globalAlpha = aIn;
      ctx.translate(0, (1 - easeOut(aIn)) * 30);

      if (hovered) {
        this.rr(ctx, 64, y - 6, 1792, L.rowH - 8, 10);
        ctx.fillStyle = "rgba(255,255,255,0.09)";
        ctx.fill();
      }

      // number
      ctx.fillStyle = hovered ? "#fff" : "#d2d2d2";
      ctx.font = `400 46px ${this.UI}`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), 118, y + 85);

      // thumbnail
      const img = this.epImage(i);
      const tx = 170, tw = 302, th = 170;
      ctx.save();
      const pulse = 1 - clickPulse * 0.03;
      ctx.translate(tx + tw / 2, y + th / 2);
      ctx.scale(pulse, pulse);
      ctx.translate(-(tx + tw / 2), -(y + th / 2));
      this.rr(ctx, tx, y, tw, th, 8);
      ctx.clip();
      const eadj = (st.eps[i] && st.eps[i].adj) || {};
      this.cover(ctx, img, img.naturalWidth || img.width, img.naturalHeight || img.height, tx, y, tw, th, eadj.zoom || 1, eadj.fx ?? 0.5, eadj.fy ?? 0.5);
      if (hovered) {
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.fillRect(tx, y, tw, th);
      }
      ctx.restore();
      if (hovered) {
        // play ring on the hovered thumbnail
        const cx = tx + tw / 2, cy = y + th / 2;
        ctx.strokeStyle = "rgba(255,255,255,0.95)"; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(cx, cy, 35, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.95)";
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy - 15); ctx.lineTo(cx - 9, cy + 15); ctx.lineTo(cx + 17, cy);
        ctx.closePath(); ctx.fill();
        // red progress sliver like a "watching now" row
        ctx.fillStyle = accent;
        ctx.fillRect(tx, y + th - 5, tw * 0.18, 5);
      }

      // title + length
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#fff";
      ctx.font = `700 31px ${this.UI}`;
      ctx.fillText(ep.title || "", 512, y + 48);
      ctx.fillStyle = "rgba(255,255,255,0.72)";
      ctx.font = `600 27px ${this.UI}`;
      ctx.textAlign = "right";
      ctx.fillText(ep.len || "", 1812, y + 48);
      // description
      ctx.textAlign = "left";
      ctx.fillStyle = "#b3b3b3";
      ctx.font = `400 26px ${this.UI}`;
      const lines = this.wrapText(ctx, ep.desc, 1240, 2);
      lines.forEach((ln, li) => ctx.fillText(ln, 512, y + 96 + li * 36));

      ctx.restore();
    }
    ctx.restore();

    // cursor: continues from the title page's click point down to the episode
    const from = state.title.enabled ? this.titleClickPoint()
      : state.choose.enabled ? this.chooseClickPoint() : [1500, 980];
    const to = this.episodesClickPoint();
    const moveP = prog(lt, 0.95, clickT - 0.5);
    const [cx4, cy4] = this.cursorPath(from, to, moveP);
    const clickP = prog(lt, clickT, clickT + 0.4);
    this.drawCursor(ctx, cx4, cy4, 1, clickP);
  },
  drawEpisodes(ctx, lt, sc, scale) {
    const aIn = sc.xfIn ? easeInOut(prog(lt, 0, XFADE)) : prog(lt, 0, 0.5);
    if (aIn < 1) {
      const L = this.layer(ctx, "scene");
      const lc = L.ctx;
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, L.canvas.width, L.canvas.height);
      lc.setTransform(scale, 0, 0, scale, 0, 0);
      lc.fillStyle = "#000";
      lc.fillRect(0, 0, this.W, this.H);
      this.drawEpisodesContent(lc, lt, sc);
      ctx.save();
      ctx.globalAlpha = aIn;
      ctx.drawImage(L.canvas, 0, 0, L.canvas.width, L.canvas.height, 0, 0, this.W, this.H);
      ctx.restore();
    } else {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, this.W, this.H);
      this.drawEpisodesContent(ctx, lt, sc);
    }
    if (sc.fadeOutEnd) {
      const out = prog(lt, sc.dur - 0.55, sc.dur - 0.05);
      if (out > 0) { ctx.fillStyle = `rgba(0,0,0,${easeInOut(out)})`; ctx.fillRect(0, 0, this.W, this.H); }
    }
  },

  /* ---------------- PLAYER scene ---------------- */
  drawPlayer(ctx, lt, dur) {
    const st = state.player;
    const accent = state.brand.accent;

    // solid green-screen film area — composite your actual footage into it in post
    ctx.fillStyle = CHROMA_GREEN;
    ctx.fillRect(0, 0, this.W, this.H);

    // player chrome
    const chromeA = Math.min(prog(lt, 0, 0.3), 1 - prog(lt, st.chromeHold, st.chromeHold + 0.9));
    if (chromeA > 0) {
      ctx.save();
      ctx.globalAlpha = chromeA;

      let g = ctx.createLinearGradient(0, 0, 0, 200);
      g.addColorStop(0, "rgba(0,0,0,0.72)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, this.W, 200);
      g = ctx.createLinearGradient(0, this.H - 260, 0, this.H);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.78)");
      ctx.fillStyle = g; ctx.fillRect(0, this.H - 260, this.W, 260);

      this.drawWordmark(ctx, 56, 86, 46);
      ctx.fillStyle = "#fff";
      ctx.font = `700 34px ${this.UI}`;
      ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      ctx.fillText(st.episode, 960, 84);

      // center: pause + skip
      ctx.fillStyle = "rgba(255,255,255,0.96)";
      ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 10;
      ctx.fillRect(960 - 27, 540 - 40, 17, 80);
      ctx.fillRect(960 + 10, 540 - 40, 17, 80);
      ctx.shadowBlur = 0;
      const skip = (cx, dir) => {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,0.96)"; ctx.lineWidth = 5; ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, 540, 30, -Math.PI * 0.62 * dir + (dir < 0 ? Math.PI : 0), Math.PI * 1.05 * dir + (dir < 0 ? Math.PI : 0), dir < 0);
        ctx.stroke();
        // arrowhead
        const aAng = dir > 0 ? -Math.PI * 0.62 : Math.PI - Math.PI * 0.62 * -1;
        const ax = cx + 30 * Math.cos(aAng), ay = 540 + 30 * Math.sin(aAng);
        ctx.fillStyle = "rgba(255,255,255,0.96)";
        ctx.beginPath();
        ctx.moveTo(ax + (dir > 0 ? -12 : 12), ay - 8);
        ctx.lineTo(ax + (dir > 0 ? 10 : -10), ay - 2);
        ctx.lineTo(ax + (dir > 0 ? -10 : 10), ay + 10);
        ctx.closePath(); ctx.fill();
        ctx.font = `700 22px ${this.UI}`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("10", cx, 541);
        ctx.restore();
      };
      skip(310, -1); skip(1610, 1);

      // progress bar
      const frac = 0.014 + 0.08 * (lt / Math.max(dur, 0.1));
      ctx.fillStyle = "rgba(255,255,255,0.30)";
      ctx.fillRect(60, 900, 1800, 6);
      ctx.fillStyle = accent;
      ctx.fillRect(60, 900, 1800 * frac, 6);
      ctx.beginPath(); ctx.arc(60 + 1800 * frac, 903, 13, 0, Math.PI * 2);
      ctx.fill();

      // bottom controls
      ctx.font = `700 31px ${this.UI}`;
      ctx.textBaseline = "middle";
      const white = "rgba(255,255,255,0.96)";
      // speed gauge
      ctx.strokeStyle = white; ctx.lineWidth = 4.5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(300, 1014, 20, Math.PI * 0.85, Math.PI * 2.15); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(300, 1014); ctx.lineTo(313, 1000); ctx.stroke();
      ctx.fillStyle = white; ctx.textAlign = "left";
      ctx.fillText(st.speedText, 338, 1014);
      // lock
      ctx.strokeStyle = white;
      this.rr(ctx, 942, 1006, 34, 24, 4); ctx.fillStyle = white; ctx.fill();
      ctx.beginPath(); ctx.arc(959, 1004, 10, Math.PI, 0); ctx.stroke();
      ctx.fillText(st.lockText, 994, 1014);
      // subtitles
      this.rr(ctx, 1508, 996, 42, 32, 6);
      ctx.lineWidth = 3.5; ctx.stroke();
      ctx.strokeStyle = white;
      ctx.beginPath();
      ctx.moveTo(1516, 1014); ctx.lineTo(1532, 1014);
      ctx.moveTo(1536, 1014); ctx.lineTo(1542, 1014);
      ctx.stroke();
      ctx.fillText(st.subsText, 1566, 1014);
      ctx.restore();
    }

    // optional fade in/out from black at the scene edges
    if (st.fade) {
      const inB = 1 - prog(lt, 0, 0.28);
      if (inB > 0) { ctx.fillStyle = `rgba(0,0,0,${inB})`; ctx.fillRect(0, 0, this.W, this.H); }
      const outB = prog(lt, dur - 0.32, dur);
      if (outB > 0) { ctx.fillStyle = `rgba(0,0,0,${outB})`; ctx.fillRect(0, 0, this.W, this.H); }
    }
  },

  /* ---------------- NEXT-EPISODE card scene ---------------- */
  nextEpImage() {
    return this.imgFor("nextepimg", this.placeholder("ep", 4));
  },
  drawNextImg(ctx, x, y, w, h, r) {
    const st = state.nextep;
    const img = this.nextEpImage();
    ctx.save();
    this.rr(ctx, x, y, w, h, r); ctx.clip();
    // fit the whole image inside the card region at a fixed size (zoom/pan to reframe)
    this.contain(ctx, img, img.naturalWidth || img.width, img.naturalHeight || img.height,
      x, y, w, h, st.img.zoom, st.img.fx, st.img.fy);
    ctx.restore();
  },
  // shrink the font until `text` fits `maxW` (down to minPx), then ellipsize; leaves ctx.font set
  fitText(ctx, text, maxW, startPx, minPx, weight) {
    let fs = startPx;
    const set = () => (ctx.font = `${weight} ${fs}px ${this.UI}`);
    set();
    while (ctx.measureText(text).width > maxW && fs > minPx) { fs -= 2; set(); }
    let t = text;
    if (ctx.measureText(t).width > maxW) {
      while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
      t += "…";
    }
    return t;
  },
  nextEpSize(size) {
    if (size === "banner") return { w: 1180, h: 250, r: 16 };
    if (size === "poster") {
      const s = state.nextep.posterScale || "large";
      if (s === "small") return { w: 400, h: 500, r: 18 };
      if (s === "medium") return { w: 520, h: 650, r: 22 };
      return { w: 660, h: 820, r: 26 }; // large
    }
    return { w: 600, h: 170, r: 14 }; // compact
  },
  nextEpPos(placement, w, h) {
    const M = 70;
    let row = "middle", col = "center";
    if (placement !== "center") { const p = placement.split("-"); row = p[0]; col = p[1]; }
    const x = col === "left" ? M : col === "right" ? this.W - w - M : (this.W - w) / 2;
    const y = row === "top" ? M : row === "bottom" ? this.H - h - M : (this.H - h) / 2;
    return { x, y };
  },
  nextSubtitle(st, lt) {
    const count = Math.max(0, Math.ceil(st.timer - lt));
    return String(st.subtitle || "").replace(/\{timer\}/gi, String(count));
  },
  SUB_BAR: "rgba(231,225,243,0.95)", // light-lavender highlight, dark text (matches the reference)
  SUB_INK: "#1b1b22",

  // offset for a next-ep animation; k=0 placed, k=1 fully off-position.
  // slides travel all the way off the relevant screen edge so they can play at 100% opacity.
  nextEpOffset(name, k, x, y, dim) {
    const M = 40; // clearance past the edge
    if (name === "slide-right") return { dx: k * (this.W - x + M), dy: 0, scl: 1 };
    if (name === "slide-left") return { dx: -k * (x + dim.w + M), dy: 0, scl: 1 };
    if (name === "slide-up") return { dx: 0, dy: k * (this.H - y + M), scl: 1 };   // enters/exits past the bottom
    if (name === "slide-down") return { dx: 0, dy: -k * (y + dim.h + M), scl: 1 }; // enters/exits past the top
    if (name === "scale") return { dx: 0, dy: 0, scl: 1 - 0.18 * k };
    return { dx: 0, dy: 0, scl: 1 }; // fade → alpha only
  },

  drawNextEp(ctx, lt, sc) {
    const st = state.nextep;

    ctx.fillStyle = CHROMA_GREEN; // green screen so the card composites over your footage
    ctx.fillRect(0, 0, this.W, this.H);

    const dim = this.nextEpSize(st.size);
    const { x, y } = this.nextEpPos(st.placement, dim.w, dim.h);
    const inP = easeOut(prog(lt, 0.15, 0.9));
    const outP = prog(lt, sc.dur - 0.45, sc.dur - 0.05);

    // entrance uses the in-animation; exit uses the out-animation (defaults to matching the
    // in, so the card leaves the same way it arrived). Only one is active at a time.
    const inName = st.animation;
    const outName = (st.animOut && st.animOut !== "match") ? st.animOut : st.animation;
    const exiting = outP > 0;
    const name = exiting ? outName : inName;
    const off = this.nextEpOffset(name, exiting ? easeIn(outP) : (1 - inP), x, y, dim);
    // slides move fully off-screen, so they play at 100% opacity (no green showing through);
    // only fade / scale actually change opacity at the edges
    const alpha = name.indexOf("slide") === 0 ? 1 : (exiting ? (1 - outP) : inP);

    if (alpha > 0) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const ccx = x + dim.w / 2, ccy = y + dim.h / 2;
      ctx.translate(ccx + off.dx, ccy + off.dy);
      ctx.scale(off.scl, off.scl);
      ctx.translate(-ccx, -ccy);

      if (st.size === "poster") this.drawNextPoster(ctx, st, x, y, dim, lt);
      else if (st.size === "banner") this.drawNextBanner(ctx, st, x, y, dim, lt);
      else this.drawNextCompact(ctx, st, x, y, dim, lt);

      ctx.restore();
    }

    // optional fade in/out from black at the scene edges
    if (st.fade) {
      const inB = 1 - prog(lt, 0, 0.25);
      if (inB > 0) { ctx.fillStyle = `rgba(0,0,0,${inB})`; ctx.fillRect(0, 0, this.W, this.H); }
      const outB = prog(lt, sc.dur - 0.3, sc.dur);
      if (outB > 0) { ctx.fillStyle = `rgba(0,0,0,${outB})`; ctx.fillRect(0, 0, this.W, this.H); }
    }
  },
  cardShell(ctx, x, y, w, h, r) {
    this.rr(ctx, x, y, w, h, r); ctx.fillStyle = "#0c0c0e"; ctx.fill();
  },
  cardBorder(ctx, x, y, w, h, r) {
    this.rr(ctx, x, y, w, h, r); ctx.strokeStyle = "rgba(255,255,255,0.14)"; ctx.lineWidth = 2; ctx.stroke();
  },

  drawNextPoster(ctx, st, x, y, dim, lt) {
    const { w, h, r } = dim;
    const k = h / 820; // scale fonts with the poster (small / medium / large)

    ctx.save();
    this.rr(ctx, x, y, w, h, r); ctx.clip();

    // full-bleed image behind everything
    this.drawNextImg(ctx, x, y, w, h, 0);

    // dark scrim over the lower half so the text reads, like the other card sizes
    const g = ctx.createLinearGradient(0, y + h * 0.40, 0, y + h);
    g.addColorStop(0, "rgba(12,12,14,0)");
    g.addColorStop(0.55, "rgba(12,12,14,0.55)");
    g.addColorStop(1, "rgba(12,12,14,0.96)");
    ctx.fillStyle = g;
    ctx.fillRect(x, y + h * 0.40, w, h * 0.60);

    const padX = Math.round(w * 0.055), tX = x + padX;
    const barH = Math.round(h * 0.093), barY = y + Math.round(h * 0.775);

    // label (white, above the title)
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(255,255,255,0.82)";
    ctx.font = `600 ${Math.round(30 * k)}px ${this.UI}`;
    ctx.fillText(st.label || "", tX, barY - Math.round(h * 0.115));

    // title (big, bold, white, auto-fit to width)
    ctx.fillStyle = "#fff";
    const title = this.fitText(ctx, st.title || "", w - padX * 2, Math.round(80 * k), Math.round(30 * k), "700");
    ctx.fillText(title, tX, barY - Math.round(h * 0.022));

    // subtitle: full-width lavender bar, dark centered text
    ctx.fillStyle = this.SUB_BAR; ctx.fillRect(x, barY, w, barH);
    ctx.fillStyle = this.SUB_INK;
    ctx.font = `500 ${Math.round(34 * k)}px ${this.UI}`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(this.fitText(ctx, this.nextSubtitle(st, lt), w - 40, Math.round(34 * k), Math.round(18 * k), "500"), x + w / 2, barY + barH / 2 + 1);

    ctx.restore();
    this.cardBorder(ctx, x, y, w, h, r);
  },

  drawNextBanner(ctx, st, x, y, dim, lt) {
    const { w, h, r } = dim;
    this.cardShell(ctx, x, y, w, h, r);
    ctx.save(); this.rr(ctx, x, y, w, h, r); ctx.clip();

    const imgW = Math.round(w * 0.40);
    this.drawNextImg(ctx, x, y, imgW, h, 0);
    let g = ctx.createLinearGradient(x + imgW - 140, 0, x + imgW, 0);
    g.addColorStop(0, "rgba(12,12,14,0)"); g.addColorStop(1, "#0c0c0e");
    ctx.fillStyle = g; ctx.fillRect(x + imgW - 140, y, 140, h);

    const rX = x + imgW + 44;
    const maxW = x + w - rX - 44;
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.font = `600 26px ${this.UI}`;
    ctx.fillText(st.label || "", rX, y + h * 0.30);
    ctx.fillStyle = "#fff";
    const title = this.fitText(ctx, st.title || "", maxW, 62, 30, "700");
    ctx.fillText(title, rX, y + h * 0.58);

    // subtitle pill
    ctx.font = `600 27px ${this.UI}`;
    const sub = this.nextSubtitle(st, lt);
    const pw = Math.min(ctx.measureText(sub).width + 44, maxW), ph = 46, py = y + h * 0.68;
    this.rr(ctx, rX, py, pw, ph, 8); ctx.fillStyle = this.SUB_BAR; ctx.fill();
    ctx.fillStyle = this.SUB_INK; ctx.textBaseline = "middle";
    ctx.fillText(this.fitText(ctx, sub, pw - 32, 27, 18, "600"), rX + 22, py + ph / 2 + 1);

    ctx.restore();
    this.cardBorder(ctx, x, y, w, h, r);
  },

  drawNextCompact(ctx, st, x, y, dim, lt) {
    const { w, h, r } = dim;
    this.cardShell(ctx, x, y, w, h, r);
    ctx.save(); this.rr(ctx, x, y, w, h, r); ctx.clip();

    const pad = 16, isz = h - pad * 2;
    this.drawNextImg(ctx, x + pad, y + pad, isz, isz, 10);

    const rX = x + pad + isz + 22, maxW = x + w - rX - 20;
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.font = `700 20px ${this.UI}`;
    ctx.letterSpacing = "1px";
    ctx.fillText((st.label || "").toUpperCase(), rX, y + 46);
    ctx.letterSpacing = "0px";
    ctx.fillStyle = "#fff";
    const title = this.fitText(ctx, st.title || "", maxW, 40, 22, "700");
    ctx.fillText(title, rX, y + 92);
    ctx.fillStyle = "rgba(255,255,255,0.72)";
    ctx.fillText(this.fitText(ctx, this.nextSubtitle(st, lt), maxW, 24, 16, "600"), rX, y + 132);

    ctx.restore();
    this.cardBorder(ctx, x, y, w, h, r);
  },

  /* ---------------- master render ---------------- */
  render(ctx, t, opts = {}) {
    this.exportMode = !!opts.forExport; // full-res images for export, downscaled for preview
    const scale = ctx.canvas.width / this.W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";

    const tl = opts.timeline || computeTimeline();
    for (const sc of tl.scenes) {
      if (t < sc.start || t > sc.start + sc.dur) continue;
      const lt = t - sc.start;
      if (sc.name === "intro") this.drawIntro(ctx, lt, sc.dur);
      else if (sc.name === "choose") this.drawChoose(ctx, lt, sc);
      else if (sc.name === "title") this.drawTitle(ctx, lt, sc, scale);
      else if (sc.name === "episodes") this.drawEpisodes(ctx, lt, sc, scale);
      else if (sc.name === "player") this.drawPlayer(ctx, lt, sc.dur);
      else if (sc.name === "nextep") this.drawNextEp(ctx, lt, sc);
    }

    // global end fade — skipped when the last scene is a green-screen section with fade off,
    // so its final frame stays clean for compositing
    const last = tl.scenes[tl.scenes.length - 1];
    const skipEndFade = last && ((last.name === "player" && !state.player.fade) ||
                                 (last.name === "nextep" && !state.nextep.fade));
    const out = prog(t, tl.total - 0.45, tl.total - 0.02);
    if (out > 0 && !skipEndFade) { ctx.fillStyle = `rgba(0,0,0,${out})`; ctx.fillRect(0, 0, this.W, this.H); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  },
};
