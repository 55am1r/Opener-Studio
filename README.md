# Opener Studio — Netflix-style wedding openers

A self-contained, **backend-free** web app for building Netflix-style openers for
wedding films (engagement, wedding, baby shower, …) with **everything replaceable**
— photos, videos, names, titles, descriptions, colors, sounds — and **one-click
MP4 export**. Everything runs in the browser: canvas rendering, audio mixing, and
frame-accurate H.264 encoding (via WebCodecs + [mp4-muxer](https://github.com/Vanilagy/mp4-muxer)).

The generated opener is built from six scenes; each can be toggled on/off, and its
duration, text, colors and assets are all editable live:

1. **Logo intro** — plays **your own uploaded logo-intro video** (with its own
   sound) at the very start; its length sets the intro length automatically.
2. **"Choose one to watch"** — 2–8 photo cards with big outlined numbers, an
   optional badge (e.g. "New Season"), and an animated cursor that picks one.
3. **Title page** — series badge, big condensed title, clickable star rating,
   description and Play / More Info / Close buttons, over a background **photo or
   video**. The cursor clicks through to the Episodes tab.
4. **Episodes list** — 2–10 event-wise episodes (Bride Making, Groom Making,
   Haldi, Sangeeth, Reception, Wedding, …), each with its own photo, title,
   length and one-line description. The list auto-scrolls to the picked episode.
5. **Player** — a **solid green screen** (for compositing your real footage in
   post) with Netflix-style controls, episode label and progress bar animating
   on top.
6. **Next episode card** — a Netflix "up next" card over green screen, with a
   countdown `{Timer}` token, three sizes (compact bar / wide banner / tall
   poster, poster in S/M/L), a 9-position placement grid, four entrance
   animations, editable text, and an uploadable image you can zoom/pan to frame.

## Run it locally

```bash
cd opener-studio
python3 serve.py 8787
```

Open <http://localhost:8787> in **Chrome or Edge** (export needs their video
encoder). `serve.py` is only a static file server — the app needs to be served
over `http(s)://` rather than opened as a `file://`, and the "Load demo project"
button fetches the bundled sample assets.

## Deploy it

There is **no backend** — publish the folder to any static host (Netlify, GitHub
Pages, Vercel, Cloudflare Pages, S3, …). No build step; the site root is
`index.html`. (`serve.py` is a local dev convenience and isn't used in
production.)

## Use it

- **Load demo project** fills every slot with sample photos and a clip so you can
  see the full flow immediately.
- Edit anything in the left panel — the preview updates live. Each scene has an
  on/off toggle and a duration.
- Upload per project: a logo-intro video; 2–8 card photos; a title background
  photo or video; 2–10 episode photos; and an optional next-episode image plus
  background music.
- Your texts and files are auto-saved in the browser (localStorage + IndexedDB),
  so the project survives reloads.
- **Export MP4**: 1080p or 4K, 24/25/30 fps, rendered frame-by-frame (not a
  screen recording) with the logo-intro audio, cursor clicks and music mixed in.
  Choose **one full video**, or **individual sections** (each scene as its own
  file). Files land in your Downloads folder.

## Notes

- Cursor click sounds are original synthesized audio; your logo intro keeps its
  own soundtrack. Upload any licensed music track for the background.
- Fonts: Anton (SIL Open Font License) embedded in `css/fonts.css`.
- This tool is for a studio's private, client-commissioned tribute videos.
  "Netflix" and its logo are trademarks of Netflix, Inc. — swap the wordmark,
  accent color and labels for your own branding where appropriate.
