// Ross Reader: an e-book (EPUB) and PDF reader for phone and tablet, with Ross Note's and RW-Draft's outline,
// bookmarks, highlights, comments and export. The books, your place in each and your marks stay on this device
// (IndexedDB); a book's marks can be saved as <book>.epub.notes, the file Ross Writer and RW-Draft share.
import { readEpub } from "./epub.js";
import { readWord, readMarkdown } from "./docs.js";
import { readComic, fixedEpub, ComicView, thumb } from "./comic.js";
import * as wordio from "./wordio.js";
import * as md from "./md.js";

export const VERSION = "1.10.2";
const $ = (id) => document.getElementById(id);
const OBJ = md.OBJ || "￼";
const NOTE_TOKEN = /([fe]-?\d+)/;
const COLOURS = [["lightGray", "Grey"], ["yellow", "Yellow"], ["green", "Green"], ["cyan", "Blue"], ["magenta", "Pink"], ["orange", "Orange"]];
const FONTS = [["Caladea", "Cambria (Caladea)"], ["Literata", "Literata"], ["EB Garamond", "Garamond"], ["Lora", "Lora"],
  ["Georgia", "Georgia"], ["Inter", "Sans (Inter)"]];

// ------------------------------------------------------------------ storage: books, their files, settings
let DB = null;
function db() {
  if (DB) return DB;
  DB = new Promise((ok, bad) => {
    const r = indexedDB.open("rossreader", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("books", { keyPath: "id" });
      d.createObjectStore("files");
      d.createObjectStore("kv");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  return DB;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((ok, bad) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => ok(req && req.result);
    t.onerror = () => bad(t.error);
  });
}
const dbGet = (s, k) => tx(s, "readonly", (o) => o.get(k));
const dbPut = (s, v, k) => tx(s, "readwrite", (o) => (k === undefined ? o.put(v) : o.put(v, k)));
const dbDel = (s, k) => tx(s, "readwrite", (o) => o.delete(k));
const dbAll = (s) => tx(s, "readonly", (o) => o.getAll());
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

const S = { theme: "light", font: "Caladea", size: 19, lh: 1.55, margin: 6, align: "justify", mode: "paged", hl: "lightGray",
  awake: true, author: "", panelW: 340, width: "full", spread: true, arrows: "auto", popGap: 56, popAt: null, vmargin: 22, orient: "auto", cfit: "page", cspread: true, shelfSort: "opened", shelfView: "grid", readOpen: true };
const MEASURE = { narrow: 25, medium: 30, wide: 37 };   // the longest line (em): about 55, 65 and 80 letters
async function loadSettings() {
  try { Object.assign(S, (await dbGet("kv", "settings")) || {}); } catch (e) { /* defaults */ }
  if (!S.greyFirst) { S.hl = "lightGray"; S.greyFirst = true; saveSettings(); }   // (1.3.0) grey, the colour preferred
}
let settingsTimer = 0;
function saveSettings() { clearTimeout(settingsTimer); settingsTimer = setTimeout(() => dbPut("kv", { ...S }, "settings").catch(() => {}), 300); }

// ------------------------------------------------------------------ little helpers
function toast(msg, ms = 1800) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, ms);
}
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const safeName = (s) => (s || "book").replace(/[\\/:*?"<>|\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().slice(0, 90) || "book";
const mkId = () => "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function applyLook() {
  document.body.className = S.theme;
  const r = document.documentElement.style;
  r.setProperty("--size", S.size + "px");
  r.setProperty("--lh", S.lh);
  r.setProperty("--margin", S.margin + "%");
  r.setProperty("--vpad", (S.vmargin ?? 22) + "px");
  r.setProperty("--align", S.align);
  r.setProperty("--font", `"${S.font}", Cambria, Georgia, serif`);
  r.setProperty("--panel-w", S.panelW + "px");
  const rd = $("reader");
  if (rd) { rd.classList.toggle("arrows-on", S.arrows === "on"); rd.classList.toggle("arrows-off", S.arrows === "off"); }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = S.theme === "dark" ? "#202225" : S.theme === "sepia" ? "#ebe1c9" : "#f3efe6";
}
// a file to keep: shared (phone: Save to Files, Gmail…), else downloaded
async function giveFile(blob, name, share = true) {
  const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
  if (share && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e && e.name === "AbortError") return false; }
  }
  const a = el("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  toast("Saved " + name);
  return true;
}
// text sent on: the Share sheet (Gmail, Messages, Keep…), else an email
async function giveText(text, subject) {
  if (navigator.share) {
    try { await navigator.share({ title: subject, text }); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  location.href = "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(text.slice(0, 1800));
}

// ------------------------------------------------------------------ the docked sheet (no floating windows)
function sheet(build) {
  if (typeof hidePop === "function") hidePop();
  const box = $("sheet-in");
  box.textContent = "";
  build(box);
  $("sheet").hidden = false;
  return box;
}
function closeSheet() { $("sheet").hidden = true; $("sheet-in").textContent = ""; }
function sheetHead(box, title) {
  const h = el("h3", "", title);
  const x = el("button", "icon", "✕");
  x.onclick = closeSheet;
  h.append(x);
  box.append(h);
}
// a question with buttons ([[label, value, main]]): the value, or null
function ask(title, body, buttons) {
  return new Promise((ok) => {
    sheet((box) => {
      sheetHead(box, title);
      if (typeof body === "string") box.append(el("p", "", body)); else if (body) box.append(body);
      const row = el("div", "row");
      const cancel = el("button", "", "Cancel");
      cancel.onclick = () => { closeSheet(); ok(null); };
      row.append(cancel);
      for (const [label, value, main] of buttons) {
        const b = el("button", main === "danger" ? "danger" : main ? "primary" : "", label);
        b.onclick = () => { closeSheet(); ok(value); };
        row.append(b);
      }
      box.append(row);
    });
  });
}

// ------------------------------------------------------------------ the library
// 1.9.0: the books on the shelf, those being read and those read (kept apart below)
const shelfCards = () => [...document.querySelectorAll("#shelf .bookcard, #shelf-read .bookcard")];
const readDate = (t) => { const d = new Date(t); return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); };
async function markRead(ids, on) {
  for (const id of ids) {
    const b = await dbGet("books", id);
    if (!b) continue;
    if (on) b.read = b.read || Date.now(); else delete b.read;
    await dbPut("books", b);
  }
  toast(on ? (ids.length === 1 ? "Marked as read" : ids.length + " books marked as read") : (ids.length === 1 ? "Marked as not read" : ids.length + " books marked as not read"), 2200);
}
function showView() {
  $("library").classList.toggle("listview", S.shelfView === "list");
  $("shelf-view").textContent = S.shelfView === "list" ? "Covers" : "List";
  $("read-head").setAttribute("aria-expanded", S.readOpen ? "true" : "false");
  $("shelf-read").hidden = !S.readOpen;
}

// 1.8.0: books chosen on the shelf, to delete together
const picked = new Set();
let lastPick = null, longPressed = false, choosing = false;
const selecting = () => choosing || picked.size > 0;
function pick(id, on) {
  if (on === undefined ? picked.has(id) : !on) picked.delete(id); else picked.add(id);
  lastPick = id;
  if (picked.size) choosing = true;
  showPicked();
}
function pickRange(a, b) {
  const cards = shelfCards().filter((c) => !c.classList.contains("off"));
  const i = cards.findIndex((c) => c.dataset.id === a), j = cards.findIndex((c) => c.dataset.id === b);
  if (i < 0 || j < 0) return pick(b);
  for (const c of cards.slice(Math.min(i, j), Math.max(i, j) + 1)) picked.add(c.dataset.id);
  lastPick = b;
  choosing = true;
  showPicked();
}
function showPicked() {
  for (const c of shelfCards()) c.classList.toggle("picked", picked.has(c.dataset.id));
  const on = selecting();
  $("library").classList.toggle("selecting", on);
  $("shelf-selbar").hidden = !on;
  $("shelf-select").hidden = on;
  $("shelf-picked").textContent = picked.size ? (picked.size === 1 ? "1 book selected" : picked.size + " books selected") : "Tap the books to select them";
  $("sel-delete").disabled = !picked.size;
  const ps = [...picked].map((id) => shelfCards().find((c) => c.dataset.id === id)).filter(Boolean);
  $("sel-read").hidden = !ps.length || ps.every((c) => c.classList.contains("read"));
  $("sel-unread").hidden = !ps.length || !ps.some((c) => c.classList.contains("read"));
}
function endPicking() { picked.clear(); choosing = false; lastPick = null; showPicked(); }
function pickAll() {
  for (const c of shelfCards()) if (!c.classList.contains("off") && c.offsetParent !== null) picked.add(c.dataset.id);
  choosing = true;
  showPicked();
}
async function deletePicked() {
  if (!picked.size) return;
  const ids = [...picked];
  const books = (await Promise.all(ids.map((id) => dbGet("books", id)))).filter(Boolean);
  const names = books.map((b) => "“" + (b.title || b.name) + "”");
  const list = el("div");
  list.append(el("p", "", (ids.length === 1 ? names[0] + " is" : "These " + ids.length + " books are") +
    " removed from Ross Reader on this device, with the highlights, comments and bookmarks in them (save those first from a book's ⋮ menu if you want them). The files they came from aren't touched."));
  if (ids.length > 1) {
    const ul = el("ul", "dellist");
    for (const n of names.slice(0, 12)) ul.append(el("li", "", n));
    if (names.length > 12) ul.append(el("li", "", "…and " + (names.length - 12) + " more"));
    list.append(ul);
  }
  const v = await ask(ids.length === 1 ? "Delete this book?" : "Delete " + ids.length + " books?", list, [["Delete Selected", "yes", "danger"]]);
  if (v !== "yes") return;
  for (const id of ids) { await dbDel("books", id); await dbDel("files", id); }
  endPicking();
  await showLibrary();
  toast(ids.length === 1 ? "1 book deleted" : ids.length + " books deleted", 2500);
}

// 1.6.0: the shelf searched (titles, authors, file names; capitals and accents don't matter) and put in order
const fold = (s) => String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const sortKeyTitle = (b) => fold(b.title || b.name).replace(/^(the|a|an)\s+/, "");
function sortKeyAuthor(b) {
  const a = String(b.author || "").split(/;|&| and /)[0].trim();
  if (!a) return "\uffff";                                   // no author: at the end
  if (a.includes(",")) return fold(a);                        // "Imani, Blair"
  const w = a.split(/\s+/);
  return fold(w[w.length - 1] + " " + w.slice(0, -1).join(" "));   // "Blair Imani" by Imani
}
function sortShelf(books) {
  const cmp = (x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
  const by = {
    opened: (a, b) => (b.opened || 0) - (a.opened || 0),
    added: (a, b) => (b.added || 0) - (a.added || 0),
    title: (a, b) => cmp(sortKeyTitle(a), sortKeyTitle(b)),
    author: (a, b) => cmp(sortKeyAuthor(a), sortKeyAuthor(b)) || cmp(sortKeyTitle(a), sortKeyTitle(b)),
  }[S.shelfSort] || ((a, b) => (b.opened || 0) - (a.opened || 0));
  return books.slice().sort(by);
}
// 1.6.0: a PDF's title, author and cover from the PDF itself (books added before 1.6.0 get theirs on the shelf)
async function pdfShelfInfo(rec, file) {
  rec.pdfinfo = 1;
  try {
    const R = await import("./research.js");
    const info = await R.pdfInfo(new Uint8Array(await file.arrayBuffer()));
    if (info.title) rec.title = info.title;
    if (info.author) rec.author = info.author;
    if (info.cover) rec.cover = info.cover;
  } catch (e) { /* the file name stays the title */ }
}
let fillingPdfs = false;
async function fillPdfInfo(books) {
  if (fillingPdfs) return;
  fillingPdfs = true;
  try {
    for (const b of books) {
      if (b.kind !== "pdf" || b.pdfinfo) continue;
      const file = await dbGet("files", b.id);
      if (!file) continue;
      await pdfShelfInfo(b, file);
      await dbPut("books", b);
      const card = shelfCards().find((c) => c.dataset.id === b.id);
      if (card && !$("library").hidden) {
        card.dataset.find = fold([b.title, b.author, b.name].join(" "));
        const cv = card.querySelector(".cover");
        if (b.cover) { cv.textContent = ""; const im = el("img"); im.src = b.cover; im.alt = ""; cv.append(im); }
        card.querySelector(".t").textContent = b.title || b.name;
        if (b.author && !card.querySelector(".a")) card.querySelector(".t").after(el("div", "a", b.author));
        filterShelf();
      }
    }
  } finally { fillingPdfs = false; }
}
function filterShelf() {
  const q = $("shelf-q").value;
  const words = fold(q).split(/\s+/).filter(Boolean);
  const cards = shelfCards();
  let shown = 0;
  for (const c of cards) {
    const ok = words.every((w) => c.dataset.find.includes(w));
    c.classList.toggle("off", !ok);
    if (ok) shown++;
  }
  $("shelf-count").textContent = words.length ? shown + " of " + cards.length : cards.length + (cards.length === 1 ? " book" : " books");
  $("shelf-none").hidden = !(words.length && !shown && cards.length);
  const readCards = [...$("shelf-read").children], readShown = readCards.filter((c) => !c.classList.contains("off")).length;
  $("read-count").textContent = words.length ? readShown + " of " + readCards.length : readCards.length;
  $("read-head").hidden = !readCards.length || (words.length > 0 && !readShown);
  $("shelf-none-q").textContent = q.trim();
  return cards.filter((c) => !c.classList.contains("off"));
}
function setupShelfTools() {
  const q = $("shelf-q");
  q.addEventListener("input", filterShelf);
  q.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); if (q.value) { q.value = ""; filterShelf(); } else q.blur(); }
    else if (e.key === "Enter") { const left = filterShelf(); if (left.length === 1) openBook(left[0].dataset.id); else if (left.length) left[0].querySelector(".cover").focus?.(); }
    else if (e.key === "ArrowDown") { const left = filterShelf(); if (left.length) { e.preventDefault(); left[0].focus(); } }
  });
  $("shelf-sort").addEventListener("change", () => { S.shelfSort = $("shelf-sort").value; saveSettings(); showLibrary(); });
  $("shelf-clear").onclick = () => { q.value = ""; filterShelf(); q.focus(); };
  $("shelf-select").onclick = () => { choosing = true; showPicked(); };
  $("sel-all").onclick = pickAll;
  $("sel-read").onclick = async () => { const ids = [...picked]; if (!ids.length) return; await markRead(ids, true); endPicking(); showLibrary(); };
  $("sel-unread").onclick = async () => { const ids = [...picked]; if (!ids.length) return; await markRead(ids, false); endPicking(); showLibrary(); };
  $("shelf-view").onclick = () => { S.shelfView = S.shelfView === "list" ? "grid" : "list"; saveSettings(); showView(); };
  $("read-head").onclick = () => { S.readOpen = !S.readOpen; saveSettings(); showView(); };
  $("sel-cancel").onclick = endPicking;
  $("sel-delete").onclick = deletePicked;
  // on the bookshelf: Ctrl+F, or just starting to type, goes to the search box
  document.addEventListener("keydown", (e) => {
    if ($("library").hidden || !$("reader").hidden) return;
    if (!$("sheet").hidden) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "");
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); q.focus(); q.select(); return; }
    // 1.8.0: Ctrl+A chooses all the books shown, Delete deletes those chosen (asks first), Esc stops choosing
    if (!typing && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") { e.preventDefault(); pickAll(); return; }
    if (!typing && (e.key === "Delete" || e.key === "Backspace") && picked.size) { e.preventDefault(); deletePicked(); return; }
    if (!typing && e.key === "Escape" && selecting()) { e.preventDefault(); endPicking(); return; }
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && e.key.trim() && !$("shelf-tools").hidden) {
      q.focus();                  // the key itself then lands in the box
    }
  });
}
async function showLibrary() {
  stopSpeaking();
  if (B.rec) dbPut("kv", null, "reading").catch(() => {});
  closeBook();
  $("reader").hidden = true;
  $("library").hidden = false;
  const books = sortShelf(await dbAll("books"));
  const shelf = $("shelf"), done = $("shelf-read");
  shelf.textContent = "";
  done.textContent = "";
  showView();
  $("shelf-empty").hidden = books.length > 0;
  $("shelf-tools").hidden = books.length === 0;
  $("shelf-sort").value = S.shelfSort;
  $("lib-version").textContent = "Ross Reader " + VERSION;
  for (const b of books) {
    const card = el("div", "bookcard");
    card.tabIndex = 0;
    card.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); openBook(b.id); } };
    card.dataset.find = fold([b.title, b.author, b.name].join(" "));
    card.dataset.id = b.id;
    const cover = el("div", "cover" + (b.kind === "slides" ? " slidecover" : ""));
    if (b.cover) { const im = el("img"); im.src = b.cover; im.alt = ""; cover.append(im); } else cover.textContent = b.title || b.name;
    card.append(cover);
    card.append(el("span", "kind", { pdf: "PDF", docx: "WORD", md: "TEXT", comic: "COMIC", slides: "SLIDES" }[b.kind] || "EPUB"));
    card.append(el("div", "t", b.title || b.name));
    if (b.author) card.append(el("div", "a", b.author));
    if (b.read) { card.classList.add("read"); card.append(el("div", "done", "✓ Read " + readDate(b.read))); }
    if (b.kind !== "pdf" && !b.read) card.title = (b.pct ? Math.round(b.pct * 100) + "% read" : "Not started");
    if (b.opened) card.append(el("div", "when", "Opened " + readDate(b.opened)));
    if (b.kind !== "pdf") {
      const pb = el("div", "pbar");
      const i = el("i");
      i.style.width = Math.round((b.pct || 0) * 100) + "%";
      pb.append(i);
      card.append(pb);
      card.append(el("div", "pct", b.pct ? Math.round(b.pct * 100) + "% read" : "Not started"));
    }
    const del = el("button", "del", "✕");
    del.title = "Remove from the library";
    del.onclick = async (e) => {
      e.stopPropagation();
      const v = await ask("Remove “" + (b.title || b.name) + "”?", "It's removed from Ross Reader on this device, with your highlights, comments and bookmarks in it (save them first from the book's ⋮ menu if you want them). The file it came from isn't touched.", [["Remove", "yes", true]]);
      if (v !== "yes") return;
      await dbDel("books", b.id);
      await dbDel("files", b.id);
      showLibrary();
    };
    card.append(del);
    const tick = el("span", "tick", "✓");
    card.append(tick);
    if (picked.has(b.id)) card.classList.add("picked");
    // 1.8.0: Ctrl-click (or Shift-click for a run) chooses; while choosing, a tap does; press and hold starts it
    card.onclick = (e) => {
      if (longPressed) { longPressed = false; return; }
      if (e.shiftKey && lastPick) { pickRange(lastPick, b.id); return; }
      if (e.ctrlKey || e.metaKey || selecting()) { pick(b.id); return; }
      openBook(b.id);
    };
    let hold = 0;
    card.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      clearTimeout(hold);
      hold = setTimeout(() => { longPressed = true; pick(b.id, true); if (navigator.vibrate) navigator.vibrate(15); }, 550);
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave", "pointermove"]) card.addEventListener(ev, (e) => {
      if (ev === "pointermove" && Math.abs(e.movementX) + Math.abs(e.movementY) < 3) return;
      clearTimeout(hold);
    });
    card.addEventListener("contextmenu", (e) => { if (longPressed || selecting()) e.preventDefault(); });
    (b.read ? done : shelf).append(card);
  }
  const nRead = done.children.length;
  $("read-head").hidden = nRead === 0;
  $("read-count").textContent = nRead;
  for (const id of [...picked]) if (!books.some((b) => b.id === id)) picked.delete(id);
  showPicked();
  filterShelf();
  fillPdfInfo(books);
}
// 1.7.0: several at once (Open a Book…, dropped on the shelf, or opened with Ross Reader): all go on the shelf,
// and with just one it opens as before
async function addFiles(files) {
  files = [...(files || [])].filter(Boolean);
  if (!files.length) return;
  if (files.length === 1) return addFile(files[0]);
  const got = { added: 0, already: 0, skipped: [], failed: [] };
  for (let k = 0; k < files.length; k++) {
    toast("Adding " + (k + 1) + " of " + files.length + ": " + files[k].name, 60000);
    let r;
    try { r = await addFile(files[k], { open: false, quiet: true }); } catch (e) { r = { status: "failed" }; }
    if (r.status === "added") got.added++;
    else if (r.status === "already") got.already++;
    else if (r.status === "skipped") got.skipped.push(files[k].name);
    else got.failed.push(files[k].name);
  }
  if (!$("library").hidden) await showLibrary();
  const bits = [got.added === 1 ? "1 book added" : got.added + " books added"];
  if (got.already) bits.push(got.already + " already on the shelf");
  if (got.skipped.length) bits.push("not a kind Ross Reader opens: " + got.skipped.join(", "));
  if (got.failed.length) bits.push("couldn't be read: " + got.failed.join(", "));
  toast(bits.join(" · "), got.skipped.length || got.failed.length ? 9000 : 4000);
}
async function addFile(file, how = {}) {
  const open = how.open !== false;
  const say = (m, t) => { if (!how.quiet) toast(m, t); };
  if (!file) return { status: "skipped" };
  let kind = kindOf(file);
  if (!kind) { say("Ross Reader opens e-books (EPUB), comics (CBZ, CBR, CB7), PDFs, Word files (.docx), PowerPoint slide shows (.pptx) and Markdown or text files.", 4000); return { status: "skipped" }; }
  const id = safeName(file.name) + ":" + file.size;
  let rec = await dbGet("books", id);
  if (!rec) {
    rec = { id, name: file.name, kind, title: file.name.replace(/\.(epub|pdf|docx|pptx|md|markdown|txt|cbz|cbr|cb7|cbt)$/i, "").replace(/[_]+/g, " "), author: "", size: file.size, added: Date.now(),
      opened: Date.now(), pct: 0, place: null, marks: [] };
    // an EPUB laid out page by page (a comic or picture book): read as a comic
    if (kind === "epub") { try { if (await fixedEpub(await file.arrayBuffer())) kind = rec.kind = "comic"; } catch (e) { /* an ordinary e-book */ } }
    if (kind === "comic") {
      try {
        const c = await readComic(file);
        if (!c || !c.pages.length) throw new Error("no pages (pictures) in it");
        rec.title = c.title || rec.title;
        rec.author = c.author || "";
        rec.rtl = !!c.rtl;
        rec.pages = c.pages.length;
        rec.cover = await thumb(await c.pages[0].get()).catch(() => null);
      } catch (e) { say("That comic couldn't be read: " + ((e && e.message) || e), 4000); return { status: "failed" }; }
    } else if (kind === "pdf") {
      await pdfShelfInfo(rec, file);
    } else if (kind === "slides") {
      try {
        const { readPptx } = await import("./pptx.js");
        const deck = await readPptx(await file.arrayBuffer(), file.name);
        rec.title = deck.title || rec.title;
        rec.author = deck.author || "";
        rec.pages = deck.count;
        rec.cover = await deck.cover().catch(() => null);
        deck.close();
      } catch (e) { say("That slide show couldn't be read: " + ((e && e.message) || e), 4000); return { status: "failed" }; }
    } else {
      try {
        const book = await loadBook(kind, file);
        rec.title = book.title || rec.title;
        rec.author = book.author || "";
        rec.cover = await coverOf(book);
      } catch (e) { say("That file couldn't be read: " + ((e && e.message) || e), 4000); return { status: "failed" }; }
    }
    await dbPut("files", file, id);
    await dbPut("books", rec);
    if (open) openBook(id);
    return { status: "added", id };
  }
  if (open) openBook(id);
  return { status: "already", id };
}
function kindOf(file) {
  const n = file.name.toLowerCase();
  if (n.endsWith(".pdf") || file.type === "application/pdf") return "pdf";
  if (n.endsWith(".epub") || file.type === "application/epub+zip") return "epub";
  if (n.endsWith(".docx")) return "docx";
  if (n.endsWith(".pptx")) return "slides";
  if (/\.(cbz|cbr|cb7|cbt)$/.test(n)) return "comic";
  if (/\.(md|markdown|txt)$/.test(n) || /^text\//.test(file.type)) return "md";
  return null;
}
async function loadBook(kind, file) {
  if (kind === "docx") return readWord(await file.arrayBuffer(), file.name);
  if (kind === "md") return readMarkdown(await file.text(), file.name);
  return readEpub(new Uint8Array(await file.arrayBuffer()));
}
// the cover: the book's own (its manifest's cover, else the first picture), made small for the shelf
async function coverOf(book) {
  let f = null;
  for (const [path, file] of book.media) { if (/cover/i.test(path)) { f = file; break; } }
  if (!f) f = [...book.media.values()][0];
  if (!f) return null;
  try {
    const bmp = await createImageBitmap(f);
    const w = 300, h = Math.round(300 * bmp.height / bmp.width);
    const c = document.createElement("canvas");
    c.width = w; c.height = Math.min(h, 600);
    c.getContext("2d").drawImage(bmp, 0, 0, w, h);
    return c.toDataURL("image/jpeg", 0.8);
  } catch (e) { return null; }
}

// ------------------------------------------------------------------ the book open
const B = { rec: null, book: null, entries: [], urls: [], sec: null, page: 0, pages: 1, total: 1, before: new Map(),
  pdf: null, dirty: false };
function pad4(n) { return String(n).padStart(4, "0"); }
async function openBook(id) {
  const rec = await dbGet("books", id);
  const file = await dbGet("files", id);
  if (!rec || !file) { toast("That book isn't here any more."); showLibrary(); return; }
  closeBook();
  B.rec = rec;
  rec.opened = Date.now();
  dbPut("books", rec);
  dbPut("kv", id, "reading").catch(() => {});
  $("library").hidden = true;
  $("reader").hidden = false;
  $("bk-title").textContent = rec.title || rec.name;
  $("bk-chapter").textContent = rec.author || "";
  history.pushState({ book: id }, "");
  wakeOn();
  holdOrientation(false);
  if (rec.kind === "pdf") return openPdf(rec, file);
  if (rec.kind === "comic") return openComic(rec, file);
  if (rec.kind === "slides") return openSlides(rec, file);
  $("comicbox").hidden = true;
  $("slidebox").hidden = true;
  $("view").hidden = false;
  $("pdfbox").hidden = true;
  $("pages").hidden = false;
  for (const b of ["b-panel", "b-search", "b-mark", "b-look", "pg-prev", "pg-next"]) $(b).hidden = false;
  $("foot").hidden = false;
  let book;
  try { book = await loadBook(rec.kind || "epub", file); } catch (e) { toast("That file couldn't be read: " + ((e && e.message) || e), 4000); showLibrary(); return; }
  B.book = book;
  // the entries, numbered as RW-Draft and Ross Writer number them (e0001… in reading order, scenes included)
  B.entries = [];
  let k = 0;
  const walk = (list, depth, parentNotes) => {
    for (const e of list) {
      const id = "e" + pad4(++k);
      const notes = e.notes && e.notes.size ? e.notes : parentNotes || new Map();
      B.entries.push({ id, title: e.title, lines: e.lines, notes, depth, file: e.file });
      if (e.children && e.children.length) walk(e.children, depth + 1, notes);
    }
  };
  walk(book.roots, 0, null);
  const media = new Map();
  for (const [path, f] of book.media) { const u = URL.createObjectURL(f); B.urls.push(u); media.set(path, u); }
  renderBook(media);
  setMode(S.mode, true);
  const p = rec.place;
  if (p && B.entries.some((e) => e.id === p.entry)) goTo(p.entry, p.line || 0, p.pos || 0, false);
  else goTo(B.entries[0] ? B.entries[0].id : null, 0, 0, false);
  if (book.comments && book.comments.length && !rec.wordComments) await bringInWordComments(book.comments);
  paintMarks();
  updateMarkButton();
}
// a Word file's own comments, the first time it's opened: comments of Ross Reader's (one per paragraph they cover)
async function bringInWordComments(list) {
  const at = new Map();
  for (const e of B.entries) e.lines.forEach((ln, i) => { if (ln.src != null && !at.has(ln.src)) at.set(ln.src, [e.id, i + 1]); });
  for (const c of list) {
    const group = c.spans.length > 1 ? mkId() : undefined;
    c.spans.forEach((sp, k) => {
      const where = at.get(sp.src);
      if (!where) return;
      const ln = lineEls(where[0])[where[1]];
      if (!ln) return;
      const t = lineText(ln);
      const start = Math.min(sp.start, t.length), end = sp.end < 0 ? t.length : Math.min(sp.end, t.length);
      if (end <= start) return;
      marks().push({ id: mkId(), kind: "hl", entry: where[0], title: entryOf(where[0]).title, line: where[1], start, end,
        words: t.slice(start, end), colour: null, text: k === 0 ? c.text : "", author: c.author || "", initials: c.initials || "",
        date: c.date || new Date().toISOString(), fromWord: true, ...(group ? { group } : {}) });
    });
  }
  B.rec.wordComments = true;
  await saveMarks();
}
function closeBook() {
  for (const u of B.urls) URL.revokeObjectURL(u);
  B.urls = [];
  B.rec = null; B.book = null; B.entries = []; B.sec = null;
  $("book").textContent = "";
  if (B.pdf && B.pdf.destroy) { try { B.pdf.destroy(); } catch (e) { /* gone */ } }
  B.pdf = null;
  if (B.comic) { B.comic.destroy(); B.comic = null; }
  if (B.slides) { B.slides.destroy(); B.slides = null; }
  $("slidebox").hidden = true;
  $("slidebox").textContent = "";
  $("reader").classList.remove("slides-on");
  $("comicbox").hidden = true;
  $("view").hidden = false;
  $("reader").classList.remove("comic-on");
  $("pdfbox").textContent = "";
  $("panel").hidden = true;
  $("panel-grip").hidden = true;
  closeSheet();
  hidePop();
  wakeOff();
  if (window.CSS && CSS.highlights) CSS.highlights.clear();
}

// ------------------------------------------------------------------ the text: chapters, paragraphs, words
function renderBook(media) {
  const art = $("book");
  art.textContent = "";
  let total = 0;
  B.before = new Map();
  for (const e of B.entries) {
    const sec = el("section");
    sec.dataset.id = e.id;
    const h = el(e.depth ? "h2" : "h1", "ctitle", e.title);
    h.dataset.l = "0";
    sec.append(h);
    let ol = 0;
    const fnum = new Map();
    e.lines.forEach((ln, i) => {
      const p = lineEl(ln, media, e, fnum);
      p.dataset.l = String(i + 1);
      if (ln.kind === "ol") { ol += 1; p.dataset.n = ol; } else if (ln.kind !== "ul") ol = 0;
      sec.append(p);
    });
    art.append(sec);
    const lens = [...sec.children].slice(1).map((x) => lineText(x).length);
    B.before.set(e.id, { start: total, lens });
    total += lens.reduce((a, b) => a + b, 0) + 1;
  }
  B.total = Math.max(1, total);
}
function lineEl(ln, media, e, fnum) {
  const text = (ln.runs || []).map((r) => r.t || "").join("").trim();
  let p;
  if (ln.cells) {
    p = el("div", "tbl");
    const tb = el("table");
    for (const row of ln.cells) {
      const tr = el("tr");
      for (const cell of row) {
        const td = el("td");
        for (const cl of Array.isArray(cell) ? cell : [{ runs: [{ t: String(cell) }] }]) {
          const sub = lineEl({ ...cl, kind: cl.kind && /^h/.test(cl.kind) ? null : cl.kind }, media, e, fnum);
          td.append(sub);
        }
        tr.append(td);
      }
      tb.append(tr);
    }
    p.append(tb);
    return p;
  }
  if (/^h[1-6]$/.test(ln.kind || "")) p = el(ln.kind);
  else if (ln.code) p = el("pre");
  else {
    p = el("p");
    if (ln.kind === "ul" || ln.kind === "ol") { p.classList.add("li"); if (ln.kind === "ol") p.classList.add("ol"); }
    if (ln.kind === "quote") p.classList.add("q");
    if (ln.align === "center") p.classList.add("c");
    if (ln.align === "right") p.classList.add("r");
    if (/^(\*\s*){3,}$|^#$|^~+$|^—+$/.test(text) && ln.align === "center") p.className = "sb";
    if (ln.noIndent) p.classList.add("ni");
  }
  for (const r of ln.runs || []) {
    if (r.img) {
      const im = el("img");
      im.src = media.get(r.img) || (typeof r.img === "string" && /^(https?:|data:)/i.test(r.img) ? r.img : "");
      im.alt = "";
      im.loading = "lazy";
      p.append(im);
      continue;
    }
    for (const piece of String(r.t || "").split(NOTE_TOKEN)) {
      if (!piece) continue;
      if (NOTE_TOKEN.test(piece)) {
        const key = piece.slice(1, -1);
        if (!fnum.has(key)) fnum.set(key, fnum.size + 1);
        const s = el("sup", "fn", String(fnum.get(key)));
        s.dataset.m = piece;
        s.dataset.k = key;
        s.dataset.e = e.id;
        p.append(s);
        continue;
      }
      let node = document.createTextNode(piece);
      const f = r.f || new Set();
      const wrap = (tag, cls) => { const w = el(tag, cls); w.append(node); node = w; };
      if (f.has("h")) wrap("mark", "h");
      if (f.has("sup")) wrap("sup");
      if (f.has("sub")) wrap("sub");
      if (f.has("s")) wrap("s");
      if (f.has("u")) wrap("u");
      if (f.has("i")) wrap("i");
      if (f.has("b")) wrap("b");
      if (r.href && /^(https?:|mailto:)/i.test(r.href)) { wrap("a"); node.href = r.href; node.target = "_blank"; node.rel = "noopener"; }
      p.append(node);
    }
  }
  return p;
}
// a paragraph's letters, counted as RW-Draft counts them (a picture: one; a footnote mark: its token)
function lineText(line) {
  let s = "";
  const walk = (x) => {
    for (const c of x.childNodes) {
      if (c.nodeType === 3) s += c.data;
      else if (c.tagName === "IMG") s += OBJ;
      else if (c.tagName === "SUP" && c.classList.contains("fn")) s += c.dataset.m;
      else walk(c);
    }
  };
  walk(line);
  return s;
}
function pointAt(line, pos) {
  let k = 0, last = [line, 0];
  const walk = (x) => {
    for (const c of x.childNodes) {
      if (c.nodeType === 3) {
        if (k + c.data.length >= pos) return [c, Math.max(0, pos - k)];
        k += c.data.length;
        last = [c, c.data.length];
      } else if (c.tagName === "IMG" || (c.tagName === "SUP" && c.classList.contains("fn"))) {
        const len = c.tagName === "IMG" ? 1 : c.dataset.m.length;
        const i = [...c.parentNode.childNodes].indexOf(c);
        if (k + len > pos) return [c.parentNode, i];
        k += len;
        last = [c.parentNode, i + 1];
      } else {
        const got = walk(c);
        if (got) return got;
      }
    }
    return null;
  };
  return walk(line) || last;
}
function offsetIn(line, node, off) {
  const r = document.createRange();
  r.setStart(line, 0);
  try { r.setEnd(node, off); } catch (e) { return 0; }
  const frag = r.cloneContents();
  const box = el("div");
  box.append(frag);
  return lineText(box).length;
}
const lineOf = (node) => { let n = node && (node.nodeType === 1 ? node : node.parentElement); while (n && !(n.dataset && n.dataset.l != null && n.parentElement && n.parentElement.tagName === "SECTION")) n = n.parentElement; return n; };
const secEl = (id) => $("book").querySelector(`section[data-id="${id}"]`);
const lineEls = (id) => { const s = secEl(id); return s ? [...s.children] : []; };
const entryOf = (id) => B.entries.find((e) => e.id === id);

// ------------------------------------------------------------------ pages or scrolling
const view = () => $("pages");
function setMode(mode, quiet) {
  const at = quiet ? null : held();
  S.mode = mode === "scroll" ? "scroll" : "paged";
  saveSettings();
  const r = $("reader");
  r.classList.toggle("paged", S.mode === "paged");
  r.classList.toggle("scroll", S.mode === "scroll");
  layout();
  if (at) goTo(at.entry, at.line, at.pos, false);
}
// two pages side by side: on a wide screen held sideways (a tablet in landscape), when chosen
const spread = () => S.mode === "paged" && S.spread && view().clientWidth >= 880 && view().clientWidth > view().clientHeight * 1.15;
// the page's margin: the one chosen, or more, so a line is no longer than the page width chosen
// the page arrows showing (a mouse, or chosen): the margin leaves them room, clear of the words
const arrowsShown = () => S.arrows === "on" || (S.arrows !== "off" && matchMedia("(hover: hover) and (pointer: fine)").matches);
function padFor(w) {
  const pad = Math.max(arrowsShown() ? 58 : 14, w * S.margin / 100);
  const em = MEASURE[S.width];
  if (!em) return pad;
  return Math.max(pad, (w - em * S.size) / 2);
}
function layout() {
  const book = $("book");
  const r = $("reader");
  r.style.setProperty("--measure", MEASURE[S.width] ? MEASURE[S.width] + "em" : "100%");
  r.classList.toggle("spread", spread());
  if (S.mode === "paged") {
    const w = view().clientWidth;
    const pw = spread() ? w / 2 : w;
    const pad = padFor(pw);
    book.style.columnWidth = (pw - 2 * pad) + "px";
    book.style.columnGap = (2 * pad) + "px";
    book.style.setProperty("--pad", pad + "px");
    book.style.width = w + "px";
    r.style.setProperty("--edge", edgeZone() + "px");
  } else {
    book.style.columnWidth = "";
    book.style.columnGap = "";
    book.style.width = "";
    book.style.transform = "";
  }
}
function showSection(id) {
  if (B.sec === id && S.mode === "paged") return;
  const book = $("book");
  for (const s of book.children) s.classList.toggle("cur", s.dataset.id === id);
  B.sec = id;
}
function countPages() {
  const w = view().clientWidth;
  B.pages = Math.max(1, Math.ceil(($("book").scrollWidth - 4) / w));
  return B.pages;
}
function showPage(n, slide) {
  const w = view().clientWidth;
  const book = $("book");
  B.page = Math.max(0, Math.min(n, B.pages - 1));
  clearTimeout(showPage.t);
  book.classList.toggle("turning", !!slide);
  book.style.transform = `translateX(${-B.page * w}px)`;
  // the place is read when the page has stopped moving
  if (slide) showPage.t = setTimeout(() => { book.classList.remove("turning"); afterMove(); }, 520);
  else afterMove();
}
// a new chapter: it comes in gently
function fadeIn() { const b = $("book"); b.classList.remove("fade"); void b.offsetWidth; b.classList.add("fade"); setTimeout(() => b.classList.remove("fade"), 480); }
// go to a chapter's paragraph (and letter)
function goTo(entry, line = 0, pos = 0, remember = true) {
  if (!entry) return;
  const secId = entry;
  if (S.mode === "paged") {
    showSection(secId);
    clearTimeout(showPage.t);
    $("book").classList.remove("turning");
    $("book").style.transform = "translateX(0)";
    countPages();
    const ln = lineEls(secId)[line];
    let page = 0;
    if (ln) {
      const r = document.createRange();
      try { r.setStart(...pointAt(ln, pos)); r.collapse(true); } catch (e) { r.selectNodeContents(ln); }
      const rect = r.getClientRects()[0] || ln.getBoundingClientRect();
      const left = rect.left - $("book").getBoundingClientRect().left;
      page = Math.floor((left + 2) / view().clientWidth);
    }
    showPage(page);
  } else {
    B.sec = secId;
    const ln = lineEls(secId)[line] || secEl(secId);
    if (ln) {
      ln.scrollIntoView({ block: "start" });
      if (pos) {
        const r = document.createRange();
        try { r.setStart(...pointAt(ln, pos)); r.collapse(true); const rc = r.getClientRects()[0]; if (rc) view().scrollTop += rc.top - view().getBoundingClientRect().top - 8; } catch (e) { /* the paragraph */ }
      }
    }
    afterMove();
  }
  if (remember) savePlace();
}
function next() {
  letGo();
  if (S.mode === "scroll") { view().scrollBy({ top: view().clientHeight * 0.9, behavior: "smooth" }); return; }
  hidePop();
  if (B.page < B.pages - 1) return showPage(B.page + 1, true);
  const i = B.entries.findIndex((e) => e.id === B.sec);
  if (i >= 0 && i < B.entries.length - 1) { $("book").classList.remove("turning"); showSection(B.entries[i + 1].id); $("book").style.transform = "translateX(0)"; countPages(); showPage(0); fadeIn(); }
  else { showPage(B.page, true); toast("The end of the book."); }
}
function prev() {
  letGo();
  if (S.mode === "scroll") { view().scrollBy({ top: -view().clientHeight * 0.9, behavior: "smooth" }); return; }
  hidePop();
  if (B.page > 0) return showPage(B.page - 1, true);
  const i = B.entries.findIndex((e) => e.id === B.sec);
  if (i > 0) { $("book").classList.remove("turning"); showSection(B.entries[i - 1].id); $("book").style.transform = "translateX(0)"; countPages(); showPage(B.pages - 1); fadeIn(); }
  else showPage(B.page, true);   // the first page: it springs back
}
// where you are: the first words on the page (or at the top of the screen)
function anchor() {
  if (!B.book) return null;
  const vr = view().getBoundingClientRect();
  if (S.mode === "paged") {
    const lines = lineEls(B.sec);
    for (let i = 0; i < lines.length; i++) {
      for (const rc of lines[i].getClientRects()) {
        if (rc.right > vr.left + 4 && rc.left < vr.right - 4 && rc.bottom > vr.top) {
          return { entry: B.sec, line: i, pos: rc.left < vr.left + 4 || lines[i].getClientRects()[0].left < vr.left - 4 ? firstShown(lines[i], (q) => q.left >= vr.left - 2) : 0 };
        }
      }
    }
    return { entry: B.sec, line: 0, pos: 0 };
  }
  const y = vr.top + 6;
  for (const sec of $("book").children) {
    const sr = sec.getBoundingClientRect();
    if (sr.bottom < y) continue;
    const lines = [...sec.children];
    for (let i = 0; i < lines.length; i++) {
      const r = lines[i].getBoundingClientRect();
      if (r.bottom > y) return { entry: sec.dataset.id, line: i, pos: r.top < y ? firstShown(lines[i], (q) => q.top >= y - 2) : 0 };
    }
  }
  return null;
}
// the first letter of a paragraph that's on the screen (letters run in order down the page and across the columns)
function firstShown(line, ok) {
  const len = lineText(line).length;
  const at = (k) => { const r = document.createRange(); try { r.setStart(...pointAt(line, k)); r.setEnd(...pointAt(line, Math.min(len, k + 1))); } catch (e) { return null; } return r.getClientRects()[0] || r.getBoundingClientRect(); };
  let lo = 0, hi = len;
  while (lo < hi) { const mid = (lo + hi) >> 1; const q = at(mid); if (q && ok(q)) hi = mid; else lo = mid + 1; }
  const t = lineText(line);
  let k = Math.min(lo, len);
  while (k > 0 && /\S/.test(t[k - 1]) && k > lo - 30) k--;  // back to the start of that word… unless it started on the page before
  const q = at(k);
  return q && ok(q) ? k : lo;
}
// while the text is resized again and again, the place stays the one you were at (not each new page's start)
const held = () => (B.hold = B.hold || anchor());
const letGo = () => { B.hold = null; };
function posAtPoint(line, x, y) {
  let r = null;
  if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
  else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); } }
  if (!r || !line.contains(r.startContainer)) return 0;
  return offsetIn(line, r.startContainer, r.startOffset);
}
let moveTimer = 0;
function afterMove() {
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => { savePlace(); updateMarkButton(); }, 250);
  status();
}
function status() {
  const at = anchor();
  if (!at) return;
  const e = entryOf(at.entry);
  if (S.mode === "scroll") B.sec = at.entry;
  const b = B.before.get(at.entry);
  let chars = b ? b.start : 0;
  if (b) for (let i = 0; i < at.line - 1 && i < b.lens.length; i++) chars += b.lens[i];
  chars += at.pos || 0;
  let pct = Math.min(1, chars / B.total);
  if (S.mode === "paged" && B.entries.length && at.entry === B.entries[B.entries.length - 1].id && B.page === B.pages - 1) pct = 1;
  B.pct = pct;
  $("progress-fill").style.width = (pct * 100).toFixed(1) + "%";
  $("st-pct").textContent = Math.round(pct * 100) + "%" + (S.mode === "paged" ? "  ·  page " + (B.page + 1) + " of " + B.pages : "");
  $("st-chapter").textContent = e ? e.title : "";
  $("bk-chapter").textContent = e ? e.title : "";
}
function savePlace() {
  if (!B.rec || B.rec.kind === "pdf") return;
  const at = anchor();
  if (!at) return;
  B.rec.place = at;
  B.rec.pct = B.pct || 0;
  dbPut("books", B.rec).catch(() => {});
}

// ------------------------------------------------------------------ touch: tap the edges, swipe, pinch to zoom
let lastSwipe = 0;
function rigTouch() {
  const v = $("view");
  let sx = 0, sy = 0, st = 0, pinch = null, moved = false, drag = null;
  v.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), size: S.size, at: held() };
      return;
    }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); moved = false; drag = null;
    if (S.mode === "scroll") letGo();
  }, { passive: true });
  v.addEventListener("touchmove", (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const size = Math.round(Math.max(12, Math.min(44, pinch.size * d / pinch.d)));
      if (size !== S.size) { S.size = size; applyLook(); }
      return;
    }
    moved = true;
    // the page follows the finger, left or right
    if (S.mode !== "paged" || e.touches.length !== 1 || hasSel()) return;
    const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
    if (!drag) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
      drag = { base: -B.page * view().clientWidth };
      clearTimeout(showPage.t);
      $("book").classList.remove("turning");
      hidePop();
    }
    e.preventDefault();
    const atEnd = (dx < 0 && B.page >= B.pages - 1 && B.sec === B.entries[B.entries.length - 1].id) || (dx > 0 && B.page === 0 && B.sec === B.entries[0].id);
    const lastOrFirst = (dx < 0 && B.page >= B.pages - 1) || (dx > 0 && B.page === 0);
    // past the chapter's last page: a little give (the next chapter comes in when you let go); at the book's ends: less
    const shown = atEnd ? dx / 4 : lastOrFirst ? dx / 2 : dx;
    $("book").style.transform = `translateX(${drag.base + shown}px)`;
    drag.dx = dx;
  }, { passive: false });
  v.addEventListener("touchend", (e) => {
    if (pinch) {
      if (e.touches.length === 0) {
        const at = pinch.at;
        pinch = null;
        saveSettings();
        layout();
        if (at) goTo(at.entry, at.line, at.pos);
        toast("Text " + S.size + " pt", 900);
      }
      return;
    }
    if (!moved || S.mode !== "paged") return;
    if (drag) {
      const dx = drag.dx || 0, w = view().clientWidth, fast = Math.abs(dx) / Math.max(1, Date.now() - st) > 0.35;
      drag = null;
      lastSwipe = Date.now();
      if (Math.abs(dx) > w * 0.18 || (fast && Math.abs(dx) > 30)) { if (dx < 0) next(); else prev(); }
      else showPage(B.page, true);   // not far enough: it springs back
      return;
    }
  }, { passive: true });
  // a tap in the middle: the bars hidden or shown; on a footnote mark: the note; on a highlight: what to do with it
  v.addEventListener("click", (e) => {
    if (hasSel() || Date.now() - lastSel < 500 || Date.now() - lastSwipe < 350) return;
    if (!$("selpop").hidden) { hidePop(); return; }  // a tap off the menu just closes it  // a tap that only lets go of chosen words doesn't turn the page
    const fn = e.target.closest && e.target.closest("sup.fn");
    if (fn) { showFootnote(fn); return; }
    if (e.target.closest && e.target.closest("a")) return;
    const m = markAt(e.clientX, e.clientY);
    if (m) { markPop(m); return; }
    const w = v.clientWidth, x = e.clientX - v.getBoundingClientRect().left;
    // the page turns only for a tap in the margin beside the text, never on the words themselves
    if (S.mode === "paged" && x < edgeZone()) { prev(); return; }
    if (S.mode === "paged" && x > w - edgeZone()) { next(); return; }
    if (x > w * 0.3 && x < w * 0.7) $("reader").classList.toggle("bars-off");
  });
  view().addEventListener("wheel", letGo, { passive: true });
  // (1.3.3) the mouse wheel (or a touchpad): in pages, one page a notch, down or right for the next; scrolling scrolls
  let wheelSum = 0, wheelAt = 0, wheelLast = 0;
  v.addEventListener("wheel", (e) => {
    if (S.mode !== "paged" || !B.book || e.ctrlKey) return;
    e.preventDefault();
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    const now = Date.now();
    if (now - wheelLast > 250) wheelSum = 0;   // a new turn of the wheel
    wheelLast = now;
    wheelSum += e.deltaMode === 1 ? d * 30 : d;
    if (Math.abs(wheelSum) < 40 || now - wheelAt < 320) return;
    wheelAt = now;
    const dir = wheelSum;
    wheelSum = 0;
    if (dir > 0) next(); else prev();
  }, { passive: false });
  view().addEventListener("scroll", () => { if (S.mode === "scroll") afterMove(); }, { passive: true });
  window.addEventListener("resize", () => {
    if (!B.book) return;
    const at = held();
    layout();
    if (at) goTo(at.entry, at.line, at.pos, false);
  });
  document.addEventListener("keydown", (e) => {
    if ($("reader").hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    if (B.rec && B.rec.kind === "pdf") return;
    if (B.slides) { if (!e.ctrlKey && !e.metaKey && !e.altKey) B.slides.key(e); return; }
    if (B.comic) {
      if (e.key === "Escape") { if (!$("sheet").hidden) closeSheet(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); comicBookmark(); return; }
      // 1.5.0: Ctrl+= / Ctrl+− zoom the page (not the whole window); Ctrl+0 back to fitted
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") { e.preventDefault(); B.comic.zoomTo(B.comic.z * 1.25); return; }
        if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") { e.preventDefault(); B.comic.zoomTo(B.comic.z / 1.25); return; }
        if (e.key === "0" || e.code === "Numpad0") { e.preventDefault(); B.comic.zoomTo(1); return; }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) B.comic.key(e);
      return;
    }
    if (S.mode === "scroll" && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); view().scrollBy({ top: e.key === "ArrowDown" ? 60 : -60 }); }
    else if (S.mode === "paged" && e.key === "ArrowDown") { e.preventDefault(); next(); }
    else if (S.mode === "paged" && e.key === "ArrowUp") { e.preventDefault(); prev(); }
    else if (["ArrowRight", "PageDown", " "].includes(e.key) && !e.ctrlKey) { e.preventDefault(); next(); }
    else if (["ArrowLeft", "PageUp"].includes(e.key) && !e.ctrlKey) { e.preventDefault(); prev(); }
    else if (e.key === "Escape") { if (!$("sheet").hidden) closeSheet(); else if (!$("panel").hidden) togglePanel(false); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); togglePanel(true, "find"); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); toggleBookmark(); }
    else if ((e.ctrlKey || e.metaKey) && (e.key === "+" || e.key === "=")) { e.preventDefault(); zoom(1); }
    else if ((e.ctrlKey || e.metaKey) && e.key === "-") { e.preventDefault(); zoom(-1); }
  });
}
// the tap-to-turn strip: the outer part of the margin, kept well clear of the text
function edgeZone() {
  const w = view().clientWidth;
  const pad = padFor(spread() ? w / 2 : w);
  return Math.max(12, pad - Math.min(40, Math.max(8, pad * 0.35)));
}
function zoom(step) {
  const at = held();
  S.size = Math.max(12, Math.min(44, S.size + step));
  applyLook();
  saveSettings();
  layout();
  if (at) goTo(at.entry, at.line, at.pos);
}

// ------------------------------------------------------------------ marks: highlights, comments, bookmarks
const marks = () => (B.rec ? (B.rec.marks = B.rec.marks || []) : []);
async function saveMarks() { if (B.rec) { B.rec.marksSaved = new Date().toISOString(); await dbPut("books", B.rec); } }
function hasSel() { const s = window.getSelection(); return s && s.rangeCount && !s.isCollapsed && $("book").contains(s.anchorNode); }
// the words chosen, as marks' places: one for each paragraph they cross; whole words
function chosen() {
  const sel = window.getSelection();
  if (!hasSel()) return null;
  const r = sel.getRangeAt(0);
  const a = lineOf(r.startContainer), b = lineOf(r.endContainer);
  if (!a || !b) return null;
  const out = [];
  let ln = a;
  const isW = (c) => /[\p{L}\p{N}'’-]/u.test(c || "");
  while (ln) {
    const sec = ln.parentElement.dataset.id;
    const line = Number(ln.dataset.l);
    if (line > 0) {
      const t = lineText(ln);
      let s0 = ln === a ? offsetIn(ln, r.startContainer, r.startOffset) : 0;
      let e0 = ln === b ? offsetIn(ln, r.endContainer, r.endOffset) : t.length;
      while (s0 > 0 && isW(t[s0 - 1]) && isW(t[s0])) s0--;
      while (e0 < t.length && isW(t[e0 - 1]) && isW(t[e0])) e0++;
      while (s0 < e0 && /\s/.test(t[s0])) s0++;
      while (e0 > s0 && /\s/.test(t[e0 - 1])) e0--;
      if (e0 > s0) out.push({ entry: sec, line, start: s0, end: e0, words: t.slice(s0, e0) });
    }
    if (ln === b) break;
    ln = ln.nextElementSibling || (ln.parentElement.nextElementSibling && ln.parentElement.nextElementSibling.firstElementChild);
    if (out.length > 400) break;
  }
  return out.length ? out : null;
}
const selectedText = () => { const s = window.getSelection(); return s ? s.toString() : ""; };
function rangeOf(m) {
  const ln = lineEls(m.entry)[m.line];
  if (!ln) return null;
  const t = lineText(ln);
  let s0 = m.start, e0 = m.end;
  if (t.slice(s0, e0) !== m.words) { const k = t.indexOf(m.words); if (k < 0) return null; s0 = k; e0 = k + m.words.length; }
  const r = document.createRange();
  try { r.setStart(...pointAt(ln, s0)); r.setEnd(...pointAt(ln, Math.max(s0 + 1, e0))); } catch (e) { return null; }
  return r;
}
function paintMarks() {
  if (!window.CSS || !CSS.highlights || typeof Highlight === "undefined" || !B.book) return;
  const by = new Map(COLOURS.map(([c]) => [c, []]));
  by.set("note", []);
  for (const m of marks()) {
    if (m.kind !== "hl" || !m.entry) continue;
    const r = rangeOf(m);
    if (!r) continue;
    if (m.colour && by.has(m.colour)) by.get(m.colour).push(r);
    else if (m.colour) by.get("yellow").push(r);
    if (m.text) by.get("note").push(r);
  }
  for (const [c, ranges] of by) CSS.highlights.set("rr-" + c, new Highlight(...ranges));
}
function markAt(x, y) {
  let r = null;
  if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
  if (!r) return null;
  const ln = lineOf(r.startContainer);
  if (!ln) return null;
  const entry = ln.parentElement.dataset.id, line = Number(ln.dataset.l);
  const pos = offsetIn(ln, r.startContainer, r.startOffset);
  return marks().find((m) => m.kind === "hl" && m.entry === entry && m.line === line && pos >= m.start && pos <= m.end) || null;
}
async function highlight(colour, parts = chosen()) {
  if (!parts) { toast("Choose the words first."); return; }
  if (colour) { S.hl = colour; saveSettings(); }
  colour = colour || S.hl;
  const group = parts.length > 1 ? mkId() : undefined;
  const e = entryOf(parts[0].entry);
  for (const p of parts) {
    const same = marks().find((m) => m.kind === "hl" && m.entry === p.entry && m.line === p.line && m.start === p.start && m.end === p.end);
    if (same) same.colour = colour;
    else marks().push({ id: mkId(), kind: "hl", entry: p.entry, title: (entryOf(p.entry) || e).title, line: p.line, start: p.start, end: p.end,
      words: p.words, colour, text: "", date: new Date().toISOString(), ...(group ? { group } : {}) });
  }
  window.getSelection().removeAllRanges();
  hidePop();
  paintMarks();
  await saveMarks();
  refreshPanel();
}
function commentSheet(m, parts) {
  sheet((box) => {
    sheetHead(box, m && m.text ? "Comment" : "New Comment");
    box.append(el("div", "quote", "“" + (m ? m.words : parts.map((p) => p.words).join(" … ")).slice(0, 300) + "”"));
    const ta = el("textarea");
    ta.value = m ? m.text || "" : "";
    ta.placeholder = "Your comment";
    box.append(ta);
    const row = el("div", "row");
    if (m && m.text) {
      const del = el("button", "", "Delete Comment");
      del.onclick = async () => { m.text = ""; if (!m.colour) B.rec.marks = marks().filter((x) => x !== m); closeSheet(); paintMarks(); await saveMarks(); refreshPanel(); };
      row.append(del);
    }
    const save = el("button", "primary", "Save");
    save.onclick = async () => {
      const text = ta.value.trim();
      if (!text) { closeSheet(); return; }
      if (m) m.text = text;
      else {
        const p = parts[0];
        const ex = marks().find((x) => x.kind === "hl" && x.entry === p.entry && x.line === p.line && x.start === p.start && x.end === p.end);
        if (ex) ex.text = text;
        else marks().push({ id: mkId(), kind: "hl", entry: p.entry, title: entryOf(p.entry).title, line: p.line, start: p.start, end: parts[0].end,
          words: p.words, colour: null, text, author: S.author || "", date: new Date().toISOString() });
      }
      window.getSelection().removeAllRanges();
      hidePop();
      closeSheet();
      paintMarks();
      await saveMarks();
      refreshPanel();
      toast("Comment saved.", 900);
    };
    row.append(save);
    box.append(row);
    setTimeout(() => ta.focus(), 50);
  });
}
function bookmarksHere() {
  const at = anchor();
  if (!at) return [];
  if (S.mode === "paged") {
    const vr = view().getBoundingClientRect();
    const lines = lineEls(B.sec);
    const shown = new Set();
    lines.forEach((ln, i) => { for (const rc of ln.getClientRects()) if (rc.right > vr.left && rc.left < vr.right) { shown.add(i); break; } });
    return marks().filter((m) => m.kind === "bm" && m.entry === B.sec && shown.has(m.line));
  }
  return marks().filter((m) => m.kind === "bm" && m.entry === at.entry && Math.abs(m.line - at.line) <= 2);
}
function updateMarkButton() { const b = $("b-mark"); if (b) b.classList.toggle("on", bookmarksHere().length > 0); }
async function toggleBookmark() {
  if (!B.book) return;
  const here = bookmarksHere();
  if (here.length) {
    B.rec.marks = marks().filter((m) => !here.includes(m));
    toast("Bookmark taken off.", 1000);
  } else {
    const at = anchor();
    const ln = lineEls(at.entry)[at.line];
    const t = ln ? lineText(ln) : "";
    const start = Math.min(at.pos || 0, Math.max(0, t.length - 1));
    const words = t.slice(start).replace(NOTE_TOKEN, "").split(/\s+/).filter(Boolean).slice(0, 8).join(" ") || entryOf(at.entry).title;
    marks().push({ id: mkId(), kind: "bm", entry: at.entry, title: entryOf(at.entry).title, line: at.line, start,
      end: start + Math.max(1, (words.split(/\s+/)[0] || "x").length), words, name: entryOf(at.entry).title + " — " + words.slice(0, 40),
      date: new Date().toISOString() });
    toast("Bookmarked.", 1000);
  }
  updateMarkButton();
  await saveMarks();
  refreshPanel();
}

// ------------------------------------------------------------------ the menu beside the chosen words (as ReadEra)
// colours on top: one tap highlights (and that colour is remembered); Comment first below, then Copy, Share, Print,
// Read Aloud, and More (Save). A highlight tapped brings the same menu: its colour, its comment, Copy, Share, Remove.
let POP = null;
const ICON = { comment: "✎", copy: "⧉", share: "↗", print: "⎙", read: "🔊", more: "⋯", save: "⤓", remove: "🗑", clear: "✕" };
function showSelbar() {
  const parts = chosen();
  if (!parts) { if (POP && POP.mode === "sel") hidePop(); return; }
  const r = window.getSelection().getRangeAt(0);
  buildPop({ mode: "sel", parts, text: selectedText().trim() }, [...r.getClientRects()]);
}
function markPop(m) {
  const r = rangeOf(m);
  buildPop({ mode: "mark", m }, r ? [...r.getClientRects()] : []);
}
function hidePop() { POP = null; const p = $("selpop"); if (p) { p.hidden = true; $("sel-more").hidden = true; } }
function buildPop(st, rects) {
  POP = st;
  const pop = $("selpop");
  const dots = $("sel-colours"), acts = $("sel-acts"), more = $("sel-more");
  dots.textContent = ""; acts.textContent = ""; more.textContent = ""; more.hidden = true;
  const group = st.mode === "mark" ? (st.m.group ? marks().filter((x) => x.group === st.m.group) : [st.m]) : null;
  const now = st.mode === "mark" ? st.m.colour : S.hl;
  for (const [c, label] of COLOURS) {
    const b = el("button", now === c ? "chosen" : "");
    b.style.background = `var(--hl-${c})`;
    b.title = (st.mode === "mark" ? "Change to " : "Highlight: ") + label;
    b.setAttribute("aria-label", b.title);
    b.onclick = async () => {
      if (st.mode === "sel") return highlight(c, st.parts);
      for (const x of group) x.colour = c;
      S.hl = c; saveSettings();
      hidePop(); paintMarks(); await saveMarks(); refreshPanel();
    };
    dots.append(b);
  }
  dots.append(el("span", "hintx", st.mode === "mark" ? "tap a colour\nto change it" : "tap a colour\nto highlight"));
  dots.lastChild.style.whiteSpace = "pre";
  const act = (box, key, label, fn, first) => {
    const b = el("button", first ? "first" : "");
    b.append(el("i", "", ICON[key]), el("span", "", label));
    b.onclick = fn;
    box.append(b);
  };
  const words = st.mode === "sel" ? st.text : st.m.words;
  const source = () => sourceOf(st.mode === "sel" ? st.parts[0].entry : st.m.entry);
  const copy = async () => { try { await navigator.clipboard.writeText(words); toast("Copied."); } catch (e) { document.execCommand("copy"); toast("Copied."); } hidePop(); };
  if (st.mode === "sel") {
    act(acts, "comment", "Comment", () => { hidePop(); commentSheet(null, st.parts); }, true);
    act(acts, "copy", "Copy", copy);
    act(acts, "share", "Share", () => { hidePop(); sharePassage(words, source()); });
    act(acts, "print", "Print", () => { hidePop(); printPassage(words, source()); });
    act(acts, "read", "Read", () => { window.getSelection().removeAllRanges(); hidePop(); speakFrom(st.parts[0].entry, st.parts[0].line); });
    act(acts, "more", "More", () => { more.hidden = !more.hidden; place(pop, rects); });
    act(more, "save", "Save", () => { hidePop(); savePassage(words, source()); });
    act(more, "clear", "Close", () => { window.getSelection().removeAllRanges(); hidePop(); });
  } else {
    const m = st.m;
    act(acts, "comment", m.text ? "Comment" : "Comment", () => { hidePop(); commentSheet(m); }, true);
    act(acts, "copy", "Copy", copy);
    act(acts, "share", "Share", () => { hidePop(); giveText("“" + m.words + "”" + (m.text ? "\n\n" + m.text : "") + "\n\n— " + source(), B.rec.title || "Ross Reader"); });
    act(acts, "read", "Read", () => { hidePop(); speakFrom(m.entry, m.line); });
    act(acts, "remove", "Remove", async () => {
      for (const x of group) x.colour = null;
      B.rec.marks = marks().filter((x) => x.kind !== "hl" || x.colour || x.text);
      hidePop(); paintMarks(); await saveMarks(); refreshPanel();
      toast(m.text ? "Highlight removed; the comment stays." : "Highlight removed.", 1400);
    });
  }
  for (const b of pop.querySelectorAll("button")) { b.onmousedown = (e) => e.preventDefault(); }
  pop.hidden = false;
  place(pop, rects);
}
// below the words (the phone's own Copy menu sits above them); above them when there's no room below; never over them
// (1.3.5) how far from the words (Aa ▸ Highlight menu), or the place you dragged it to (kept, as a share of the screen)
const GAP = () => S.popGap || 56;
function place(pop, rects) {
  rects = rects.filter((r) => r.width > 0 && r.height > 0);
  const vr = view().getBoundingClientRect();
  const W = pop.offsetWidth, H = pop.offsetHeight;
  if (S.popAt) {
    pop.style.left = Math.max(4, Math.min(window.innerWidth - W - 4, S.popAt.x * window.innerWidth)) + "px";
    pop.style.top = Math.max(4, Math.min(window.innerHeight - H - 4, S.popAt.y * window.innerHeight)) + "px";
    pop.classList.remove("below", "above");
    pop.classList.add("placed");
    return;
  }
  pop.classList.remove("placed");
  const GAPpx = GAP();
  let top, cx, below = true;
  if (!rects.length) { top = vr.bottom - H - 12; cx = vr.left + vr.width / 2; }
  else {
    const t = Math.min(...rects.map((r) => r.top)), b = Math.max(...rects.map((r) => r.bottom));
    const last = rects[rects.length - 1], first = rects[0];
    if (b + GAPpx + H <= vr.bottom - 4) { top = b + GAPpx; cx = (last.left + last.right) / 2; }
    else if (t - GAPpx - H >= vr.top + 4) { top = t - GAPpx - H; cx = (first.left + first.right) / 2; below = false; }
    else { top = Math.max(vr.top + 4, vr.bottom - H - 8); cx = (last.left + last.right) / 2; }
  }
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, cx - W / 2));
  pop.style.left = left + "px";
  pop.style.top = top + "px";
  pop.style.setProperty("--arrow", Math.max(18, Math.min(W - 18, cx - left)) + "px");
  pop.classList.toggle("below", below);
  pop.classList.toggle("above", !below);
}
// the menu's grip: drag the menu wherever you like; it opens there from then on (Aa ▸ Highlight menu puts it back beside the words)
let popDrag = null, dragEnded = 0;
function rigGrip() {
  const g = $("sel-grip"), pop = $("selpop");
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  g.addEventListener("mousedown", stop);
  g.addEventListener("touchstart", (e) => { e.preventDefault(); }, { passive: false });
  g.addEventListener("pointerdown", (e) => {
    stop(e);
    try { g.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
    const r = pop.getBoundingClientRect();
    popDrag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    pop.classList.add("dragging");
  });
  g.addEventListener("pointermove", (e) => {
    if (!popDrag) return;
    popDrag.moved = true;
    const W = pop.offsetWidth, H = pop.offsetHeight;
    pop.style.left = Math.max(4, Math.min(window.innerWidth - W - 4, e.clientX - popDrag.dx)) + "px";
    pop.style.top = Math.max(4, Math.min(window.innerHeight - H - 4, e.clientY - popDrag.dy)) + "px";
    pop.classList.remove("below", "above");
    pop.classList.add("placed");
  });
  const end = () => {
    if (!popDrag) return;
    const moved = popDrag.moved;
    popDrag = null;
    dragEnded = Date.now();
    pop.classList.remove("dragging");
    if (!moved) return;
    S.popAt = { x: pop.offsetLeft / window.innerWidth, y: pop.offsetTop / window.innerHeight };
    saveSettings();
    lastSel = Date.now();
    toast("The menu will open here. Aa ▸ Highlight menu puts it back beside the words.", 2600);
  };
  g.addEventListener("pointerup", end);
  g.addEventListener("pointercancel", end);
}
let lastSel = 0;
function rigSelection() {
  rigGrip();
  let t = 0;
  document.addEventListener("selectionchange", () => {
    if ($("reader").hidden || !B.book) return;
    clearTimeout(t);
    if (hasSel()) lastSel = Date.now();
    // while the handles are being dragged the menu waits; it comes when they stop
    if (popDrag) return;
    if (hasSel() && POP && POP.mode === "sel") $("selpop").hidden = true;
    t = setTimeout(() => { if (popDrag) return; hasSel() ? showSelbar() : (POP && POP.mode === "sel" && Date.now() - dragEnded > 800 ? hidePop() : null); }, 350);
  });
  view().addEventListener("scroll", () => { if (POP && POP.mode === "mark") hidePop(); else if (POP) showSelbar(); }, { passive: true });
}
function sourceOf(entry) {
  const e = entryOf(entry);
  return (B.rec.title || "") + (B.rec.author ? ", by " + B.rec.author : "") + (e ? " — " + e.title : "");
}
async function sharePassage(text, source) {
  if (!text) return;
  const v = await ask("Share or Email", "Send the words chosen as text in the message, or as a file attached.", [["As a File", "file"], ["As Text", "text", true]]);
  if (v === "text") giveText("“" + text + "”\n\n— " + source, B.rec.title || "Ross Reader");
  else if (v === "file") giveFile(new Blob(["“" + text + "”\n\n— " + source + "\n"], { type: "text/plain" }), safeName((B.rec.title || "book") + " - passage") + ".txt");
}
function printPassage(text, source) {
  if (!text) return;
  const pa = $("printarea");
  pa.textContent = "";
  pa.append(el("div", "src", source));
  for (const para of text.split(/\n+/)) pa.append(el("p", "", para));
  window.print();
}
function savePassage(text, source) {
  if (!text) return;
  giveFile(new Blob(["“" + text + "”\n\n— " + source + "\n"], { type: "text/plain" }), safeName((B.rec.title || "book") + " - passage") + ".txt", false);
}

// ------------------------------------------------------------------ footnotes: the note, without losing your page
function showFootnote(sup) {
  const e = entryOf(sup.dataset.e);
  const words = e && e.notes && e.notes.get(sup.dataset.k);
  sheet((box) => {
    sheetHead(box, "Note " + sup.textContent);
    box.append(el("div", "fntext", words || "(This note's text isn't in the book.)"));
  });
}

// ------------------------------------------------------------------ the panel: contents, bookmarks, highlights, find
let tab = "toc";
function togglePanel(show, which) {
  const p = $("panel");
  const on = show == null ? p.hidden : show;
  p.hidden = !on;
  $("panel-grip").hidden = !on || window.innerWidth <= 760;
  if (which) tab = which;
  if (on) refreshPanel();
  if (on && tab === "find") setTimeout(() => $("find-q").focus(), 50);
  if (B.book) setTimeout(() => { const at = held(); layout(); if (at) goTo(at.entry, at.line, at.pos, false); }, 30);
}
function refreshPanel() {
  if ($("panel").hidden) return;
  for (const b of $("panel").querySelectorAll(".tabs button[data-tab]")) b.classList.toggle("on", b.dataset.tab === tab);
  for (const t of ["toc", "bm", "hl", "find"]) $("tab-" + t).hidden = t !== tab;
  if (tab === "toc") fillToc();
  if (tab === "bm") fillBookmarks();
  if (tab === "hl") fillHighlights();
}
const narrow = () => window.innerWidth <= 760;
function goAndClose(entry, line, pos) { letGo(); if (narrow()) togglePanel(false); goTo(entry, line, pos); }
function fillToc() {
  const box = $("tab-toc");
  box.textContent = "";
  const cur = anchor();
  for (const e of B.entries) {
    const it = el("div", "item toc" + Math.min(4, e.depth + 1) + (cur && cur.entry === e.id ? " cur" : ""), e.title);
    const b = B.before.get(e.id);
    if (b) it.append(el("div", "sub", Math.round(b.start / B.total * 100) + "%"));
    it.onclick = () => goAndClose(e.id, 0, 0);
    box.append(it);
  }
}
function inOrder(list) {
  const idx = new Map(B.entries.map((e, i) => [e.id, i]));
  return list.slice().sort((a, b) => (idx.get(a.entry) ?? 1e9) - (idx.get(b.entry) ?? 1e9) || a.line - b.line || a.start - b.start);
}
function fillBookmarks() {
  const box = $("tab-bm");
  box.textContent = "";
  const bms = inOrder(marks().filter((m) => m.kind === "bm" && m.entry));
  const head = el("div", "heads");
  const add = el("button", "", "Bookmark This Page");
  add.onclick = () => toggleBookmark();
  head.append(add);
  box.append(head);
  if (!bms.length) { box.append(el("div", "empty", "No bookmarks yet. The 🔖︎ at the top (Ctrl+B) bookmarks the page you're on.")); return; }
  for (const m of bms) {
    const it = el("div", "item");
    it.append(el("div", "", m.name || m.words));
    it.append(el("div", "sub", (m.title || "") + " · " + pctOf(m) + "%"));
    const ops = el("div", "ops");
    const ren = el("button", "", "Rename");
    ren.onclick = (ev) => { ev.stopPropagation(); renameBookmark(m); };
    const del = el("button", "", "Delete");
    del.onclick = async (ev) => { ev.stopPropagation(); B.rec.marks = marks().filter((x) => x !== m); await saveMarks(); refreshPanel(); updateMarkButton(); };
    ops.append(ren, del);
    it.append(ops);
    it.onclick = () => goAndClose(m.entry, m.line, m.start);
    box.append(it);
  }
}
function renameBookmark(m) {
  sheet((box) => {
    sheetHead(box, "Rename Bookmark");
    const inp = el("input");
    inp.value = m.name || m.words;
    inp.style.width = "100%";
    box.append(inp);
    const row = el("div", "row");
    const ok = el("button", "primary", "Rename");
    ok.onclick = async () => { m.name = inp.value.trim() || m.name; closeSheet(); await saveMarks(); refreshPanel(); };
    row.append(ok);
    box.append(row);
    setTimeout(() => inp.focus(), 50);
  });
}
function pctOf(m) {
  const b = B.before.get(m.entry);
  if (!b) return 0;
  let c = b.start;
  for (let i = 0; i < m.line - 1 && i < b.lens.length; i++) c += b.lens[i];
  return Math.round((c + (m.start || 0)) / B.total * 100);
}
function fillHighlights() {
  const box = $("tab-hl");
  box.textContent = "";
  const head = el("div", "heads");
  for (const [label, fn] of [["Export…", exportNotes], ["Share / Email", shareNotes], ["Print", printNotes]]) {
    const b = el("button", "", label);
    b.onclick = fn;
    head.append(b);
  }
  box.append(head);
  const hls = inOrder(marks().filter((m) => m.kind === "hl" && m.entry));
  if (!hls.length) { box.append(el("div", "empty", "No highlights or comments yet. Choose words in the text: the colours and Comment appear at the foot.")); return; }
  let last = null;
  for (const m of hls) {
    if (m.title !== last) { box.append(el("div", "find-n", m.title || "")); last = m.title; }
    const it = el("div", "item");
    const q = el("div", "q");
    if (m.colour) { const d = el("span", "dot"); d.style.background = `var(--hl-${m.colour})`; q.append(d); }
    q.append("“" + m.words.slice(0, 240) + (m.words.length > 240 ? "…" : "") + "”");
    it.append(q);
    if (m.text) it.append(el("div", "c", (m.author && m.author !== S.author ? m.author + ": " : "") + m.text));
    const ops = el("div", "ops");
    const ed = el("button", "", m.text ? "Edit Comment" : "Comment");
    ed.onclick = (ev) => { ev.stopPropagation(); commentSheet(m); };
    const del = el("button", "", "Delete");
    del.onclick = async (ev) => { ev.stopPropagation(); B.rec.marks = marks().filter((x) => x !== m); paintMarks(); await saveMarks(); refreshPanel(); };
    ops.append(ed, del);
    it.append(ops);
    it.onclick = () => goAndClose(m.entry, m.line, m.start);
    box.append(it);
  }
}
function find(q) {
  const out = $("find-out");
  out.textContent = "";
  q = q.trim();
  if (CSS.highlights) CSS.highlights.delete("rr-find");
  if (q.length < 2) return;
  const lq = q.toLocaleLowerCase();
  const hits = [];
  for (const e of B.entries) {
    lineEls(e.id).forEach((ln, i) => {
      const t = lineText(ln);
      const lt = t.toLocaleLowerCase();
      for (let k = lt.indexOf(lq); k >= 0 && hits.length < 500; k = lt.indexOf(lq, k + lq.length)) hits.push({ e, line: i, pos: k, t });
    });
  }
  out.append(el("div", "find-n", hits.length >= 500 ? "500 or more found" : hits.length + " found"));
  let last = null;
  for (const h of hits) {
    if (h.e !== last) { out.append(el("div", "find-n", h.e.title)); last = h.e; }
    const it = el("div", "item find-hit");
    const a = Math.max(0, h.pos - 50), b = Math.min(h.t.length, h.pos + q.length + 70);
    it.append((a ? "…" : "") + h.t.slice(a, h.pos).replace(/[^]*/g, ""));
    it.append(el("b", "", h.t.slice(h.pos, h.pos + q.length)));
    it.append(h.t.slice(h.pos + q.length, b).replace(/[^]*/g, "") + (b < h.t.length ? "…" : ""));
    it.onclick = () => {
      goAndClose(h.e.id, h.line, h.pos);
      const ln = lineEls(h.e.id)[h.line];
      const r = document.createRange();
      try { r.setStart(...pointAt(ln, h.pos)); r.setEnd(...pointAt(ln, h.pos + q.length)); if (CSS.highlights) CSS.highlights.set("rr-find", new Highlight(r)); } catch (e) { /* found */ }
    };
    out.append(it);
  }
}

// ------------------------------------------------------------------ export: Word, Markdown, text; share; print
function notesMarkdown() {
  const rec = B.rec;
  let s = "# " + (rec.title || rec.name) + "\n\n" + (rec.author ? "*" + rec.author + "*\n\n" : "") + "## Highlights and Comments\n\n";
  let last = null;
  for (const m of inOrder(marks().filter((x) => x.kind === "hl" && x.entry))) {
    if (m.title !== last) { s += "### " + (m.title || "") + "\n\n"; last = m.title; }
    s += "> " + m.words.replace(/[^]*/g, "").replace(/\n/g, " ") + "\n\n";
    if (m.text) s += m.text + "\n\n";
  }
  const bms = inOrder(marks().filter((x) => x.kind === "bm" && x.entry));
  if (bms.length) { s += "## Bookmarks\n\n"; for (const m of bms) s += "- " + (m.name || m.words) + "\n"; }
  return s;
}
const notesText = () => notesMarkdown().replace(/^#+ /gm, "").replace(/^> /gm, "“").replace(/(“[^\n]*)$/gm, "$1”").replace(/\*/g, "");
async function exportNotes() {
  const v = await ask("Export Highlights and Comments", "As a Word document, Markdown or plain text, chapter by chapter, with your bookmarks.", [["Text", "txt"], ["Markdown", "md"], ["Word", "docx", true]]);
  if (!v) return;
  const base = safeName((B.rec.title || "book") + " - highlights");
  if (v === "md") return giveFile(new Blob([notesMarkdown()], { type: "text/markdown" }), base + ".md");
  if (v === "txt") return giveFile(new Blob([notesText()], { type: "text/plain" }), base + ".txt");
  try {
    const blob = await wordio.writeDocx(md.parse(notesMarkdown()), async () => null, B.rec.title || "", "Cambria", {});
    giveFile(blob, base + ".docx");
  } catch (e) { toast("The Word document couldn't be made: " + ((e && e.message) || e), 4000); }
}
async function shareNotes() {
  const v = await ask("Share or Email", "Your highlights and comments, as text in the message or as a Word document attached.", [["As a Word File", "file"], ["As Text", "text", true]]);
  if (v === "text") giveText(notesText(), (B.rec.title || "") + " — highlights and comments");
  else if (v === "file") {
    const blob = await wordio.writeDocx(md.parse(notesMarkdown()), async () => null, B.rec.title || "", "Cambria", {});
    giveFile(blob, safeName((B.rec.title || "book") + " - highlights") + ".docx");
  }
}
function printNotes() {
  const pa = $("printarea");
  pa.textContent = "";
  pa.append(el("h1", "", B.rec.title || ""));
  pa.append(el("div", "src", (B.rec.author || "") + " — highlights and comments"));
  let last = null;
  for (const m of inOrder(marks().filter((x) => x.kind === "hl" && x.entry))) {
    if (m.title !== last) { pa.append(el("h2", "", m.title || "")); last = m.title; }
    pa.append(el("p", "", "“" + m.words.replace(/[^]*/g, "") + "”"));
    if (m.text) pa.append(el("div", "c", m.text));
  }
  window.print();
}
// the book's marks as Ross Writer and RW-Draft keep them (<book>.epub.notes), and back
async function saveNotesFile() {
  const data = { format: "ross-book-notes", version: 1, book: { file: B.rec.name, title: B.rec.title, author: B.rec.author || "" },
    saved: new Date().toISOString(), marks: marks(), last: B.rec.place || null };
  giveFile(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), B.rec.name + ".notes");
}
async function loadNotesFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.marks)) throw new Error("not a book's notes file");
    const have = new Set(marks().map((m) => m.id));
    let n = 0;
    for (const m of data.marks) {
      if (have.has(m.id)) continue;
      if (!m.entry && m.words) placeLoose(m);
      marks().push(m);
      n++;
    }
    await saveMarks();
    paintMarks();
    refreshPanel();
    toast(n ? n + " mark" + (n === 1 ? "" : "s") + " brought in." : "Nothing new in it.");
  } catch (e) { toast("That file couldn't be read: " + ((e && e.message) || e), 3000); }
}
// a mark from Ross Writer (its words, its chapter's file or title, which time they come): its place here
function placeLoose(m) {
  const named = B.entries.filter((e) => (m.file && e.file === m.file) || (m.title && e.title === m.title));
  let left = m.nth || 0;
  for (const e of [...named, ...B.entries]) {
    const ls = lineEls(e.id);
    for (let i = 1; i < ls.length; i++) {
      const t = lineText(ls[i]);
      for (let k = t.indexOf(m.words); k >= 0; k = t.indexOf(m.words, k + 1)) {
        if (named.includes(e) && left-- > 0) continue;
        m.entry = e.id; m.line = i; m.start = k; m.end = k + m.words.length; m.title = m.title || e.title;
        return true;
      }
    }
  }
  return false;
}

// ------------------------------------------------------------------ read aloud
let speaking = null;
function speakFrom(entry, line) {
  if (!("speechSynthesis" in window)) { toast("This device can't read aloud."); return; }
  stopSpeaking();
  const voice = speechSynthesis.getVoices().find((v) => /en[-_]GB/i.test(v.lang)) || speechSynthesis.getVoices().find((v) => /^en/i.test(v.lang));
  speaking = { entry, line, voice, paused: false };
  $("speakbar").hidden = false;
  $("speak-pause").textContent = "Pause";
  const say = () => {
    if (!speaking) return;
    const ls = lineEls(speaking.entry);
    if (speaking.line >= ls.length || speaking.line < 1) {
      const i = B.entries.findIndex((e) => e.id === speaking.entry);
      if (speaking.line < 1 && ls.length > 1) speaking.line = 1;
      else if (i < B.entries.length - 1) { speaking.entry = B.entries[i + 1].id; speaking.line = 1; }
      else { stopSpeaking(); return; }
      return say();
    }
    const ln = ls[speaking.line];
    const text = lineText(ln).replace(/[^]*/g, "").replace(OBJ, "").trim();
    for (const x of $("book").querySelectorAll(".spk")) x.classList.remove("spk");
    if (!text) { speaking.line++; return say(); }
    ln.classList.add("spk");
    goTo(speaking.entry, speaking.line, 0, false);
    const u = new SpeechSynthesisUtterance(text);
    if (speaking.voice) u.voice = speaking.voice;
    u.lang = (speaking.voice && speaking.voice.lang) || "en-GB";
    u.onend = () => { if (speaking) { speaking.line++; say(); } };
    speechSynthesis.speak(u);
  };
  say();
}
function stopSpeaking() {
  speaking = null;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  $("speakbar").hidden = true;
  for (const x of document.querySelectorAll("#book .spk")) x.classList.remove("spk");
}

// ------------------------------------------------------------------ the screen kept awake while reading
let lock = null;
async function wakeOn() {
  if (!S.awake || !("wakeLock" in navigator) || lock) return;
  try { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); } catch (e) { lock = null; }
}
function wakeOff() { if (lock) { lock.release().catch(() => {}); lock = null; } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !$("reader").hidden) wakeOn(); else savePlace(); });

// ------------------------------------------------------------------ Aa: text and page
function lookSheet() {
  sheet((box) => {
    sheetHead(box, "Text and Page");
    const seg = (label, opts, value, set) => {
      const row = el("div", "row");
      row.append(el("label", "", label));
      const s = el("div", "seg");
      for (const [v, l] of opts) {
        const b = el("button", v === value ? "on" : "", l);
        b.onclick = () => { set(v); lookSheet(); };
        s.append(b);
      }
      row.append(s);
      box.append(row);
    };
    const keep = (fn) => (v) => { const at = held(); fn(v); applyLook(); saveSettings(); layout(); if (at) goTo(at.entry, at.line, at.pos); paintMarks(); };
    seg("Theme", [["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"]], S.theme, keep((v) => { S.theme = v; }));
    const sz = el("div", "row");
    sz.append(el("label", "", "Text size"));
    const minus = el("button", "", "A−"), plus = el("button", "", "A+");
    minus.onclick = () => { zoom(-1); lookSheet(); };
    plus.onclick = () => { zoom(1); lookSheet(); };
    sz.append(minus, el("span", "", S.size + " pt"), plus, el("span", "sub", "(or pinch the text)"));
    box.append(sz);
    const fr = el("div", "row");
    fr.append(el("label", "", "Typeface"));
    const sel = el("select");
    for (const [v, l] of FONTS) { const o = el("option", "", l); o.value = v; o.selected = v === S.font; sel.append(o); }
    sel.onchange = () => keep((v) => { S.font = v; })(sel.value);
    fr.append(sel);
    box.append(fr);
    seg("Alignment", [["justify", "Justified"], ["left", "Left"]], S.align, keep((v) => { S.align = v; }));
    seg("Line spacing", [[1.35, "Close"], [1.55, "Normal"], [1.8, "Wide"]], S.lh, keep((v) => { S.lh = v; }));
    // (1.3.5) margins set by hand: a slider for the sides and one for top and bottom; the text follows as you move them
    const slider = (label, min, max, step, value, unit, set) => {
      const row = el("div", "row");
      row.append(el("label", "", label));
      const inp = el("input");
      inp.type = "range"; inp.min = min; inp.max = max; inp.step = step; inp.value = value;
      inp.className = "slider";
      const out = el("span", "val", value + unit);
      let t = 0;
      inp.oninput = () => { out.textContent = inp.value + unit; clearTimeout(t); t = setTimeout(() => set(Number(inp.value)), 60); };
      row.append(inp, out);
      box.append(row);
    };
    slider("Side margins", 0, 20, 0.5, S.margin, "%", keep((v) => { S.margin = v; }));
    slider("Top and bottom", 0, 90, 2, S.vmargin ?? 22, " px", keep((v) => { S.vmargin = v; }));
    seg("Margin presets", [[3, "Narrow"], [6, "Normal"], [11, "Wide"]], [3, 6, 11].includes(S.margin) ? S.margin : null, keep((v) => { S.margin = v; S.vmargin = 22; }));
    seg("Page width", [["narrow", "Narrow"], ["medium", "Medium"], ["wide", "Wide"], ["full", "Full"]], S.width, keep((v) => { S.width = v; }));
    seg("Two pages", [[true, "Side by side"], [false, "One page"]], S.spread, keep((v) => { S.spread = v; }));
    box.append(el("div", "hint", "Page width sets the longest line, about 55, 65 or 80 letters. Two pages side by side show on a tablet held sideways."));
    seg("Reading", [["paged", "Pages"], ["scroll", "Scrolling"]], S.mode, (v) => setMode(v));
    seg("Highlight menu", [["beside", "Beside the words"], ["placed", S.popAt ? "Where I put it" : "Where I put it (drag its grip)"]], S.popAt ? "placed" : "beside",
      (v) => { if (v === "beside") S.popAt = null; else if (!S.popAt) toast("Choose some words, then drag the menu by the bar along its top to where you want it.", 3200); saveSettings(); lookSheet(); });
    if (!S.popAt) seg("Menu distance", [[28, "Close"], [56, "Further"], [90, "Far"]], S.popGap || 56, (v) => { S.popGap = v; saveSettings(); lookSheet(); });
    seg("Screen turns", [["auto", "With the tablet"], ["portrait", "Upright"], ["landscape", "Sideways"]], S.orient || "auto", (v) => { S.orient = v; saveSettings(); holdOrientation(true); });
    seg("Page arrows", [["auto", "With a mouse"], ["on", "Always"], ["off", "Never"]], S.arrows, (v) => { const at = held(); S.arrows = v; saveSettings(); applyLook(); layout(); if (at) goTo(at.entry, at.line, at.pos, false); lookSheet(); });
    const hl = el("div", "row");
    hl.append(el("label", "", "Highlight"));
    const sw = el("div", "swatches");
    for (const [c, label] of COLOURS) {
      const b = el("button", "sw" + (S.hl === c ? " chosen" : ""));
      b.style.background = `var(--hl-${c})`;
      b.title = label;
      b.onclick = () => { S.hl = c; saveSettings(); lookSheet(); };
      sw.append(b);
    }
    hl.append(sw);
    box.append(hl);
  });
}

// ------------------------------------------------------------------ ⋮: more
function moreSheet() {
  sheet((box) => {
    sheetHead(box, "More  ·  Ross Reader " + VERSION);
    const m = el("div", "menu");
    const item = (label, fn, hint) => { const b = el("button", "", label); b.onclick = () => { closeSheet(); fn(); }; m.append(b); if (hint) m.append(el("div", "hint", hint)); };
    const pdf = B.rec && (B.rec.kind === "pdf" || B.rec.kind === "comic");
    if (B.comic) {
      item("Go to Page…", goToPageSheet);
      item("Pages and Bookmarks…", pagesSheet);
    }
    if (!pdf) {
      item("Read Aloud from Here", () => { const at = anchor(); if (at) speakFrom(at.entry, Math.max(1, at.line)); });
      item("Export Highlights and Comments…", exportNotes, "Word, Markdown or text, chapter by chapter");
      item("Share or Email Highlights and Comments…", shareNotes);
      item("Print Highlights and Comments", printNotes);
      if (!B.rec || (B.rec.kind || "epub") === "epub") {
        item("Save Notes for Ross Writer (" + (B.rec ? B.rec.name : "book") + ".notes)", saveNotesFile,
          "Put it beside the book on your computer: Ross Writer and RW-Draft open the book with these marks");
        item("Bring In a Notes File…", () => $("notesfile").click(), "Marks made in Ross Writer or RW-Draft (the book's .notes file)");
      }
    }
    if (B.rec) item(B.rec.read ? "Mark as Not Read" : "Mark as Read (Finished)", async () => {
      const on = !B.rec.read;
      await markRead([B.rec.id], on);
      if (on) B.rec.read = Date.now(); else delete B.rec.read;
    }, B.rec.read ? "Read " + readDate(B.rec.read) + ": it's with the books read, on the shelf" : "It goes with the books read, apart on the shelf");
    item((S.awake ? "✓ " : "") + "Keep the Screen On While Reading", () => { S.awake = !S.awake; saveSettings(); if (S.awake) wakeOn(); else wakeOff(); });
    item("Your Name for Comments…", nameSheet);
    item("About Ross Reader", aboutSheet);
    box.append(m);
  });
}
function nameSheet() {
  sheet((box) => {
    sheetHead(box, "Your Name for Comments");
    const inp = el("input");
    inp.value = S.author || "";
    inp.placeholder = "Your name";
    inp.style.width = "100%";
    box.append(inp);
    const row = el("div", "row");
    const ok = el("button", "primary", "Save");
    ok.onclick = () => { S.author = inp.value.trim(); saveSettings(); closeSheet(); };
    row.append(ok);
    box.append(row);
  });
}
// (1.3.5) the screen held upright or sideways while reading (Aa ▸ Screen turns), or turning with the tablet
async function holdOrientation(asked) {
  const so = screen.orientation;
  try {
    if (!S.orient || S.orient === "auto") { if (so && so.unlock) so.unlock(); return; }
    if (!so || !so.lock) throw new Error("no lock");
    try { await so.lock(S.orient); }
    catch (e) {
      // a browser tab may hold it only full screen: so full screen, then held (installed to the home screen, it needs neither)
      if (!asked || document.fullscreenElement || !document.documentElement.requestFullscreen) throw e;
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      await so.lock(S.orient);
      toast("Full screen, held " + (S.orient === "portrait" ? "upright" : "sideways") + ". Installed to the home screen, Ross Reader holds it without going full screen.", 3600);
    }
  } catch (e) {
    if (asked) toast("This browser won't hold the screen that way. Install Ross Reader to the home screen (browser menu ▸ Add to Home screen) and open it from there, or use the tablet's own rotation lock.", 5000);
  }
}
function aboutSheet() {
  sheet((box) => {
    sheetHead(box, "Ross Reader " + VERSION);
    box.append(el("p", "", "A reader for e-books (EPUB), PDFs, Word files and Markdown. Your books, your place in each, and your highlights, comments and bookmarks are kept on this device and work offline."));
    box.append(el("p", "", "Tap the outer margin at the left or right, or swipe, to turn the page (taps on the words never turn it); tap the middle to hide the bars. Pinch the text, or Aa, to change its size: it rewraps to the screen. Choose words: a menu opens beside them. Tap a colour to highlight (your colour is remembered), or Comment, Copy, Share, Print, Read Aloud, and Save under More. Tap a highlight for the same menu."));
    box.append(el("p", "", "Mouse wheel: turns the pages, or scrolls when scrolling. Arrows ‹ › at the sides with a mouse (Aa ▸ Page arrows). Keys: ← → ↑ ↓ turn pages · Ctrl+F find · Ctrl+B bookmark · Ctrl+ + / − text size · Esc close."));
  });
}

// ------------------------------------------------------------------ PDFs: RW-Draft's PDF reader
// 1.5.0: the whole screen (again to leave it)
function fullScreen() {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else { const el = d.documentElement; const go = el.requestFullscreen || el.webkitRequestFullscreen; if (go) go.call(el).catch?.(() => toast("This browser won't go full screen here.")); else toast("This browser won't go full screen here."); }
}
async function openPdf(rec, file) {
  $("pages").hidden = true;
  for (const b of ["b-panel", "b-search", "b-mark", "b-look", "pg-prev", "pg-next"]) $(b).hidden = true;
  $("foot").hidden = true;
  const box = $("pdfbox");
  box.hidden = false;
  const R = await import("./research.js");
  const f = file instanceof File ? file : new File([file], rec.name, { type: "application/pdf" });
  B.pdf = await R.showPdf(box, f, {
    hlColour: S.hl, onHlColour: (c) => { S.hl = c; saveSettings(); },
    fit: rec.fit, onFit: (f) => { rec.fit = f; dbPut("books", rec).catch(() => {}); },
    fullScreen,
    toast, ask: (title, body, buttons) => ask(title, body, buttons),
    author: async () => S.author || "",
    saveBack: async (bytes) => { const nf = new File([bytes], rec.name, { type: "application/pdf" }); await dbPut("files", nf, rec.id); return rec.name + " (in Ross Reader)"; },
    save: async (blob, name) => giveFile(blob, name, false) ? name : null,
    share: (fl) => giveFile(fl, fl.name),
    wordDoc: async (lines, base) => { const blob = await wordio.writeDocx(lines, async () => null, base); return giveFile(blob, safeName(base) + ".docx"); },
  });
}

// ------------------------------------------------------------------ 1.10.0: PowerPoint slide shows
// The slides one under another, each as wide as the window lets it be (its words can be selected and copied), with
// the speaker's notes under each if wanted; Present (P, or F5) shows them a slide at a time, full screen, with the
// drawing tools, as a PDF is presented.
async function openSlides(rec, file) {
  $("view").hidden = true;
  $("pdfbox").hidden = true;
  $("comicbox").hidden = true;
  const box = $("slidebox");
  box.hidden = false;
  $("reader").classList.add("slides-on");
  for (const b of ["b-panel", "b-search", "b-mark", "b-look", "pg-prev", "pg-next"]) $(b).hidden = true;
  $("foot").hidden = false;
  box.textContent = "";
  box.append(el("div", "cwait", "Opening…"));
  let deck;
  try {
    const { readPptx } = await import("./pptx.js");
    deck = await readPptx(await (file instanceof File ? file : new File([file], rec.name)).arrayBuffer(), rec.name);
  } catch (e) { toast("That slide show couldn't be read: " + ((e && e.message) || e), 4000); showLibrary(); return; }
  if (B.rec !== rec) { deck.close(); return; }
  if (!deck.count) { deck.close(); toast("There are no slides in it.", 3000); showLibrary(); return; }
  B.slides = slidesView(box, deck, rec);
}
function slidesView(box, deck, rec) {
  box.textContent = "";
  const bar = el("div", "sbar");
  const where = el("span", "swhere", "");
  const present = el("button", "sbtn sprimary", "▶ Present");
  present.title = "Show the slides a slide at a time, filling the screen, with tools to draw on them (P, F5)";
  const notesB = el("button", "sbtn", "Notes");
  notesB.title = "Show the speaker's notes under each slide";
  bar.append(where, el("span", "sgap"), notesB, present);
  const list = el("div", "slist");
  box.append(bar, list);
  const N = deck.count, items = [];
  let showNotes = !!S.slideNotes, current = 0;
  const sized = () => {
    // as large as the window lets a whole slide be (its width, and its height under the bar)
    const s = Math.max(0.1, Math.min((list.clientWidth - 32) / deck.width, (list.clientHeight - 54) / deck.height, 1280 / deck.width));
    for (const it of items) {
      it.frame.style.width = (deck.width * s) + "px"; it.frame.style.height = (deck.height * s) + "px";
      if (it.inner) it.inner.style.transform = `scale(${s})`;
    }
  };
  for (let i = 0; i < N; i++) {
    const card = el("div", "sslide" + (deck.hidden(i) ? " shidden" : ""));
    const frame = el("div", "sframe");
    const label = el("div", "snum", `${i + 1}` + (deck.hidden(i) ? "  ·  hidden (left out of Present)" : ""));
    const notes = el("div", "snotes");
    notes.hidden = !showNotes;
    card.append(label, frame, notes);
    list.append(card);
    items.push({ card, frame, notes, inner: null, filled: false });
  }
  // each slide made when it comes near the screen
  const fill = async (k) => {
    const it = items[k];
    if (it.filled) return;
    it.filled = true;
    const sl = await deck.slide(k);
    sl.style.transformOrigin = "0 0";
    it.inner = sl;
    it.frame.append(sl);
    sized();
    const t = await deck.notes(k);
    it.notes.textContent = t || "(no notes)";
    it.notes.classList.toggle("none", !t);
  };
  const io = new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) fill(items.findIndex((x) => x.card === e.target)); }, { root: list, rootMargin: "800px 0px" });
  for (const it of items) io.observe(it.card);
  const ro = new ResizeObserver(() => sized());
  ro.observe(list);
  sized();
  // where we are: the slide most in view
  const onScroll = () => {
    const r = list.getBoundingClientRect(), mid = r.top + r.height * 0.4;
    let best = 0;
    for (let k = 0; k < N; k++) { const b = items[k].card.getBoundingClientRect(); if (b.top <= mid) best = k; else break; }
    if (best !== current || !where.textContent) {
      current = best;
      where.textContent = `Slide ${best + 1} of ${N}`;
      rec.place = { slide: best };
      rec.pct = N > 1 ? best / (N - 1) : 1;
      $("progress-fill").style.width = (rec.pct * 100).toFixed(1) + "%";
      $("st-chapter").textContent = `Slide ${best + 1}`;
      $("st-pct").textContent = `of ${N}  ·  ${Math.round(rec.pct * 100)}%`;
      clearTimeout(onScroll.t);
      onScroll.t = setTimeout(() => dbPut("books", rec).catch(() => {}), 400);
    }
  };
  list.addEventListener("scroll", onScroll, { passive: true });
  const goTo = (k, smooth = false) => { k = Math.max(0, Math.min(N - 1, k)); items[k].card.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" }); };
  notesB.onclick = () => {
    showNotes = !showNotes; S.slideNotes = showNotes; saveSettings();
    notesB.classList.toggle("on", showNotes);
    for (const it of items) it.notes.hidden = !showNotes;
  };
  notesB.classList.toggle("on", showNotes);
  let presenting = null;
  const startPresent = async () => {
    if (presenting) return;
    const doc = deck.pdfLike();
    if (!doc.numPages) { toast("Every slide is hidden, so there's nothing to present.", 3000); return; }
    // from the slide in view (or the next one shown, if that one is hidden)
    let k = doc.order.findIndex((i) => i >= current);
    if (k < 0) k = doc.order.length - 1;
    const { present: show } = await import("./present.js");
    presenting = await show(doc, k + 1, {});
    presenting.finished.then((last) => { presenting = null; goTo(doc.order[(last || 1) - 1]); });
  };
  present.onclick = startPresent;
  const key = (e) => {
    if (presenting) return;
    const k = e.key;
    if (k === "p" || k === "P" || k === "F5") { e.preventDefault(); startPresent(); }
    else if (k === "ArrowDown" || k === "ArrowRight" || k === "PageDown" || k === " ") { e.preventDefault(); goTo(current + 1, true); }
    else if (k === "ArrowUp" || k === "ArrowLeft" || k === "PageUp") { e.preventDefault(); goTo(current - 1, true); }
    else if (k === "Home") { e.preventDefault(); goTo(0); }
    else if (k === "End") { e.preventDefault(); goTo(N - 1); }
    else if (k === "Escape" && !$("sheet").hidden) closeSheet();
  };
  // back where it was left
  const start = rec.place && rec.place.slide != null ? rec.place.slide : 0;
  requestAnimationFrame(() => { goTo(start); onScroll(); });
  return {
    key, present: startPresent, goTo, get current() { return current; },
    destroy() { io.disconnect(); ro.disconnect(); if (presenting) presenting.done(); deck.close(); },
  };
}

// ------------------------------------------------------------------ 1.4.0: comics and graphic novels
async function openComic(rec, file) {
  $("view").hidden = true;
  $("pdfbox").hidden = true;
  const box = $("comicbox");
  box.hidden = false;
  $("reader").classList.add("comic-on");
  for (const b of ["b-search"]) $(b).hidden = true;
  for (const b of ["b-panel", "b-mark", "b-look"]) $(b).hidden = false;
  $("foot").hidden = false;
  box.textContent = "";
  box.append(el("div", "cwait", "Opening…"));
  let c;
  try { c = await readComic(file instanceof File ? file : new File([file], rec.name)); }
  catch (e) { toast("That comic couldn't be read: " + ((e && e.message) || e), 4000); showLibrary(); return; }
  if (!c || !c.pages.length) { toast("No pages (pictures) were found in it.", 3500); showLibrary(); return; }
  if (B.rec !== rec) return;                       // another book was opened meanwhile
  B.cpages = c.pages;
  B.comic = new ComicView(box, c.pages, {
    page: rec.place && rec.place.page != null ? rec.place.page : 0,
    rtl: rec.rtl == null ? !!c.rtl : !!rec.rtl, fit: S.cfit, spread: S.cspread, toast,
    onMiddle: () => $("reader").classList.toggle("bars-off"),
    onPage: (i, n, shown) => {
      const last = shown[shown.length - 1];
      rec.place = { page: i };
      rec.pct = n > 1 ? last / (n - 1) : 1;
      rec.pages = n;
      $("progress-fill").style.width = (rec.pct * 100).toFixed(1) + "%";
      $("st-chapter").textContent = shown.length > 1 ? "Pages " + (i + 1) + "–" + (last + 1) : "Page " + (i + 1);
      $("st-pct").textContent = "of " + n + "  ·  " + Math.round(rec.pct * 100) + "%";
      $("bk-chapter").textContent = (rec.author ? rec.author + "  ·  " : "") + "page " + (i + 1) + " of " + n;
      $("b-mark").classList.toggle("on", comicMarks().some((m) => shown.includes(m.page)));
      clearTimeout(openComic.t);
      openComic.t = setTimeout(() => dbPut("books", rec).catch(() => {}), 300);
    },
  });
}
const comicMarks = () => marks().filter((m) => m.kind === "bm" && m.page != null);
async function comicBookmark() {
  if (!B.comic) return;
  const shown = B.comic.group(B.comic.i);
  const here = comicMarks().filter((m) => shown.includes(m.page));
  if (here.length) {
    B.rec.marks = marks().filter((m) => !here.includes(m));
    toast("Bookmark taken off.", 1000);
  } else {
    marks().push({ id: mkId(), kind: "bm", page: B.comic.i, name: "Page " + (B.comic.i + 1), words: "", date: new Date().toISOString() });
    toast("Page " + (B.comic.i + 1) + " bookmarked.", 1000);
  }
  $("b-mark").classList.toggle("on", !here.length);
  await saveMarks();
}
// the pages as small pictures, bookmarks first: tap one to go there
function pagesSheet() {
  if (!B.comic) return;
  sheet((box) => {
    sheetHead(box, "Pages");
    const bms = comicMarks().sort((a, b) => a.page - b.page);
    if (bms.length) {
      box.append(el("div", "hint", "Bookmarks"));
      const row = el("div", "cmarks");
      for (const m of bms) {
        const b = el("button", "", m.name || "Page " + (m.page + 1));
        b.onclick = () => { closeSheet(); B.comic.go(m.page); };
        b.oncontextmenu = (e) => { e.preventDefault(); renameBookmark(m); };
        row.append(b);
      }
      box.append(row);
    }
    const grid = el("div", "cgrid");
    const seen = new IntersectionObserver((list) => {
      for (const x of list) {
        if (!x.isIntersecting) continue;
        seen.unobserve(x.target);
        const k = Number(x.target.dataset.k);
        B.cpages[k].get().then((bl) => thumb(bl, 160)).then((u) => { x.target.querySelector("img").src = u; }).catch(() => {});
      }
    }, { root: box });
    for (let k = 0; k < B.cpages.length; k++) {
      const c = el("button", "cthumb" + (B.comic.group(B.comic.i).includes(k) ? " cur" : "") + (comicMarks().some((m) => m.page === k) ? " marked" : ""));
      c.dataset.k = k;
      c.append(el("img"), el("span", "", String(k + 1)));
      c.onclick = () => { closeSheet(); B.comic.go(k); };
      grid.append(c);
      seen.observe(c);
    }
    box.append(grid);
    setTimeout(() => { const cur = grid.querySelector(".cur"); if (cur) cur.scrollIntoView({ block: "center" }); }, 60);
  });
}
function goToPageSheet() {
  sheet((box) => {
    sheetHead(box, "Go to Page");
    const inp = el("input");
    inp.type = "number"; inp.min = 1; inp.max = B.cpages.length; inp.value = B.comic.i + 1;
    box.append(inp, el("span", "hint", "  of " + B.cpages.length));
    const row = el("div", "row");
    const ok = el("button", "primary", "Go");
    ok.onclick = () => { const k = Math.round(Number(inp.value)) - 1; closeSheet(); if (k >= 0) B.comic.go(k); };
    inp.onkeydown = (e) => { if (e.key === "Enter") ok.click(); };
    row.append(ok);
    box.append(row);
    setTimeout(() => { inp.focus(); inp.select(); }, 50);
  });
}
// Aa for a comic: fit, two pages, reading direction (this book), theme
function comicLook() {
  sheet((box) => {
    sheetHead(box, "Comic");
    const seg = (label, opts, value, set) => {
      const row = el("div", "row");
      row.append(el("label", "", label));
      const s = el("div", "seg");
      for (const [v, l] of opts) { const b = el("button", v === value ? "on" : "", l); b.onclick = () => { set(v); comicLook(); }; s.append(b); }
      row.append(s);
      box.append(row);
    };
    seg("Fit", [["page", "Whole page"], ["width", "Width"]], S.cfit, (v) => { S.cfit = v; saveSettings(); B.comic.set({ fit: v }); });
    seg("Two pages", [[true, "Side by side"], [false, "One page"]], S.cspread, (v) => { S.cspread = v; saveSettings(); B.comic.set({ spread: v }); });
    seg("Reading", [[false, "Left to right"], [true, "Right to left (manga)"]], !!B.comic.o.rtl, async (v) => { B.rec.rtl = v; await dbPut("books", B.rec); B.comic.set({ rtl: v }); });
    seg("Theme", [["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"]], S.theme, (v) => { S.theme = v; applyLook(); saveSettings(); });
    const fs = el("div", "row"); fs.append(el("label", "", "Screen"));
    const fsb = el("button", "", document.fullscreenElement ? "Leave Full Screen" : "Full Screen"); fsb.onclick = () => { fullScreen(); closeSheet(); };
    const fss = el("div", "seg"); fss.append(fsb); fs.append(fss); box.append(fs);
    box.append(el("div", "hint", "Tap the left or right of the page, swipe, or use the arrow keys or wheel to turn. Pinch, double-tap, Ctrl+wheel or Ctrl+= / Ctrl+− to zoom (Ctrl+0 back); a finger moves a zoomed page. Tap the middle to hide the bars. Two pages show on a screen held sideways, the cover alone."));
  });
}

// ------------------------------------------------------------------ start
async function start() {
  await loadSettings();
  applyLook();
  rigTouch();
  rigSelection();
  $("lib-open").onclick = () => $("file").click();
  // 1.8.0: Ctrl+O opens books, from the shelf or from a book
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      $("file").click();
    }
  }, true);
  $("file").onchange = (e) => { const fs = [...e.target.files]; e.target.value = ""; addFiles(fs); };
  // 1.7.0: books dropped on the bookshelf go on it
  const lib = $("library");
  lib.addEventListener("dragover", (e) => { if ([...(e.dataTransfer.types || [])].includes("Files")) { e.preventDefault(); lib.classList.add("dropping"); } });
  lib.addEventListener("dragleave", (e) => { if (!lib.contains(e.relatedTarget)) lib.classList.remove("dropping"); });
  lib.addEventListener("drop", (e) => { e.preventDefault(); lib.classList.remove("dropping"); addFiles(e.dataTransfer.files); });
  $("notesfile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) loadNotesFile(f); };
  $("lib-more").onclick = () => { sheet((box) => { sheetHead(box, "Ross Reader " + VERSION); const m = el("div", "menu");
    for (const [v, l] of [["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"]]) { const b = el("button", "", (S.theme === v ? "✓ " : "") + l); b.onclick = () => { S.theme = v; applyLook(); saveSettings(); closeSheet(); }; m.append(b); }
    const n = el("button", "", "Your Name for Comments…"); n.onclick = nameSheet; m.append(n);
    const a = el("button", "", "About Ross Reader"); a.onclick = aboutSheet; m.append(a);
    box.append(m); }); };
  $("back").onclick = () => { savePlace(); history.back(); };
  window.addEventListener("popstate", () => { if (!$("reader").hidden) { savePlace(); showLibrary(); } });
  $("b-panel").onclick = () => (B.comic ? pagesSheet() : togglePanel());
  $("panel-close").onclick = () => togglePanel(false);
  for (const b of $("panel").querySelectorAll(".tabs button[data-tab]")) b.onclick = () => { tab = b.dataset.tab; refreshPanel(); if (tab === "find") $("find-q").focus(); };
  $("b-search").onclick = () => togglePanel(true, "find");
  $("find-go").onclick = () => find($("find-q").value);
  $("find-q").onkeydown = (e) => { if (e.key === "Enter") find($("find-q").value); };
  $("b-mark").onclick = () => (B.comic ? comicBookmark() : toggleBookmark());
  for (const [id, fn] of [["pg-prev", () => prev()], ["pg-next", () => next()]]) {
    $(id).onclick = (e) => { e.stopPropagation(); fn(); };
    $(id).onmousedown = (e) => e.preventDefault();
  }
  $("b-look").onclick = () => ($("sheet").hidden ? (B.comic ? comicLook() : lookSheet()) : closeSheet());
  $("b-more").onclick = () => moreSheet();
  $("speak-stop").onclick = stopSpeaking;
  $("speak-pause").onclick = () => {
    if (!speaking) return;
    if (speechSynthesis.paused) { speechSynthesis.resume(); $("speak-pause").textContent = "Pause"; }
    else { speechSynthesis.pause(); $("speak-pause").textContent = "Resume"; }
  };
  // the panel's width: drag its edge (remembered)
  const grip = $("panel-grip");
  grip.onpointerdown = (e) => {
    grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = $("panel").offsetWidth;
    grip.onpointermove = (ev) => { S.panelW = Math.max(220, Math.min(window.innerWidth * 0.6, w0 + ev.clientX - x0)); applyLook(); };
    grip.onpointerup = () => { grip.onpointermove = null; saveSettings(); if (B.book) { const at = anchor(); layout(); if (at) goTo(at.entry, at.line, at.pos, false); } };
  };
  // a book handed over by the system (Open with…): launchQueue
  if ("launchQueue" in window) {
    window.launchQueue.setConsumer(async (params) => { const fs = []; for (const h of params.files || []) { try { fs.push(await h.getFile()); } catch (e) { /* not that one */ } } addFiles(fs); });
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  setupShelfTools();
  showView();
  await showLibrary();
  // the book you were reading, as you left it
  const books = (await dbAll("books")).sort((a, b) => (b.opened || 0) - (a.opened || 0));
  const last = await dbGet("kv", "reading");
  if (last && books.some((b) => b.id === last)) openBook(last);
}
const _open = openBook;
window.addEventListener("pagehide", () => savePlace());
window.RR = { S, B, openBook: _open, addFile, goTo, next, prev, anchor, highlight, toggleBookmark, setMode, zoom, find, marks, exportNotes, notesMarkdown, loadNotesFile, placeLoose, showLibrary, lineText, chosen };
start();
