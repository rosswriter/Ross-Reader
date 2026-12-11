// Ross Reader 1.4.0: comics and graphic novels. CBZ (zip), CBR (rar), CB7 (7-Zip), CBT (tar), and EPUBs laid out
// page by page (fixed layout, a picture a page). One page to the screen, edge to edge on black; two side by side on
// a tablet held sideways (the cover alone, so the spreads pair as printed); fit the page or fit the width; pinch or
// double-tap to zoom, a finger to move about; right to left for manga.
import * as wordio from "./wordio.js";

const PIC = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const skip = (p) => /(^|\/)__MACOSX\//.test(p) || /(^|\/)\.[^/]+$/.test(p);   // Mac leftovers, hidden files

// ------------------------------------------------------------------ reading the pages out of the file
// -> { pages: [{ name, get: async () => Blob }], title, series, rtl }
export async function readComic(file) {
  const n = file.name.toLowerCase();
  if (n.endsWith(".epub")) return fixedEpub(await file.arrayBuffer());
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (isZip) return fromZip(await wordio.unzip(buf));
  return fromArchive(file);
}

async function fromZip(files) {
  const names = [...files.keys()].filter((p) => PIC.test(p) && !skip(p)).sort(natural);
  const pages = names.map((p) => ({ name: p, get: async () => new Blob([await files.get(p)()], { type: mime(p) }) }));
  const info = files.has("ComicInfo.xml") ? comicInfo(new TextDecoder().decode(await files.get("ComicInfo.xml")())) : {};
  return { pages, ...info };
}

// CBR, CB7, CBT: libarchive (WebAssembly), loaded the first time one is opened
let ARCHIVE = null;
async function fromArchive(file) {
  if (!ARCHIVE) {
    const mod = await import("../vendor/libarchive/libarchive.js");
    ARCHIVE = mod.Archive;
    ARCHIVE.init({ workerUrl: new URL("../vendor/libarchive/worker-bundle.js", import.meta.url).href });
  }
  const arc = await ARCHIVE.open(file);
  const list = (await arc.getFilesArray()).map((x) => ({ path: ((x.path || "") + x.file.name).replace(/^(\.\/)+/, ""), f: x.file }));
  const pics = list.filter((x) => PIC.test(x.path) && !skip(x.path)).sort((a, b) => natural(a.path, b.path));
  // pages come out one at a time, when needed (a big book isn't unpacked all at once)
  const pages = pics.map((x) => ({ name: x.path, get: async () => { const f = await x.f.extract(); return new Blob([f], { type: mime(x.path) }); } }));
  let info = {};
  const ci = list.find((x) => /(^|\/)ComicInfo\.xml$/i.test(x.path));
  if (ci) { try { info = comicInfo(await (await ci.f.extract()).text()); } catch (e) { /* none */ } }
  return { pages, ...info };
}

function mime(p) {
  const e = p.split(".").pop().toLowerCase();
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp" }[e] || "application/octet-stream";
}

// ComicInfo.xml (as comic programs write it): title, series and number, and manga (right to left)
function comicInfo(xml) {
  try {
    const d = new DOMParser().parseFromString(xml, "application/xml");
    const g = (t) => { const e = d.getElementsByTagName(t)[0]; return e ? e.textContent.trim() : ""; };
    const series = g("Series"), num = g("Number"), title = g("Title");
    const name = series ? series + (num ? " " + num : "") + (title ? ": " + title : "") : title;
    return { title: name || "", author: g("Writer") || "", rtl: g("Manga") === "YesAndRightToLeft" };
  } catch (e) { return {}; }
}

// An EPUB laid out page by page: rendition:layout pre-paginated, or every page in the spine just a picture.
// Returns null for an ordinary (flowing) e-book.
export async function fixedEpub(buf) {
  let files;
  try { files = await wordio.unzip(buf); } catch (e) { return null; }
  const txt = async (p) => (files.has(p) ? new TextDecoder().decode(await files.get(p)()) : null);
  const container = await txt("META-INF/container.xml");
  if (!container) return null;
  const m = /full-path="([^"]+)"/.exec(container);
  if (!m) return null;
  const opfPath = m[1], base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const opf = new DOMParser().parseFromString(await txt(opfPath) || "", "application/xml");
  const metas = [...opf.getElementsByTagName("meta")];
  const fixed = metas.some((x) => x.getAttribute("property") === "rendition:layout" && /pre-paginated/.test(x.textContent))
    || metas.some((x) => x.getAttribute("name") === "fixed-layout" && /true/i.test(x.getAttribute("content") || ""));
  const rtl = (opf.getElementsByTagName("spine")[0] || { getAttribute: () => "" }).getAttribute("page-progression-direction") === "rtl";
  const items = new Map([...opf.getElementsByTagName("item")].map((i) => [i.getAttribute("id"), i.getAttribute("href")]));
  const spine = [...opf.getElementsByTagName("itemref")].map((r) => items.get(r.getAttribute("idref"))).filter(Boolean);
  const resolve = (from, href) => {
    const parts = (from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "").concat(decodeURIComponent(href.split("#")[0])).split("/");
    const out = [];
    for (const p of parts) { if (p === "..") out.pop(); else if (p && p !== ".") out.push(p); }
    return out.join("/");
  };
  const pages = [];
  let picturesOnly = spine.length > 0;
  for (const href of spine) {
    const path = resolve(base, href);
    if (PIC.test(path)) { pages.push(path); continue; }
    const doc = await txt(path);
    if (!doc) continue;
    const srcs = [...doc.matchAll(/<(?:img[^>]*?\ssrc|image[^>]*?\s(?:xlink:)?href)\s*=\s*["']([^"']+)["']/gi)].map((x) => resolve(path, x[1]));
    const words = doc.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
    if (srcs.length !== 1 || words.length > 160) picturesOnly = false;
    if (srcs.length) pages.push(srcs[0]);
  }
  if (!(fixed || picturesOnly) || !pages.length) return null;
  const title = (opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "title")[0] || {}).textContent || "";
  const author = (opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "creator")[0] || {}).textContent || "";
  return { pages: pages.filter((p) => files.has(p)).map((p) => ({ name: p, get: async () => new Blob([await files.get(p)()], { type: mime(p) }) })),
    title: title.trim(), author: author.trim(), rtl };
}

// ------------------------------------------------------------------ the viewer
// opts: { page, rtl, fit ("page" | "width"), spread (bool), onPage(i, n), onMiddle(), toast }
export class ComicView {
  constructor(box, pages, opts) {
    this.box = box; this.pages = pages; this.o = opts;
    this.n = pages.length;
    this.i = Math.max(0, Math.min(this.n - 1, opts.page || 0));
    this.urls = new Map();       // page -> object URL (the pages near you only)
    this.z = 1; this.tx = 0; this.ty = 0;
    box.textContent = "";
    box.className = "comic";
    this.stage = document.createElement("div");
    this.stage.className = "cstage";
    box.append(this.stage);
    this.rig();
    this.show(this.i, 0);
  }
  destroy() {
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.box.textContent = "";
    window.removeEventListener("resize", this.onResize);
  }
  get two() { return !!this.o.spread && this.box.clientWidth >= 700 && this.box.clientWidth > this.box.clientHeight * 1.1; }
  // the pages shown together: the cover alone, then (1,2), (3,4)… as a printed book opens
  group(i) {
    if (!this.two || i === 0) return [i];
    const a = i % 2 === 1 ? i : i - 1;
    return a + 1 < this.n ? [a, a + 1] : [a];
  }
  async url(i) {
    if (this.urls.has(i)) return this.urls.get(i);
    const u = URL.createObjectURL(await this.pages[i].get());
    this.urls.set(i, u);
    return u;
  }
  keepNear(i) {      // pictures kept: a few either side; the rest let go
    for (const [k, u] of this.urls) if (Math.abs(k - i) > 4) { URL.revokeObjectURL(u); this.urls.delete(k); }
    for (const k of [i + 1, i + 2, i + 3, i - 1]) if (k >= 0 && k < this.n) this.url(k).catch(() => {});
  }
  async show(i, dir) {
    i = Math.max(0, Math.min(this.n - 1, i));
    const g = this.group(i);
    this.i = g[0];
    const seq = this.show.seq = (this.show.seq || 0) + 1;
    const urls = await Promise.all(g.map((k) => this.url(k).catch(() => "")));
    if (seq !== this.show.seq) return;
    const spread = document.createElement("div");
    spread.className = "cspread " + (this.o.fit === "width" ? "fitw" : "fitp") + (g.length > 1 ? " two" : "");
    const order = this.o.rtl ? [...urls].reverse() : urls;
    for (const u of order) { const im = document.createElement("img"); im.src = u; im.alt = ""; im.draggable = false; spread.append(im); }
    const old = this.stage.firstChild;
    this.stage.append(spread);
    this.z = 1; this.tx = 0; this.ty = 0; this.apply();
    if (old) old.remove();
    this.stage.scrollTop = dir < 0 && this.o.fit === "width" ? this.stage.scrollHeight : 0;
    if (dir && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // the page slides in, as Ross Reader's pages do (smooth, half a second)
      const from = (this.o.rtl ? -dir : dir) * 40;
      spread.animate([{ transform: `translateX(${from}%)`, opacity: 0.25 }, { transform: "translateX(0)", opacity: 1 }],
        { duration: 450, easing: "cubic-bezier(.45,.05,.25,1)" });
    }
    this.keepNear(this.i);
    if (this.o.onPage) this.o.onPage(this.i, this.n, g);
  }
  next() {
    if (this.z > 1.01) { this.zoomTo(1); return; }
    if (this.o.fit === "width" && this.stage.scrollTop + this.stage.clientHeight < this.stage.scrollHeight - 4) {
      this.stage.scrollBy({ top: this.stage.clientHeight * 0.85, behavior: "smooth" }); return;
    }
    const g = this.group(this.i);
    if (g[g.length - 1] >= this.n - 1) { if (this.o.toast) this.o.toast("The last page."); return; }
    this.show(g[g.length - 1] + 1, 1);
  }
  prev() {
    if (this.z > 1.01) { this.zoomTo(1); return; }
    if (this.o.fit === "width" && this.stage.scrollTop > 4) { this.stage.scrollBy({ top: -this.stage.clientHeight * 0.85, behavior: "smooth" }); return; }
    if (this.i <= 0) return;
    const g = this.group(this.i - 1);
    this.show(g[0], -1);
  }
  go(i) { this.show(i, 0); }
  set(opts) { Object.assign(this.o, opts); this.show(this.i, 0); }
  // zoom: the picture scaled about a point, moved with a finger while bigger
  apply() {
    const s = this.stage.firstChild;
    if (!s) return;
    s.style.transform = this.z > 1.001 ? `translate(${this.tx}px, ${this.ty}px) scale(${this.z})` : "";
    s.style.transformOrigin = "0 0";
    this.box.classList.toggle("zoomed", this.z > 1.001);
  }
  clamp() {
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    this.tx = Math.min(0, Math.max(W - W * this.z, this.tx));
    this.ty = Math.min(0, Math.max(H - H * this.z, this.ty));
  }
  zoomTo(z, cx, cy) {
    const r = this.stage.getBoundingClientRect();
    cx = cx == null ? r.width / 2 : cx - r.left; cy = cy == null ? r.height / 2 : cy - r.top;
    z = Math.max(1, Math.min(5, z));
    const k = z / this.z;
    this.tx = cx - (cx - this.tx) * k; this.ty = cy - (cy - this.ty) * k;
    this.z = z;
    if (z <= 1.001) { this.z = 1; this.tx = 0; this.ty = 0; }
    this.clamp(); this.apply();
  }
  key(e) {
    const k = e.key;
    const fwd = this.o.rtl ? "ArrowLeft" : "ArrowRight", back = this.o.rtl ? "ArrowRight" : "ArrowLeft";
    if ([fwd, "PageDown", " ", "ArrowDown"].includes(k)) { e.preventDefault(); this.next(); return true; }
    if ([back, "PageUp", "ArrowUp"].includes(k)) { e.preventDefault(); this.prev(); return true; }
    if (k === "Home") { e.preventDefault(); this.go(0); return true; }
    if (k === "End") { e.preventDefault(); this.go(this.n - 1); return true; }
    if (k === "+" || k === "=") { this.zoomTo(this.z * 1.4); return true; }
    if (k === "-") { this.zoomTo(this.z / 1.4); return true; }
    return false;
  }
  rig() {
    const st = this.stage;
    let t0 = null, pinch = null, pan = null, lastTap = 0, moved = false;
    const side = (x) => {      // which way a tap at x turns: -1 back, 1 on, 0 the middle
      const r = st.getBoundingClientRect(), f = (x - r.left) / r.width;
      const d = f < 0.3 ? -1 : f > 0.7 ? 1 : 0;
      return this.o.rtl ? -d : d;
    };
    st.addEventListener("touchstart", (e) => {
      moved = false;
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: this.z };
        pan = null;
        return;
      }
      const t = e.touches[0];
      t0 = { x: t.clientX, y: t.clientY, time: Date.now() };
      pan = this.z > 1.01 ? { x: t.clientX, y: t.clientY, tx: this.tx, ty: this.ty } : null;
    }, { passive: true });
    st.addEventListener("touchmove", (e) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        this.zoomTo(pinch.z * d / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        moved = true;
        return;
      }
      const t = e.touches[0];
      if (!t0) return;
      if (Math.abs(t.clientX - t0.x) > 8 || Math.abs(t.clientY - t0.y) > 8) moved = true;
      if (pan) {
        e.preventDefault();
        this.tx = pan.tx + t.clientX - pan.x; this.ty = pan.ty + t.clientY - pan.y;
        this.clamp(); this.apply();
      }
    }, { passive: false });
    st.addEventListener("touchend", (e) => {
      if (pinch) { if (e.touches.length === 0) pinch = null; t0 = null; return; }
      if (!t0 || pan) { t0 = null; pan = null; return; }
      const t = e.changedTouches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y;
      const quick = Date.now() - t0.time < 700;
      t0 = null;
      if (moved && quick && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        const d = dx < 0 ? 1 : -1;
        if ((this.o.rtl ? -d : d) > 0) this.next(); else this.prev();
      }
    }, { passive: true });
    st.addEventListener("click", (e) => {
      if (moved) { moved = false; return; }
      const now = Date.now();
      if (now - lastTap < 320) {       // a double tap: zoom in there, or back out
        lastTap = 0;
        clearTimeout(this.tapT);
        this.zoomTo(this.z > 1.01 ? 1 : 2.4, e.clientX, e.clientY);
        return;
      }
      lastTap = now;
      const d = side(e.clientX);
      clearTimeout(this.tapT);
      this.tapT = setTimeout(() => {
        if (this.z > 1.01) return;
        if (d > 0) this.next(); else if (d < 0) this.prev(); else if (this.o.onMiddle) this.o.onMiddle();
      }, 260);
    });
    let wheelAt = 0, wheelLast = 0, sum = 0;
    st.addEventListener("wheel", (e) => {
      if (e.ctrlKey) { e.preventDefault(); this.zoomTo(this.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); return; }
      if (this.z > 1.01) { e.preventDefault(); this.tx -= e.deltaX; this.ty -= e.deltaY; this.clamp(); this.apply(); return; }
      if (this.o.fit === "width") {
        const atEnd = e.deltaY > 0 ? st.scrollTop + st.clientHeight >= st.scrollHeight - 2 : st.scrollTop <= 0;
        if (!atEnd) return;                 // the page scrolls first; at its end the next turns
      }
      e.preventDefault();
      const now = Date.now();
      if (now - wheelLast > 250) sum = 0;
      wheelLast = now;
      sum += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      if (Math.abs(sum) < 40 || now - wheelAt < 380) return;
      wheelAt = now;
      const d = sum; sum = 0;
      if (d > 0) this.next(); else this.prev();
    }, { passive: false });
    this.onResize = () => { const g = this.group(this.i); this.show(g[0], 0); };
    window.addEventListener("resize", this.onResize);
  }
}

// a small picture of a page (the shelf's cover, the page grid)
export async function thumb(blob, w = 300) {
  const bmp = await createImageBitmap(blob);
  const h = Math.round(w * bmp.height / bmp.width);
  const c = document.createElement("canvas");
  c.width = w; c.height = Math.min(h, w * 2);
  c.getContext("2d").drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return c.toDataURL("image/jpeg", 0.78);
}
