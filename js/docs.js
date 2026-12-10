// Word (.docx) and Markdown (.md, .txt) files read as books: their top headings are the chapters; footnotes kept;
// a Word file's own comments brought in as comments (with their author).
import * as wordio from "./wordio.js";
import * as md from "./md.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const textOf = (ln) => (ln.runs || []).map((r) => (r.img ? "x" : r.t || "")).join("");
const blank = (ln) => !ln.cells && !(ln.runs || []).some((r) => r.img || (r.t || "").trim());
const plain = (ln) => (ln.runs || []).map((r) => r.t || "").join("").replace(/[^]*/g, "").trim();

// lines -> chapters at the top heading level (what comes before the first: a chapter of its own)
function chapters(lines, title, notes) {
  lines = lines.filter((ln) => !blank(ln));
  const { pre, secs } = wordio.splitSections(lines);
  const roots = [];
  if (pre.length || !secs.length) roots.push({ title: secs.length ? "Beginning" : title, lines: pre, notes, children: [] });
  for (const s of secs) roots.push({ title: plain(s[0]) || "Untitled", lines: s.slice(1), notes, children: [] });
  return roots;
}

export async function readWord(buf, name) {
  const files = await wordio.unzip(buf);
  const r = await wordio.readDocx(buf, { keep: true, files });
  const base = name.replace(/\.docx$/i, "");
  let author = "";
  if (files.has("docProps/core.xml")) {
    const core = new DOMParser().parseFromString(new TextDecoder().decode(await files.get("docProps/core.xml")()), "application/xml");
    const c = core.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "creator")[0];
    author = c ? c.textContent.trim() : "";
  }
  const media = new Map();
  for (const [k, bytes] of r.media) media.set(k, new Blob([bytes]));
  return { title: r.title || base, author, roots: chapters(r.lines, r.title || base, r.notes), media,
    comments: await wordComments(files, r.docText) };
}

// the Word file's comments: each with the paragraph (its place in the body) and letters it covers
async function wordComments(files, docText) {
  if (!files.has("word/comments.xml") || !docText) return [];
  const cx = new DOMParser().parseFromString(new TextDecoder().decode(await files.get("word/comments.xml")()), "application/xml");
  const att = (el, a) => el.getAttributeNS(W, a) || el.getAttribute("w:" + a) || "";
  const info = new Map();
  for (const c of cx.getElementsByTagNameNS(W, "comment")) {
    const paras = [...c.getElementsByTagNameNS(W, "p")].map((p) => [...p.getElementsByTagNameNS(W, "t")].map((t) => t.textContent).join(""));
    info.set(att(c, "id"), { text: paras.join("\n").trim(), author: att(c, "author"), initials: att(c, "initials"), date: att(c, "date") });
  }
  const doc = new DOMParser().parseFromString(docText, "application/xml");
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  if (!body) return [];
  const open = new Map();   // id -> [{src, start}]
  const spans = new Map();  // id -> [{src, start, end}]
  [...body.children].forEach((top, src) => {
    if (top.namespaceURI !== W) return;
    const paras = top.localName === "p" ? [top] : [];
    if (!paras.length) return;
    for (const p of paras) {
      let k = 0;
      const walk = (n) => {
        for (const c of n.children) {
          if (c.namespaceURI !== W) { walk(c); continue; }
          const l = c.localName;
          if (l === "delText" || l === "del") continue;
          if (l === "t") k += c.textContent.length;
          else if (l === "tab") k += 1;
          else if (l === "footnoteReference" || l === "endnoteReference") k += wordio.noteToken(l[0], att(c, "id")).length;
          else if (l === "commentRangeStart") open.set(att(c, "id"), { start: k });
          else if (l === "commentRangeEnd") {
            const id = att(c, "id"), o = open.get(id);
            if (!o) continue;
            const list = spans.get(id) || [];
            list.push({ src, start: o.cont ? 0 : o.start, end: k });
            spans.set(id, list);
            open.delete(id);
          } else walk(c);
        }
      };
      walk(p);
      // a comment still open at the paragraph's end: the rest of this paragraph, and on into the next ones
      for (const [id, o] of open) {
        const list = spans.get(id) || [];
        list.push({ src, start: o.cont ? 0 : o.start, end: -1 });
        spans.set(id, list);
        open.set(id, { cont: true });
      }
    }
  });
  const out = [];
  for (const [id, list] of spans) { const c = info.get(id); if (c && c.text) out.push({ ...c, id, spans: list }); }
  return out;
}

// Markdown: [^label] notes made into the books' footnote marks
export function readMarkdown(text, name) {
  const notes = new Map();
  const labels = new Map();
  const defs = new Map();
  text = text.replace(/\r\n?/g, "\n").replace(/^\[\^([^\]\s]+)\]:[ \t]*(.*(?:\n(?: {2,}|\t).*)*)/gm, (_, label, body) => {
    defs.set(label, body.replace(/\n\s+/g, " ").trim());
    return "";
  });
  text = text.replace(/\[\^([^\]\s]+)\]/g, (whole, label) => {
    if (!defs.has(label)) return whole;
    if (!labels.has(label)) { labels.set(label, labels.size + 1); notes.set("f" + labels.get(label), defs.get(label)); }
    return wordio.noteToken("f", labels.get(label));
  });
  const lines = md.parse(text).map((ln) => ({ ...ln, runs: (ln.runs || []).map((r) => {
    if (!r.img) return r;
    const t = r.img && (r.img.target || r.img.src || "");
    return /^(https?:|data:)/i.test(t) ? { ...r, img: t } : { t: "", f: new Set() };
  }) }));
  const h1 = lines.find((ln) => ln.kind === "h1");
  const title = (h1 && plain(h1)) || name.replace(/\.(md|markdown|txt)$/i, "");
  return { title, author: "", roots: chapters(lines, title, notes), media: new Map(), comments: [] };
}
export { textOf };
