// (1.10.2) Ross Reader on Android (the APK): what Chrome gives Ross Reader and Android's WebView hasn't got, given
// by the APK (its RRBridge): a book handed over by Open With (as Chrome's launchQueue gives it), Share (files and
// text, through Android's Share sheet), saving a file (Android's Save picker), Print, Read aloud (Android's own
// voices), the screen kept awake, the screen held upright or sideways, and the Back gesture. In Chrome and on the
// desktop this does nothing.
(() => {
  "use strict";
  const N = window.RRBridge;
  if (!N || window.__rrAndroid) return;
  window.__rrAndroid = true;
  const TOKEN = N.token();
  const BASE = "https://rossfs.local/";

  // ---------------------------------------------------------------- what goes wrong, at the foot (for a screenshot)
  const say = (msg) => {
    try {
      let bar = document.getElementById("apkerr");
      if (!bar) {
        if (!document.body) { document.addEventListener("DOMContentLoaded", () => say(msg)); return; }
        bar = document.createElement("div");
        bar.id = "apkerr";
        bar.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;background:#8b1e1e;color:#fff;font:13px/1.35 sans-serif;" +
          "padding:8px 34px 8px 10px;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.4);white-space:pre-wrap;max-height:40vh;overflow:auto";
        const x = document.createElement("button");
        x.textContent = "✕";
        x.style.cssText = "position:absolute;right:6px;top:4px;background:none;border:0;color:#fff;font-size:16px";
        x.onclick = () => bar.remove();
        bar.appendChild(x);
        document.body.appendChild(bar);
      }
      const line = document.createElement("div");
      line.textContent = "Ross Reader APK (" + N.version() + "): " + msg;
      bar.appendChild(line);
      while (bar.childNodes.length > 7) bar.childNodes[1].remove();
    } catch (e) { /* nothing more */ }
  };
  window.addEventListener("error", (e) => say((e.message || "Error") + (e.filename ? " (" + e.filename.split("/").pop() + ":" + e.lineno + ")" : "")));
  window.addEventListener("unhandledrejection", (e) => { const r = e.reason; say("Unhandled: " + ((r && (r.name + ": " + r.message)) || String(r))); });

  // ---------------------------------------------------------------- bytes to the APK, a megabyte at a time
  async function send(blob) {
    const id = N.blobBegin(TOKEN);
    if (!id) throw new DOMException("The tablet couldn't take it.", "NotAllowedError");
    const STEP = 768 * 1024;
    for (let at = 0; at < blob.size; at += STEP) {
      const b64 = await new Promise((ok, no) => {
        const fr = new FileReader();
        fr.onload = () => ok(String(fr.result).slice(String(fr.result).indexOf(",") + 1));
        fr.onerror = () => no(fr.error);
        fr.readAsDataURL(blob.slice(at, at + STEP));
      });
      if (!N.blobChunk(TOKEN, id, b64)) throw new DOMException("The tablet couldn't take it.", "NotAllowedError");
    }
    return id;
  }

  // ---------------------------------------------------------------- Share: files, or text, through Android's sheet
  navigator.canShare = (d) => !!d && (!!(d.files && d.files.length) || !!d.text || !!d.url || !!d.title);
  navigator.share = async (d) => {
    if (!d) throw new TypeError("Nothing to share.");
    if (d.files && d.files.length) {
      const f = d.files[0];
      const id = await send(f);
      N.blobShare(TOKEN, id, f.name || "file", f.type || "application/octet-stream", d.title || "");
      return;
    }
    N.shareText(TOKEN, d.title || "", [d.text, d.url].filter(Boolean).join("\n"));
  };
  // a file "downloaded" (a link with download, to the page's own bytes): Android's Save picker
  document.addEventListener("click", async (e) => {
    const a = e.target && e.target.closest && e.target.closest("a[download]");
    if (!a || !/^(blob|data):/.test(a.href)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    try {
      const blob = await (await fetch(a.href)).blob();
      const id = await send(blob);
      N.blobSave(TOKEN, id, a.download || "file", blob.type || "application/octet-stream");
    } catch (err) { say("couldn't save: " + err.message); }
  }, true);

  // ---------------------------------------------------------------- Print: Android's print (and Save as PDF)
  window.print = () => { N.print(TOKEN, document.title || "Ross Reader"); };

  // ---------------------------------------------------------------- Read aloud: Android's voices
  let n = 0, voices = [], speaking = false, paused = false;
  const live = {};
  function Utt(text) { this.text = text || ""; this.lang = ""; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1;
    this.onend = null; this.onstart = null; this.onerror = null; this._l = {}; }
  Utt.prototype.addEventListener = function (k, f) { (this._l[k] = this._l[k] || []).push(f); };
  Utt.prototype.removeEventListener = function (k, f) { this._l[k] = (this._l[k] || []).filter((g) => g !== f); };
  Utt.prototype._fire = function (k) { const e = { type: k, utterance: this }; if (this["on" + k]) this["on" + k](e); (this._l[k] || []).forEach((f) => f(e)); };
  const synth = {
    get speaking() { return speaking; }, get paused() { return paused; }, get pending() { return false; },
    getVoices() { return voices; },
    speak(u) { const id = ++n; live[id] = u; speaking = true; N.speak(TOKEN, id, u.text || "", (u.voice && u.voice.lang) || u.lang || "", u.rate || 1); u._fire("start"); },
    cancel() { for (const k of Object.keys(live)) delete live[k]; speaking = false; paused = false; N.speechCancel(TOKEN); },
    pause() { paused = true; N.speechPause(TOKEN); },
    resume() { paused = false; N.speechResume(TOKEN); },
    addEventListener() {}, removeEventListener() {}, onvoiceschanged: null,
  };
  window.__rrSpeechEnded = (id) => { const u = live[id]; delete live[id]; if (!Object.keys(live).length) speaking = false; if (u) u._fire("end"); };
  window.__rrVoices = (list) => { voices = list.map((v) => ({ name: v.name, lang: v.lang, voiceURI: v.name, localService: true, default: !!v.default })); if (synth.onvoiceschanged) synth.onvoiceschanged({}); };
  try { Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true }); } catch (e) { /* kept */ }
  window.SpeechSynthesisUtterance = Utt;
  try { const v = JSON.parse(N.voices() || "[]"); if (v.length) window.__rrVoices(v); } catch (e) { /* later */ }

  // ---------------------------------------------------------------- the screen kept awake while reading
  try {
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: {
      async request() {
        N.keepAwake(TOKEN, true);
        const l = {};
        const s = { released: false, type: "screen", addEventListener(k, f) { (l[k] = l[k] || []).push(f); }, removeEventListener() {},
          async release() { if (s.released) return; s.released = true; N.keepAwake(TOKEN, false); (l.release || []).forEach((f) => f({ type: "release" })); } };
        return s;
      } } });
  } catch (e) { /* kept */ }

  // ---------------------------------------------------------------- the screen held upright or sideways
  if (window.ScreenOrientation && ScreenOrientation.prototype) {
    ScreenOrientation.prototype.lock = function (o) { N.orient(TOKEN, String(o || "any")); return Promise.resolve(); };
    ScreenOrientation.prototype.unlock = function () { N.orient(TOKEN, "any"); };
  }

  // ---------------------------------------------------------------- Open With: as Chrome's launchQueue gives a book
  class LaunchedFile {
    constructor(path, name) { this.kind = "file"; this._p = path; this.name = name; }
    async getFile() {
      const r = await fetch(BASE + "read?" + new URLSearchParams({ t: TOKEN, path: this._p }), { cache: "no-store" });
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch (e) { /* none */ } throw new DOMException(j.message || "The book couldn't be read.", j.name || "NotReadableError"); }
      const b = await r.blob();
      return new File([b], this.name, { lastModified: Number(r.headers.get("X-Mtime")) || Date.now(), type: b.type });
    }
    async queryPermission() { return "granted"; }
    async requestPermission() { return "granted"; }
  }
  const waiting = [];
  let consumer = null;
  const give = (files) => { const lp = { files, targetURL: location.href }; if (consumer) consumer(lp); else waiting.push(lp); };
  const lq = { setConsumer(fn) { consumer = fn; while (waiting.length) fn(waiting.shift()); } };
  try { Object.defineProperty(window, "launchQueue", { value: lq, configurable: true, writable: true }); }
  catch (e) { try { const own = window.launchQueue; if (own) own.setConsumer = lq.setConsumer; } catch (e2) { /* none */ } }
  window.__rwLaunch = (list) => give(list.map((f) => new LaunchedFile(f.path, f.name)));
  (async () => {
    try { const r = await fetch(BASE + "launches?" + new URLSearchParams({ t: TOKEN }), { cache: "no-store" }); const l = await r.json(); if (l.length) window.__rwLaunch(l); }
    catch (e) { say("Open With didn't get through: " + e.message); }
  })();

  // ---------------------------------------------------------------- Back: what's open closes; a book goes back to the
  // library; on the library, false (the APK then goes to the background, keeping your place)
  window.__rwBack = () => {
    const shown = (id) => { const e = document.getElementById(id); return !!e && !e.hidden && getComputedStyle(e).display !== "none"; };
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
    if (shown("sheet") || shown("panel") || document.querySelector(".present")) {
      const t = document.activeElement || document.body;
      t.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
      return true;
    }
    if (shown("reader")) { history.back(); return true; }
    return false;
  };
})();
