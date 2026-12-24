// Ross Reader 1.10.0: PowerPoint (.pptx) slide shows, read and laid out as their slides were made.
//
// A .pptx is a zip of XML parts: the presentation (slide size, the slides' order), each slide, the layout it was made
// on, the master behind that, and the theme (colours, fonts, fills and lines). A slide's shapes take what they leave
// unsaid from their layout's and master's placeholders, and their text from the master's text styles, so all of it
// is read and put together here:
//   - text: paragraphs and runs (size, bold, italic, underline, strike, colour, font, highlight, super/subscript,
//     capitals, spacing), alignment, indents, line and paragraph spacing, bullets (characters, pictures as •,
//     numbering of every kind PowerPoint has), the box's insets, top / middle / bottom, no-wrap, shrink-to-fit,
//     slide numbers and dates;
//   - shapes: the common preset shapes drawn as PowerPoint draws them (boxes, rounded boxes, ovals, triangles,
//     diamonds, arrows, chevrons, stars, polygons, callouts drawn as boxes…), freeform shapes, lines and connectors
//     with arrowheads, fills (solid, gradient, picture), outlines (colour, width, dashes), the theme's shape styles,
//     rotation and flips, groups;
//   - pictures (cropped as on the slide), tables (with their table style: header row, banding), charts (column,
//     bar, line, pie and doughnut, drawn from the figures saved in the file), SmartArt (from the drawing PowerPoint
//     keeps of it), backgrounds (solid, gradient, picture), the layout's and master's own pictures and shapes;
//   - the speaker's notes, and hidden slides (left out of Present).
// Fonts PowerPoint uses that a tablet hasn't got are stood in for by ones made to the same widths (Carlito for
// Calibri, Arimo for Arial, Tinos for Times New Roman, Caladea for Cambria), so lines break where they did.
//
// readPptx(buf, name) -> deck: { title, author, width, height, count, slide(i) -> element, notes(i), text(i),
//   hidden(i), image(i, w, h) -> canvas-ready picture, pdfLike(hiddenToo) (for Present), close() }

import { unzip } from "./wordio.js";

const EMU = 9525;                       // EMUs in a CSS pixel (96 to the inch)
const px = (v) => (Number(v) || 0) / EMU;
const XH = "http://www.w3.org/1999/xhtml";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

// --- XML helpers: children by local name, whatever the prefix
const kid = (el, name) => { if (!el) return null; for (const c of el.children) if (c.localName === name) return c; return null; };
const kids = (el, name) => { const out = []; if (!el) return out; for (const c of el.children) if (!name || c.localName === name) out.push(c); return out; };
const path = (el, ...names) => { for (const n of names) { el = kid(el, n); if (!el) return null; } return el; };
const att = (el, name, def = null) => { if (!el) return def; const v = el.getAttribute(name); return v == null ? def : v; };
const num = (el, name, def = null) => { const v = att(el, name); return v == null || v === "" ? def : Number(v); };
const rid = (el, name = "embed") => el ? (el.getAttributeNS(R_NS, name) || el.getAttribute("r:" + name)) : null;
const bool = (v) => v === "1" || v === "true";

function dirOf(p) { return p.slice(0, p.lastIndexOf("/") + 1); }
function resolve(base, target) {
  if (!target) return null;
  if (target.startsWith("/")) return target.slice(1);
  const parts = (dirOf(base) + target).split("/"), out = [];
  for (const s of parts) { if (s === "..") out.pop(); else if (s !== ".") out.push(s); }
  return out.join("/");
}

// --- colours -------------------------------------------------------------------------------------------------
const PRESET = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00",
  cyan: "00FFFF", magenta: "FF00FF", gray: "808080", grey: "808080", darkGray: "A9A9A9", lightGray: "D3D3D3",
  orange: "FFA500", purple: "800080", navy: "000080", maroon: "800000", olive: "808000", teal: "008080",
  silver: "C0C0C0", lime: "00FF00", darkBlue: "00008B", darkRed: "8B0000", darkGreen: "006400", gold: "FFD700",
  pink: "FFC0CB", brown: "A52A2A", indigo: "4B0082", violet: "EE82EE", lightBlue: "ADD8E6", lightGreen: "90EE90" };
const SYS = { windowText: "000000", window: "FFFFFF", btnFace: "F0F0F0", highlight: "0078D7", grayText: "6D6D6D" };
const hexRgb = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
function rgbHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslRgb([h, s, l]) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
// A colour element (srgbClr, schemeClr…) with its changes (lumMod, tint, alpha…) -> { rgb: [r,g,b], a }
function colourOf(el, ctx, ph) {
  if (!el) return null;
  let base = null;
  const n = el.localName;
  if (n === "srgbClr") base = att(el, "val", "000000");
  else if (n === "schemeClr") {
    let v = att(el, "val");
    if (v === "phClr") return ph ? applyMods(ph, el) : null;
    v = ctx.map[v] || v;
    base = ctx.theme.colours[v] || "000000";
  } else if (n === "sysClr") base = att(el, "lastClr") || SYS[att(el, "val")] || "000000";
  else if (n === "prstClr") base = PRESET[att(el, "val")] || "000000";
  else if (n === "scrgbClr") base = [num(el, "r", 0), num(el, "g", 0), num(el, "b", 0)].map((v) => Math.round(Math.min(255, v / 100000 * 255)).toString(16).padStart(2, "0")).join("");
  else if (n === "hslClr") { const c = hslRgb([num(el, "hue", 0) / 21600000, num(el, "sat", 0) / 100000, num(el, "lum", 0) / 100000]); base = c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join(""); }
  else return null;
  return applyMods({ rgb: hexRgb(base), a: 1 }, el);
}
const toLin = (x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const fromLin = (y) => { y = Math.max(0, Math.min(1, y)); return 255 * (y <= 0.0031308 ? y * 12.92 : 1.055 * Math.pow(y, 1 / 2.4) - 0.055); };
function applyMods(c, el) {
  let [r, g, b] = c.rgb, a = c.a;
  for (const m of el.children) {
    const v = num(m, "val", 0) / 100000;
    switch (m.localName) {
      case "lumMod": case "lumOff": case "satMod": case "satOff": case "hueMod": case "hueOff": {
        const h = rgbHsl([r, g, b]);
        if (m.localName === "lumMod") h[2] *= v; else if (m.localName === "lumOff") h[2] += v;
        else if (m.localName === "satMod") h[1] *= v; else if (m.localName === "satOff") h[1] += v;
        else if (m.localName === "hueMod") h[0] *= v; else h[0] += num(m, "val", 0) / 21600000;
        h[1] = Math.max(0, Math.min(1, h[1])); h[2] = Math.max(0, Math.min(1, h[2]));
        [r, g, b] = hslRgb(h); break;
      }
      // (tint and shade work in linear light, as PowerPoint works them: black at a 75% tint is a mid grey)
      case "tint": [r, g, b] = [r, g, b].map((x) => fromLin(1 - (1 - toLin(x)) * v)); break;
      case "shade": [r, g, b] = [r, g, b].map((x) => fromLin(toLin(x) * v)); break;
      case "alpha": a = v; break;
      case "alphaMod": a *= v; break;
      case "alphaOff": a += v; break;
      case "inv": r = 255 - r; g = 255 - g; b = 255 - b; break;
      case "gray": { const y = 0.3 * r + 0.59 * g + 0.11 * b; r = g = b = y; break; }
      case "comp": { const h = rgbHsl([r, g, b]); h[0] = (h[0] + 0.5) % 1; [r, g, b] = hslRgb(h); break; }
    }
  }
  return { rgb: [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x)))), a: Math.max(0, Math.min(1, a)) };
}
const css = (c) => !c ? "transparent" : c.a >= 1 ? `rgb(${c.rgb.join(",")})` : `rgba(${c.rgb.join(",")},${+c.a.toFixed(3)})`;
const firstColour = (el, ctx, ph) => { if (!el) return null; for (const c of el.children) { const v = colourOf(c, ctx, ph); if (v) return v; } return null; };

// --- fonts -------------------------------------------------------------------------------------------------------
const STAND_IN = { calibri: "Carlito", "calibri light": "Carlito", arial: "Arimo", helvetica: "Arimo", "helvetica neue": "Arimo",
  "arial narrow": "Arimo", "segoe ui": "Arimo", "segoe ui light": "Arimo", aptos: "Arimo", "aptos display": "Arimo",
  "aptos narrow": "Arimo", verdana: "Arimo", tahoma: "Arimo", "trebuchet ms": "Arimo", "century gothic": "Arimo",
  "gill sans mt": "Arimo", "franklin gothic book": "Arimo", "times new roman": "Tinos", times: "Tinos", georgia: "Tinos",
  garamond: "Tinos", "book antiqua": "Tinos", "palatino linotype": "Tinos", cambria: "Caladea", "cambria math": "Caladea",
  constantia: "Caladea" };
const SERIFS = /times|georgia|garamond|cambria|palatino|antiqua|serif|book|constantia|baskerville|didot|bodoni/i;
function fontStack(face) {
  if (!face) return null;
  const f = face.replace(/["\\]/g, "");
  const stand = STAND_IN[f.toLowerCase()];
  const generic = /mono|courier|consolas/i.test(f) ? "monospace" : SERIFS.test(f) && !/sans/i.test(f) ? "serif" : "sans-serif";
  return `"${f}"` + (stand ? `, "${stand}"` : "") + (generic === "serif" && !stand ? ', "Tinos"' : generic === "sans-serif" && !stand ? ', "Arimo"' : "") + ", " + generic;
}
export const FONT_FILES = { Carlito: "carlito", Arimo: "arimo", Tinos: "tinos" };

// --- numbering for auto-numbered bullets
function roman(n) {
  const R = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let s = ""; for (const [v, t] of R) while (n >= v) { s += t; n -= v; } return s;
}
const alpha = (n) => { let s = ""; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
function autoNum(type, n) {
  const m = /^(arabic|alphaLc|alphaUc|romanLc|romanUc|circleNum|ea1|hebrew|arabicDb|thai|hindi)(.*)$/.exec(type || "arabicPeriod") || [null, "arabic", "Period"];
  let core = String(n);
  if (m[1] === "alphaLc") core = alpha(n); else if (m[1] === "alphaUc") core = alpha(n).toUpperCase();
  else if (m[1] === "romanLc") core = roman(n); else if (m[1] === "romanUc") core = roman(n).toUpperCase();
  else if (m[1] === "circleNum") return n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`;
  const tail = m[2] || "";
  if (/^ParenBoth/.test(tail)) return `(${core})`;
  if (/^ParenR/.test(tail)) return `${core})`;
  if (/^Period/.test(tail)) return `${core}.`;
  if (/^Minus/.test(tail)) return `- ${core} -`;
  if (/^Colon/.test(tail)) return `${core}:`;
  return /Plain/.test(tail) ? core : `${core}.`;
}
// symbol fonts' bullets, as the characters they look like
const WINGDINGS = { "§": "■", "Ø": "➢", "ü": "✓", "q": "❑", "v": "❖", "l": "●", "n": "■", "Ü": "✓", "ð": "➔", "à": "➔",
  "è": "➔", "o": "○", "p": "◆", "u": "◆", "w": "⬥", "¨": "◻", "þ": "☑", "ý": "☒", "ò": "➔", "æ": "➔", "\uF0A7": "■",
  "\uF0D8": "➢", "\uF0FC": "✓", "\uF076": "❖", "\uF06E": "■", "\uF0B7": "•", "\uF0A8": "◻" };
const SYMBOL = { "·": "•", "\uF0B7": "•", "\uF0A7": "■", "o": "○" };

// --- preset shapes as SVG paths (w, h in px; adj: adjust values, 0..100000)
function presetPath(prst, w, h, adj) {
  const a = (i, d) => (adj[i] != null ? adj[i] : d);
  const ss = Math.min(w, h);
  const poly = (pts) => "M" + pts.map((p) => p[0].toFixed(2) + " " + p[1].toFixed(2)).join(" L") + " Z";
  const reg = (n, rot = -Math.PI / 2) => poly([...Array(n)].map((_, i) => [w / 2 + w / 2 * Math.cos(rot + i * 2 * Math.PI / n), h / 2 + h / 2 * Math.sin(rot + i * 2 * Math.PI / n)]));
  switch (prst) {
    case "rect": case "flowChartProcess": case "flowChartPredefinedProcess": case "frame": return null;
    case "roundRect": case "flowChartAlternateProcess": {
      const r = ss * Math.min(0.5, a(0, 16667) / 100000);
      return `M${r} 0 H${w - r} A${r} ${r} 0 0 1 ${w} ${r} V${h - r} A${r} ${r} 0 0 1 ${w - r} ${h} H${r} A${r} ${r} 0 0 1 0 ${h - r} V${r} A${r} ${r} 0 0 1 ${r} 0 Z`;
    }
    case "snip1Rect": { const d = ss * a(0, 16667) / 100000; return poly([[0, 0], [w - d, 0], [w, d], [w, h], [0, h]]); }
    case "round1Rect": { const r = ss * a(0, 16667) / 100000; return `M0 0 H${w - r} A${r} ${r} 0 0 1 ${w} ${r} V${h} H0 Z`; }
    case "round2SameRect": { const r = ss * a(0, 16667) / 100000; return `M${r} 0 H${w - r} A${r} ${r} 0 0 1 ${w} ${r} V${h} H0 V${r} A${r} ${r} 0 0 1 ${r} 0 Z`; }
    case "ellipse": case "flowChartConnector": case "circle":
      return `M0 ${h / 2} A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2} A${w / 2} ${h / 2} 0 1 1 0 ${h / 2} Z`;
    case "triangle": case "flowChartExtract": { const x = w * a(0, 50000) / 100000; return poly([[x, 0], [w, h], [0, h]]); }
    case "flowChartMerge": return poly([[0, 0], [w, 0], [w / 2, h]]);
    case "rtTriangle": return poly([[0, 0], [w, h], [0, h]]);
    case "diamond": case "flowChartDecision": return poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
    case "parallelogram": case "flowChartInputOutput": { const d = prst === "parallelogram" ? ss * a(0, 25000) / 100000 : w / 5; return poly([[d, 0], [w, 0], [w - d, h], [0, h]]); }
    case "trapezoid": case "flowChartManualOperation": { const d = prst === "trapezoid" ? ss * a(0, 25000) / 100000 : w / 5; return poly([[d, 0], [w - d, 0], [w, h], [0, h]]); }
    case "pentagon": return reg(5);
    case "hexagon": { const d = ss * a(0, 25000) / 100000; return poly([[d, 0], [w - d, 0], [w, h / 2], [w - d, h], [d, h], [0, h / 2]]); }
    case "heptagon": return reg(7);
    case "octagon": { const d = ss * a(0, 29289) / 100000; return poly([[d, 0], [w - d, 0], [w, d], [w, h - d], [w - d, h], [d, h], [0, h - d], [0, d]]); }
    case "decagon": return reg(10);
    case "dodecagon": return reg(12);
    case "homePlate": case "flowChartOffpageConnector": { const d = ss * a(0, 50000) / 100000; return prst === "homePlate" ? poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]]) : poly([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]); }
    case "chevron": { const d = ss * a(0, 50000) / 100000; return poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]]); }
    case "rightArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return poly([[0, (h - t) / 2], [w - hd, (h - t) / 2], [w - hd, 0], [w, h / 2], [w - hd, h], [w - hd, (h + t) / 2], [0, (h + t) / 2]]); }
    case "leftArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return poly([[w, (h - t) / 2], [hd, (h - t) / 2], [hd, 0], [0, h / 2], [hd, h], [hd, (h + t) / 2], [w, (h + t) / 2]]); }
    case "upArrow": { const t = w * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return poly([[(w - t) / 2, h], [(w - t) / 2, hd], [0, hd], [w / 2, 0], [w, hd], [(w + t) / 2, hd], [(w + t) / 2, h]]); }
    case "downArrow": { const t = w * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return poly([[(w - t) / 2, 0], [(w - t) / 2, h - hd], [0, h - hd], [w / 2, h], [w, h - hd], [(w + t) / 2, h - hd], [(w + t) / 2, 0]]); }
    case "leftRightArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return poly([[0, h / 2], [hd, 0], [hd, (h - t) / 2], [w - hd, (h - t) / 2], [w - hd, 0], [w, h / 2], [w - hd, h], [w - hd, (h + t) / 2], [hd, (h + t) / 2], [hd, h]]); }
    case "upDownArrow": { const t = w * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return poly([[w / 2, 0], [w, hd], [(w + t) / 2, hd], [(w + t) / 2, h - hd], [w, h - hd], [w / 2, h], [0, h - hd], [(w - t) / 2, h - hd], [(w - t) / 2, hd], [0, hd]]); }
    case "notchedRightArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000, n = hd * t / h; return poly([[0, (h - t) / 2], [w - hd, (h - t) / 2], [w - hd, 0], [w, h / 2], [w - hd, h], [w - hd, (h + t) / 2], [0, (h + t) / 2], [n, h / 2]]); }
    case "plus": case "mathPlus": {
      const d = ss * a(0, 25000) / 100000;
      return poly([[d, 0], [w - d, 0], [w - d, d], [w, d], [w, h - d], [w - d, h - d], [w - d, h], [d, h], [d, h - d], [0, h - d], [0, d], [d, d]]);
    }
    case "star4": case "star5": case "star6": case "star7": case "star8": case "star10": case "star12": case "star16": case "star24": case "star32": {
      const n = +prst.slice(4), inner = (adj[0] != null ? adj[0] : { 4: 12500, 5: 19098, 6: 28868, 7: 34601, 8: 37500, 10: 42533, 12: 37500, 16: 37500, 24: 37500, 32: 37500 }[n]) / 50000;
      const pts = [];
      for (let i = 0; i < 2 * n; i++) { const r = i % 2 ? inner : 1, t = -Math.PI / 2 + i * Math.PI / n; pts.push([w / 2 + w / 2 * r * Math.cos(t), h / 2 + h / 2 * r * Math.sin(t)]); }
      return poly(pts);
    }
    case "donut": { const t = ss * a(0, 25000) / 100000, rx = w / 2, ry = h / 2; return `M0 ${ry} A${rx} ${ry} 0 1 1 ${w} ${ry} A${rx} ${ry} 0 1 1 0 ${ry} Z M${t} ${ry} A${rx - t} ${ry - t} 0 1 0 ${w - t} ${ry} A${rx - t} ${ry - t} 0 1 0 ${t} ${ry} Z`; }
    case "can": case "flowChartMagneticDisk": { const e = Math.min(h / 2, ss * a(0, 25000) / 100000) / 2; return `M0 ${e} A${w / 2} ${e} 0 0 1 ${w} ${e} V${h - e} A${w / 2} ${e} 0 0 1 0 ${h - e} Z M0 ${e} A${w / 2} ${e} 0 0 0 ${w} ${e}`; }
    case "flowChartTerminator": { const r = Math.min(h / 2, w / 2); return `M${r} 0 H${w - r} A${r} ${h / 2} 0 0 1 ${w - r} ${h} H${r} A${r} ${h / 2} 0 0 1 ${r} 0 Z`; }
    case "flowChartDocument": return `M0 0 H${w} V${h * 0.83} C${w * 0.75} ${h * 0.7} ${w * 0.5} ${h} 0 ${h * 0.9} Z`;
    case "flowChartPunchedCard": return poly([[w * 0.2, 0], [w, 0], [w, h], [0, h], [0, h * 0.2]]);
    case "flowChartPreparation": return poly([[w * 0.2, 0], [w * 0.8, 0], [w, h / 2], [w * 0.8, h], [w * 0.2, h], [0, h / 2]]);
    case "flowChartManualInput": return poly([[0, h * 0.2], [w, 0], [w, h], [0, h]]);
    case "wedgeRectCallout": case "wedgeRoundRectCallout": case "borderCallout1": case "callout1": case "accentCallout1": {
      const tx = w / 2 + w * a(0, -20833) / 100000, ty = h / 2 + h * a(1, 62500) / 100000;
      if (ty > h) return `M0 0 H${w} V${h} H${w * 0.58} L${tx} ${ty} L${w * 0.42} ${h} H0 Z`;
      return null;
    }
    case "wedgeEllipseCallout": {
      const tx = w / 2 + w * a(0, -20833) / 100000, ty = h / 2 + h * a(1, 62500) / 100000;
      return `M${w * 0.35} ${h * 0.97} A${w / 2} ${h / 2} 0 1 1 ${w * 0.55} ${h * 0.99} L${tx} ${ty} Z`;
    }
    case "cloud": case "cloudCallout": {
      const c = [[0.18, 0.55, 0.18, 0.25], [0.32, 0.3, 0.17, 0.22], [0.52, 0.22, 0.2, 0.22], [0.72, 0.33, 0.17, 0.22], [0.82, 0.58, 0.17, 0.24], [0.62, 0.75, 0.2, 0.22], [0.38, 0.75, 0.2, 0.22]];
      return c.map(([x, y, rx, ry]) => `M${(x - rx) * w} ${y * h} A${rx * w} ${ry * h} 0 1 1 ${(x + rx) * w} ${y * h} A${rx * w} ${ry * h} 0 1 1 ${(x - rx) * w} ${y * h} Z`).join(" ");
    }
    case "heart": return `M${w / 2} ${h * 0.25} C${w / 2} 0 0 0 0 ${h * 0.3} C0 ${h * 0.6} ${w / 2} ${h * 0.8} ${w / 2} ${h} C${w / 2} ${h * 0.8} ${w} ${h * 0.6} ${w} ${h * 0.3} C${w} 0 ${w / 2} 0 ${w / 2} ${h * 0.25} Z`;
    case "pie": case "blockArc": case "arc": case "chord": {
      const st = (adj[0] != null ? adj[0] : 0) / 60000 * Math.PI / 180, en = (adj[1] != null ? adj[1] : 16200000) / 60000 * Math.PI / 180;
      const p = (t) => [w / 2 + w / 2 * Math.cos(t), h / 2 + h / 2 * Math.sin(t)];
      let sw = en - st; if (sw <= 0) sw += 2 * Math.PI;
      const [x1, y1] = p(st), [x2, y2] = p(st + sw);
      const arcPart = `M${x1} ${y1} A${w / 2} ${h / 2} 0 ${sw > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
      return prst === "arc" ? arcPart : prst === "pie" ? arcPart + ` L${w / 2} ${h / 2} Z` : arcPart + " Z";
    }
    case "moon": { const d = w * a(0, 50000) / 100000; return `M${w} 0 A${w} ${h / 2} 0 0 0 ${w} ${h} A${w - d} ${h / 2} 0 0 1 ${w} 0 Z`; }
    case "lightningBolt": return poly([[0.39, 0], [0.62, 0.32], [0.5, 0.36], [0.82, 0.68], [0.71, 0.72], [1, 1], [0.48, 0.79], [0.6, 0.75], [0.2, 0.47], [0.33, 0.42], [0, 0.18]].map(([x, y]) => [x * w, y * h]));
    case "line": case "straightConnector1": case "bentConnector2": case "bentConnector3": case "bentConnector4": case "curvedConnector2": case "curvedConnector3": return "LINE";
    default: return undefined;                                          // (not known: drawn as a box)
  }
}

// lines and connectors: straight, elbow (bent) and curved, from one corner of the box to the other
function connectorPath(prst, w, h, adj) {
  const a = (i, d) => (adj[i] != null ? adj[i] : d);
  switch (prst) {
    case "bentConnector2": return `M0 0 H${w} V${h}`;
    case "bentConnector3": { const x = w * a(0, 50000) / 100000; return `M0 0 H${x} V${h} H${w}`; }
    case "bentConnector4": { const x = w * a(0, 50000) / 100000, y = h * a(1, 50000) / 100000; return `M0 0 H${x} V${y} H${w} V${h}`; }
    case "curvedConnector2": return `M0 0 C${w} 0 ${w} 0 ${w} ${h}`;
    case "curvedConnector3": { const x = w * a(0, 50000) / 100000; return `M0 0 C${x} 0 ${x} 0 ${x} ${h / 2} S${x} ${h} ${w} ${h}`; }
    default: return null;
  }
}

// where a preset shape keeps its text: an inner box (PowerPoint's "text rectangle"), as insets {l, t, r, b} in px
function presetTextBox(prst, w, h, adj) {
  const a = (i, d) => (adj[i] != null ? adj[i] : d), ss = Math.min(w, h);
  const all = (l, t, r, b) => ({ l, t, r, b });
  switch (prst) {
    case "ellipse": case "flowChartConnector": case "circle": case "wedgeEllipseCallout": return all(w * 0.1464, h * 0.1464, w * 0.1464, h * 0.1464);
    case "roundRect": case "flowChartAlternateProcess": { const r = ss * Math.min(0.5, a(0, 16667) / 100000) * 0.29289; return all(r, r, r, r); }
    case "triangle": case "flowChartExtract": return all(w * a(0, 50000) / 200000, h / 2, w - (w * a(0, 50000) / 200000 + w / 2), 0);
    case "rtTriangle": return all(w / 12, h * 7 / 12, w * 5 / 12, h / 12);
    case "diamond": case "flowChartDecision": return all(w / 4, h / 4, w / 4, h / 4);
    case "parallelogram": { const d = ss * a(0, 25000) / 100000; return all(d * 0.5, h * 0.08, d * 0.5, h * 0.08); }
    case "trapezoid": { const d = ss * a(0, 25000) / 100000; return all(d * 0.67, h * 0.08, d * 0.67, 0); }
    case "hexagon": { const d = ss * a(0, 25000) / 100000; return all(d * 0.85, h * 0.08, d * 0.85, h * 0.08); }
    case "octagon": { const d = ss * a(0, 29289) / 100000 / 2; return all(d, d, d, d); }
    case "pentagon": return all(w * 0.18, h * 0.2, w * 0.18, 0);
    case "chevron": { const d = ss * a(0, 50000) / 100000; return all(d, 0, d, 0); }
    case "homePlate": { const d = ss * a(0, 50000) / 100000; return all(0, 0, d / 2, 0); }
    case "rightArrow": case "notchedRightArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return all(0, (h - t) / 2, hd / 2, (h - t) / 2); }
    case "leftArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return all(hd / 2, (h - t) / 2, 0, (h - t) / 2); }
    case "leftRightArrow": { const t = h * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return all(hd / 2, (h - t) / 2, hd / 2, (h - t) / 2); }
    case "upArrow": { const t = w * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return all((w - t) / 2, hd / 2, (w - t) / 2, 0); }
    case "downArrow": { const t = w * a(0, 50000) / 100000, hd = ss * a(1, 50000) / 100000; return all((w - t) / 2, 0, (w - t) / 2, hd / 2); }
    case "plus": case "mathPlus": { const d = ss * a(0, 25000) / 100000; return all(0, d, 0, d); }
    case "star5": return all(w * 0.2, h * 0.36, w * 0.2, h * 0.2);
    case "star4": case "star6": case "star7": case "star8": case "star10": case "star12": return all(w * 0.22, h * 0.22, w * 0.22, h * 0.22);
    case "flowChartTerminator": return all(w * 0.06, h * 0.15, w * 0.06, h * 0.15);
    case "can": case "flowChartMagneticDisk": { const e = Math.min(h / 2, ss * a(0, 25000) / 100000); return all(0, e, 0, e / 2); }
    case "cloud": case "cloudCallout": return all(w * 0.16, h * 0.2, w * 0.16, h * 0.2);
    case "heart": return all(w * 0.2, h * 0.15, w * 0.2, h * 0.3);
    case "donut": { const t = ss * a(0, 25000) / 100000; return all(t, t, t, t); }
    case "flowChartDocument": return all(0, 0, 0, h * 0.17);
    case "flowChartInputOutput": return all(w / 10, 0, w / 10, 0);
    case "flowChartPreparation": return all(w / 5, 0, w / 5, 0);
    case "flowChartManualInput": return all(0, h / 5, 0, 0);
    case "flowChartManualOperation": return all(w / 5, 0, w / 5, 0);
    case "flowChartPunchedCard": return all(0, h / 5, 0, 0);
    default: return null;
  }
}

// a freeform (custGeom) as an SVG path, scaled to the shape's box
function customPath(geom, w, h) {
  const out = [];
  for (const p of kids(path(geom, "pathLst"), "path")) {
    const pw = num(p, "w", 0) || w * EMU, ph = num(p, "h", 0) || h * EMU;
    const sx = (v) => (Number(v) || 0) * w / pw, sy = (v) => (Number(v) || 0) * h / ph;
    let cx = 0, cy = 0;
    for (const c of p.children) {
      const pts = kids(c, "pt").map((q) => [sx(att(q, "x")), sy(att(q, "y"))]);
      switch (c.localName) {
        case "moveTo": [cx, cy] = pts[0]; out.push(`M${cx} ${cy}`); break;
        case "lnTo": [cx, cy] = pts[0]; out.push(`L${cx} ${cy}`); break;
        case "cubicBezTo": out.push("C" + pts.map((q) => q.join(" ")).join(" ")); [cx, cy] = pts[2]; break;
        case "quadBezTo": out.push("Q" + pts.map((q) => q.join(" ")).join(" ")); [cx, cy] = pts[1]; break;
        case "arcTo": {
          const wr = sx(att(c, "wR")), hr = sy(att(c, "hR"));
          const st = num(c, "stAng", 0) / 60000 * Math.PI / 180, sw = num(c, "swAng", 0) / 60000 * Math.PI / 180;
          const ox = cx - wr * Math.cos(st), oy = cy - hr * Math.sin(st);
          const ex = ox + wr * Math.cos(st + sw), ey = oy + hr * Math.sin(st + sw);
          out.push(`A${wr} ${hr} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${ex} ${ey}`);
          cx = ex; cy = ey; break;
        }
        case "close": out.push("Z"); break;
      }
    }
  }
  return out.join(" ") || null;
}

// --- the deck ------------------------------------------------------------------------------------------------------
export async function readPptx(buf, name = "") {
  const files = await unzip(buf);
  const dec = new TextDecoder();
  const parse = (t) => new DOMParser().parseFromString(t, "application/xml");
  const docs = new Map(), relsCache = new Map();
  const doc = async (p) => {
    if (!p || !files.has(p)) return null;
    if (!docs.has(p)) docs.set(p, parse(dec.decode(await files.get(p)())).documentElement);
    return docs.get(p);
  };
  const rels = async (p) => {
    if (relsCache.has(p)) return relsCache.get(p);
    const rp = dirOf(p) + "_rels/" + p.slice(p.lastIndexOf("/") + 1) + ".rels";
    const out = new Map(), d = await doc(rp);
    if (d) for (const r of kids(d, "Relationship")) out.set(att(r, "Id"), { target: att(r, "TargetMode") === "External" ? att(r, "Target") : resolve(p, att(r, "Target")), type: (att(r, "Type") || "").split("/").pop(), external: att(r, "TargetMode") === "External" });
    relsCache.set(p, out);
    return out;
  };
  const relOfType = async (p, type) => { for (const r of (await rels(p)).values()) if (r.type === type) return r.target; return null; };

  // the presentation: its parts, the slide size, the order of the slides
  const root = await rels("");
  let presPath = null;
  { const d = await doc("_rels/.rels"); for (const r of kids(d, "Relationship")) if ((att(r, "Type") || "").endsWith("/officeDocument")) presPath = att(r, "Target").replace(/^\//, ""); }
  if (!presPath) presPath = "ppt/presentation.xml";
  const pres = await doc(presPath);
  if (!pres || pres.localName !== "presentation") throw new Error("not a PowerPoint slide show (.pptx)");
  const sz = kid(pres, "sldSz");
  const W = px(num(sz, "cx", 9144000)), H = px(num(sz, "cy", 6858000));
  const presRels = await rels(presPath);
  const slidePaths = kids(kid(pres, "sldIdLst"), "sldId").map((s) => presRels.get(rid(s, "id"))?.target).filter((p) => p && files.has(p));
  const defaultText = kid(pres, "defaultTextStyle");

  // the title and author
  let title = "", author = "";
  { const c = await doc("docProps/core.xml"); if (c) for (const e of c.children) { if (e.localName === "title") title = e.textContent.trim(); if (e.localName === "creator") author = e.textContent.trim(); } }

  // themes (colours, fonts, the style lists), by path
  const themes = new Map();
  const themeOf = async (p) => {
    if (themes.has(p)) return themes.get(p);
    const d = await doc(p), t = { colours: {}, major: "Calibri", minor: "Calibri", fills: [], bgFills: [], lines: [], effects: [] };
    const el = path(d, "themeElements");
    for (const c of kids(kid(el, "clrScheme"))) {
      const v = c.firstElementChild;
      if (v) t.colours[c.localName] = v.localName === "sysClr" ? (att(v, "lastClr") || SYS[att(v, "val")] || "000000") : att(v, "val", "000000");
    }
    const fs = kid(el, "fontScheme");
    t.major = att(path(fs, "majorFont", "latin"), "typeface") || t.major;
    t.minor = att(path(fs, "minorFont", "latin"), "typeface") || t.minor;
    const fm = kid(el, "fmtScheme");
    t.fills = kids(kid(fm, "fillStyleLst")); t.bgFills = kids(kid(fm, "bgFillStyleLst")); t.lines = kids(kid(fm, "lnStyleLst"));
    t.effects = kids(kid(fm, "effectStyleLst"));
    themes.set(p, t);
    return t;
  };

  // pictures and other media, by path: a URL for the page; and, when asked, a data: URL (for pictures drawn for Present)
  const media = new Map(), urls = [];
  const mediaUrl = async (p) => {
    if (!p || !files.has(p)) return null;
    if (media.has(p)) return media.get(p).url;
    const bytes = await files.get(p)();
    const ext = p.split(".").pop().toLowerCase();
    const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", svg: "image/svg+xml", webp: "image/webp", tif: "image/tiff", tiff: "image/tiff" }[ext];
    if (!type) { media.set(p, { url: null, ext }); return null; }
    const blob = new Blob([bytes], { type });
    const url = URL.createObjectURL(blob);
    urls.push(url);
    media.set(p, { url, blob, type, ext });
    return url;
  };
  const dataUrls = new Map();                                   // object URL -> data: URL
  const dataUrlOf = async (url) => {
    if (dataUrls.has(url)) return dataUrls.get(url);
    const m = [...media.values()].find((x) => x.url === url);
    if (!m) return url;
    const d = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(url); r.readAsDataURL(m.blob); });
    dataUrls.set(url, d);
    return d;
  };

  // --- each slide's chain: slide -> layout -> master -> theme
  const chains = new Map();
  const chainOf = async (sp) => {
    if (chains.has(sp)) return chains.get(sp);
    const slide = await doc(sp);
    const lp = await relOfType(sp, "slideLayout"), layout = await doc(lp);
    const mp = lp ? await relOfType(lp, "slideMaster") : null, master = await doc(mp);
    const tp = mp ? await relOfType(mp, "theme") : null;
    const theme = tp ? await themeOf(tp) : { colours: { dk1: "000000", lt1: "FFFFFF", dk2: "1F497D", lt2: "EEECE1", accent1: "4F81BD", accent2: "C0504D", accent3: "9BBB59", accent4: "8064A2", accent5: "4BACC6", accent6: "F79646", hlink: "0000FF", folHlink: "800080" }, major: "Calibri", minor: "Calibri", fills: [], bgFills: [], lines: [], effects: [] };
    // the colour map: the master's, unless the layout or slide overrides it
    const map = {};
    const cm = kid(master, "clrMap");
    if (cm) for (const a of cm.attributes) map[a.name] = a.value;
    for (const over of [path(layout, "clrMapOvr", "overrideClrMapping"), path(slide, "clrMapOvr", "overrideClrMapping")]) if (over) for (const a of over.attributes) map[a.name] = a.value;
    for (const [k, v] of [["bg1", "lt1"], ["tx1", "dk1"], ["bg2", "lt2"], ["tx2", "dk2"]]) if (!map[k]) map[k] = v;
    const c = { sp, lp, mp, slide, layout, master, theme, map, txStyles: kid(master, "txStyles") };
    chains.set(sp, c);
    return c;
  };

  // placeholders: matched by idx, else by type
  const phOf = (sp) => { const p = path(sp, "nvSpPr", "nvPr", "ph") || path(sp, "nvPicPr", "nvPr", "ph") || path(sp, "nvGraphicFramePr", "nvPr", "ph"); return p; };
  const phType = (ph) => (ph ? att(ph, "type", "body") : null);
  // (a slide's placeholder matches its layout's by number, then type; a layout's matches its master's by type alone)
  const findPh = (tree, ph, byIdx = true) => {
    if (!tree || !ph) return null;
    const idx = byIdx ? att(ph, "idx") : null, type = phType(ph);
    const all = [...tree.querySelectorAll("*")].filter((e) => e.localName === "sp" || e.localName === "pic");
    const withPh = all.map((e) => [e, phOf(e)]).filter(([, p]) => p);
    if (idx != null) { const hit = withPh.find(([, p]) => att(p, "idx") === idx); if (hit) return hit[0]; }
    const norm = (t) => (t === "ctrTitle" ? "title" : t === "subTitle" || t === "obj" ? "body" : t);
    const hit = withPh.find(([, p]) => phType(p) === type) || withPh.find(([, p]) => norm(phType(p)) === norm(type));
    return hit ? hit[0] : null;
  };

  // --- fills and lines
  const fillOf = (fillEl, ctx, ph) => {
    if (!fillEl) return null;
    switch (fillEl.localName) {
      case "noFill": return { none: true };
      case "solidFill": return { colour: firstColour(fillEl, ctx, ph) };
      case "gradFill": {
        const stops = kids(kid(fillEl, "gsLst"), "gs").map((g) => ({ pos: num(g, "pos", 0) / 100000, colour: firstColour(g, ctx, ph) })).sort((a, b) => a.pos - b.pos);
        const lin = kid(fillEl, "lin"), pathEl = kid(fillEl, "path");
        return { grad: { stops, angle: lin ? num(lin, "ang", 0) / 60000 : 90, radial: !!pathEl } };
      }
      case "blipFill": return { blip: rid(kid(fillEl, "blip")), stretch: !!kid(fillEl, "stretch"), src: kid(fillEl, "srcRect") };
      case "pattFill": { const fg = firstColour(kid(fillEl, "fgClr"), ctx, ph), bg = firstColour(kid(fillEl, "bgClr"), ctx, ph); return { colour: fg && bg ? { rgb: fg.rgb.map((v, i) => Math.round(v * 0.5 + bg.rgb[i] * 0.5)), a: 1 } : fg || bg }; }
      case "grpFill": return { group: true };
    }
    return null;
  };
  const FILLS = new Set(["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"]);
  const fillIn = (spPr) => { if (!spPr) return null; for (const c of spPr.children) if (FILLS.has(c.localName)) return c; return null; };
  const styleRef = (sp, which) => path(sp, "style", which);
  const themeFill = (ref, ctx) => {
    if (!ref) return null;
    const idx = num(ref, "idx", 0);
    if (!idx) return null;
    const ph = firstColour(ref, ctx);
    const el = idx >= 1001 ? ctx.theme.bgFills[idx - 1001] : ctx.theme.fills[idx - 1];
    return el ? fillOf(el, ctx, ph) : ph ? { colour: ph } : null;
  };
  const lineOf = (ln, ctx, ph) => {
    if (!ln) return null;
    const out = {};
    if (att(ln, "w") != null) out.width = Math.max(0.5, px(num(ln, "w")));
    for (const c of ln.children) {
      if (c.localName === "noFill") out.none = true;
      else if (c.localName === "solidFill") { out.colour = firstColour(c, ctx, ph); out.none = false; }
      else if (c.localName === "gradFill") { const s = kids(kid(c, "gsLst"), "gs")[0]; out.colour = s ? firstColour(s, ctx, ph) : null; out.none = false; }
      else if (c.localName === "prstDash") out.dash = att(c, "val");
      else if (c.localName === "headEnd") out.head = att(c, "type");
      else if (c.localName === "tailEnd") out.tail = att(c, "type");
    }
    return out;
  };
  const themeLine = (ref, ctx) => {
    if (!ref) return null;
    const idx = num(ref, "idx", 0);
    if (!idx) return null;
    const ph = firstColour(ref, ctx);
    const el = ctx.theme.lines[idx - 1];
    return el ? lineOf(el, ctx, ph) : { colour: ph, width: 1 };
  };

  // SVG paint for a fill (with its own gradient definition when it is one)
  let gradN = 0;
  const svgPaint = (fill, defs, w, h) => {
    if (!fill || fill.none) return "none";
    if (fill.colour) return css(fill.colour);
    if (fill.grad && fill.grad.stops.length) {
      const id = "rrg" + (++gradN);
      const stops = fill.grad.stops.map((s) => `<stop offset="${s.pos}" stop-color="${s.colour ? `rgb(${s.colour.rgb.join(",")})` : "#000"}" stop-opacity="${s.colour ? s.colour.a : 1}"/>`).join("");
      if (fill.grad.radial) defs.push(`<radialGradient id="${id}" cx="50%" cy="50%" r="70%">${stops}</radialGradient>`);
      else {
        const t = fill.grad.angle * Math.PI / 180, dx = Math.cos(t), dy = Math.sin(t);
        // across the box along the angle, as PowerPoint scales it (the angle in the box's own proportions)
        const x1 = 0.5 - dx / 2, y1 = 0.5 - dy / 2, x2 = 0.5 + dx / 2, y2 = 0.5 + dy / 2;
        defs.push(`<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`);
      }
      return `url(#${id})`;
    }
    return "none";
  };
  const cssBackground = (fill) => {
    if (!fill || fill.none) return "";
    if (fill.colour) return css(fill.colour);
    if (fill.grad && fill.grad.stops.length) {
      const stops = fill.grad.stops.map((s) => `${css(s.colour)} ${(s.pos * 100).toFixed(1)}%`).join(", ");
      return fill.grad.radial ? `radial-gradient(circle, ${stops})` : `linear-gradient(${(fill.grad.angle + 90).toFixed(2)}deg, ${stops})`;
    }
    return "";
  };

  // --- text styles: a level's properties, from the lowest (the presentation's defaults) to the highest (the run)
  const lvlOf = (lst, lvl) => (lst ? kid(lst, `lvl${lvl + 1}pPr`) : null);
  const masterStyle = (ctx, type) => {
    const ts = ctx.txStyles;
    if (!ts) return null;
    if (type === "title" || type === "ctrTitle") return kid(ts, "titleStyle");
    if (type && type !== "dt" && type !== "ftr" && type !== "sldNum") return kid(ts, "bodyStyle");
    return kid(ts, "otherStyle");
  };
  // merge paragraph-level props from a lvlNpPr / pPr element
  const mergeP = (P, el, ctx) => {
    if (!el) return;
    for (const k of ["algn", "marL", "indent", "rtl", "fontAlgn"]) if (el.hasAttribute(k)) P[k] = att(el, k);
    for (const c of el.children) {
      const n = c.localName;
      if (n === "lnSpc" || n === "spcBef" || n === "spcAft") {
        const pct = kid(c, "spcPct"), pts = kid(c, "spcPts");
        P[n] = pct ? { pct: num(pct, "val", 100000) / 100000 } : pts ? { pt: num(pts, "val", 0) / 100 } : P[n];
      } else if (n === "buNone") P.bu = { none: true };
      else if (n === "buChar") P.bu = { char: att(c, "char", "•") };
      else if (n === "buAutoNum") P.bu = { auto: att(c, "type", "arabicPeriod"), start: num(c, "startAt", 1) };
      else if (n === "buBlip") P.bu = { char: "•" };
      else if (n === "buFont") P.buFont = att(c, "typeface");
      else if (n === "buFontTx") P.buFont = null;
      else if (n === "buClr") P.buClr = firstColour(c, ctx);
      else if (n === "buClrTx") P.buClr = null;
      else if (n === "buSzPct") P.buSz = num(c, "val", 100000) / 100000;
      else if (n === "buSzTx") P.buSz = null;
      else if (n === "buSzPts") P.buPt = num(c, "val", 0) / 100;
      else if (n === "defRPr") mergeR(P.r, c, ctx);
    }
  };
  // merge run-level props from an rPr / defRPr / endParaRPr
  const mergeR = (Rp, el, ctx, phColour) => {
    if (!el) return;
    for (const k of ["sz", "b", "i", "u", "strike", "baseline", "cap", "spc", "kern"]) if (el.hasAttribute(k)) Rp[k] = att(el, k);
    for (const c of el.children) {
      const n = c.localName;
      if (n === "solidFill") Rp.colour = firstColour(c, ctx, phColour);
      else if (n === "gradFill") { const s = kids(kid(c, "gsLst"), "gs")[0]; if (s) Rp.colour = firstColour(s, ctx, phColour); }
      else if (n === "noFill") Rp.colour = { rgb: [0, 0, 0], a: 0 };
      else if (n === "latin") Rp.font = att(c, "typeface");
      else if (n === "ea" && !Rp.font) Rp.eaFont = att(c, "typeface");
      else if (n === "highlight") Rp.highlight = firstColour(c, ctx);
      else if (n === "hlinkClick") Rp.link = rid(c, "id");
    }
  };
  const fontName = (f, ctx) => {
    if (!f) return null;
    if (f === "+mj-lt" || f === "+mj-ea" || f === "+mj-cs") return ctx.theme.major;
    if (f === "+mn-lt" || f === "+mn-ea" || f === "+mn-cs") return ctx.theme.minor;
    return f;
  };

  // --- building a slide's elements
  // each shape: a box (left, top, width, height in px) in its group's coordinates, mapped to the slide's
  const mkEl = (tag, cls, style) => { const e = document.createElementNS(XH, tag); if (cls) e.className = cls; if (style) e.setAttribute("style", style); return e; };
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const xfrmOf = (spPr) => { const x = kid(spPr, "xfrm"); return x; };
  const boxOf = (x) => {
    const off = kid(x, "off"), ext = kid(x, "ext");
    return { x: px(num(off, "x", 0)), y: px(num(off, "y", 0)), w: px(num(ext, "cx", 0)), h: px(num(ext, "cy", 0)),
      rot: num(x, "rot", 0) / 60000, flipH: bool(att(x, "flipH")), flipV: bool(att(x, "flipV")) };
  };

  // the text of a body: its paragraphs as HTML
  const textBody = (txBody, ctx, info) => {
    const { type, lists, fontRefColour, slideNo, autofit, tableStyle, relsMap } = info;
    const out = [];
    const counters = [];
    let lastLvl = -1;
    let first = true;
    for (const p of kids(txBody, "p")) {
      const pPr = kid(p, "pPr");
      const lvl = Math.max(0, Math.min(8, num(pPr, "lvl", 0)));
      // the paragraph's props: defaults, master style, master/layout/slide list styles, then its own
      const P = { r: {} };
      mergeP(P, lvlOf(defaultText, lvl), ctx);
      if (type) mergeP(P, lvlOf(masterStyle(ctx, type), lvl), ctx);
      else mergeP(P, lvlOf(kid(ctx.txStyles, "otherStyle"), lvl), ctx);
      if (tableStyle) mergeR(P.r, tableStyle, ctx);
      if (fontRefColour) P.r.colour = fontRefColour;
      for (const lst of lists) mergeP(P, lvlOf(lst, lvl), ctx);
      mergeP(P, pPr, ctx);
      if (!type && !tableStyle && !P.bu) P.bu = { none: true };
      const runs = kids(p).filter((c) => c.localName === "r" || c.localName === "br" || c.localName === "fld");
      const scale = autofit ? autofit.font : 1;
      // the paragraph's own size: its first run's, else its end mark's
      const firstR = runs.find((r) => r.localName !== "br");
      const RR0 = { ...P.r };
      mergeR(RR0, firstR ? kid(firstR, "rPr") : kid(p, "endParaRPr"), ctx);
      const size0 = (Number(RR0.sz) || 1800) / 100 * scale;           // in points
      const sizePx = size0 * 96 / 72;
      // line spacing (PowerPoint's single spacing is about 1.2 times the size)
      let lh = 1.2;
      if (P.lnSpc && P.lnSpc.pct != null) lh = 1.2 * P.lnSpc.pct * (autofit ? 1 - autofit.line : 1);
      else if (P.lnSpc && P.lnSpc.pt != null) lh = (P.lnSpc.pt * 96 / 72) / sizePx;
      const spc = (s) => !s ? 0 : s.pt != null ? s.pt * 96 / 72 : s.pct * sizePx * 1.2;
      const marL = px(Number(P.marL) || 0), indent = px(Number(P.indent) || 0);
      const algn = { l: "left", ctr: "center", r: "right", just: "justify", dist: "justify", thaiDist: "justify", justLow: "justify" }[P.algn || "l"] || "left";
      // numbering
      if (lvl < lastLvl) counters.length = lvl + 1;
      if (lvl > lastLvl) for (let k = lastLvl + 1; k <= lvl; k++) counters[k] = null;
      lastLvl = lvl;
      const hasText = runs.some((r) => r.localName !== "br" && (r.textContent || "").length);
      let bullet = "";
      if (P.bu && !P.bu.none && hasText) {
        let ch = "";
        if (P.bu.auto) {
          counters[lvl] = counters[lvl] == null ? P.bu.start : counters[lvl] + 1;
          ch = autoNum(P.bu.auto, counters[lvl]);
        } else {
          counters[lvl] = null;
          ch = P.bu.char || "•";
          if (/wingdings|webdings/i.test(P.buFont || "")) ch = WINGDINGS[ch] || "■";
          else if (/symbol/i.test(P.buFont || "")) ch = SYMBOL[ch] || ch;
          else if (ch.charCodeAt(0) >= 0xF000) ch = WINGDINGS[ch] || "•";
        }
        const bc = P.buClr || RR0.colour;
        const bsz = P.buPt ? P.buPt * 96 / 72 : sizePx * (P.buSz || 1);
        const bfont = P.buFont && !/wingdings|webdings|symbol/i.test(P.buFont) ? fontStack(fontName(P.buFont, ctx)) : fontStack(fontName(RR0.font, ctx) || (type === "title" || type === "ctrTitle" ? ctx.theme.major : ctx.theme.minor));
        const bw = indent < 0 ? -indent : 0;
        bullet = `<span class="rrbu" style="display:inline-block;text-indent:0;${bw ? `width:${bw.toFixed(2)}px;` : "margin-right:0.4em;"}font-size:${bsz.toFixed(2)}px;${bc ? `color:${css(bc)};` : ""}font-family:${esc(bfont)};font-weight:normal;font-style:normal;text-decoration:none">${esc(ch)}</span>`;
      } else counters[lvl] = P.bu && P.bu.auto ? counters[lvl] : null;
      // the runs
      const parts = [];
      for (const r of runs) {
        if (r.localName === "br") { parts.push("<br>"); continue; }
        const RP = { ...P.r };
        mergeR(RP, kid(r, "rPr"), ctx);
        let t = (kid(r, "t") || {}).textContent || "";
        if (r.localName === "fld") {
          const ft = att(r, "type") || "";
          if (/^slidenum$/i.test(ft) && slideNo) t = String(slideNo);
        }
        if (!t) continue;
        const sz = (Number(RP.sz) || 1800) / 100 * scale * 96 / 72;
        const face = fontName(RP.font, ctx) || (type === "title" || type === "ctrTitle" ? ctx.theme.major : ctx.theme.minor);
        let st = `font-size:${sz.toFixed(2)}px;font-family:${esc(fontStack(face))};`;
        if (bool(RP.b)) st += "font-weight:bold;";
        if (bool(RP.i)) st += "font-style:italic;";
        const deco = [];
        if (RP.u && RP.u !== "none") deco.push("underline");
        if (RP.strike && RP.strike !== "noStrike") deco.push("line-through");
        if (deco.length) st += `text-decoration:${deco.join(" ")};`;
        if (RP.u && RP.u !== "none") {
          const us = /dbl/i.test(RP.u) ? "double" : /wavy/i.test(RP.u) ? "wavy" : /dot/i.test(RP.u) ? "dotted" : /dash/i.test(RP.u) ? "dashed" : "";
          if (us) st += `text-decoration-style:${us};`;
          if (/heavy|Heavy/.test(RP.u)) st += "text-decoration-thickness:0.12em;";
        } else if (RP.strike === "dblStrike") st += "text-decoration-style:double;";
        if (RP.colour) st += `color:${css(RP.colour)};`;
        if (RP.highlight) st += `background:${css(RP.highlight)};`;
        if (RP.cap === "all") st += "text-transform:uppercase;"; else if (RP.cap === "small") st += "font-variant:small-caps;";
        if (RP.spc) st += `letter-spacing:${(Number(RP.spc) / 100 * 96 / 72).toFixed(2)}px;`;
        if (RP.baseline && Number(RP.baseline)) { const b = Number(RP.baseline) / 100000; st += `vertical-align:${(b * 100).toFixed(0)}%;font-size:${(sz * 0.66).toFixed(2)}px;`; }
        let html = esc(t).replace(/\t/g, '<span style="display:inline-block;width:3em"></span>');
        if (RP.link && relsMap) { const L = relsMap.get(RP.link); if (L && L.external && /^(https?:|mailto:)/i.test(L.target)) html = `<a href="${esc(L.target)}" target="_blank" rel="noopener" style="color:inherit">${html}</a>`; }
        parts.push(`<span style="${st}">${html}</span>`);
      }
      // an empty paragraph keeps its height
      if (!parts.some((x) => x !== "<br>")) parts.push(`<span style="font-size:${sizePx.toFixed(2)}px">\u200b</span>`);
      const pst = `margin:0;padding-left:${marL.toFixed(2)}px;text-indent:${indent.toFixed(2)}px;text-align:${algn};` +
        `line-height:${lh.toFixed(3)};font-size:${sizePx.toFixed(2)}px;` +
        `margin-top:${(first ? 0 : spc(P.spcBef)).toFixed(2)}px;margin-bottom:${spc(P.spcAft).toFixed(2)}px;` +
        (P.rtl === "1" ? "direction:rtl;" : "");
      out.push(`<p style="${pst}">${bullet}${parts.join("")}</p>`);
      first = false;
    }
    return out.join("");
  };

  // text box properties: insets, anchoring, wrapping, autofit
  const bodyProps = (bodies, ctx) => {
    const B = { l: 91440, t: 45720, r: 91440, b: 45720, anchor: "t", wrap: true, vert: null, autofit: null, anchorCtr: false };
    for (const bp of bodies) {
      if (!bp) continue;
      for (const [k, a] of [["l", "lIns"], ["t", "tIns"], ["r", "rIns"], ["b", "bIns"]]) if (bp.hasAttribute(a)) B[k] = num(bp, a);
      if (bp.hasAttribute("anchor")) B.anchor = att(bp, "anchor");
      if (bp.hasAttribute("anchorCtr")) B.anchorCtr = bool(att(bp, "anchorCtr"));
      if (bp.hasAttribute("wrap")) B.wrap = att(bp, "wrap") !== "none";
      if (bp.hasAttribute("vert")) B.vert = att(bp, "vert");
      const na = kid(bp, "normAutofit");
      if (na) B.autofit = { font: num(na, "fontScale", 100000) / 100000, line: num(na, "lnSpcReduction", 0) / 100000 };
      else if (kid(bp, "noAutofit") || kid(bp, "spAutoFit")) B.autofit = null;
    }
    return B;
  };

  // one shape (sp, cxnSp, pic, grpSp, graphicFrame) -> HTML; m maps the group's coordinates to the slide's
  const shapeHtml = async (sp, ctx, m, info) => {
    const n = sp.localName;
    if (n === "AlternateContent") {
      const choice = kid(sp, "Choice"), fb = kid(sp, "Fallback");
      const useFallback = !choice || [...choice.querySelectorAll("*")].some((e) => e.localName === "m" || e.localName === "oMath" || e.localName === "contentPart");
      const from = useFallback && fb ? fb : choice;
      const parts = [];
      for (const c of kids(from)) parts.push(await shapeHtml(c, ctx, m, info));
      return parts.join("");
    }
    if (n === "grpSp") {
      const gp = kid(sp, "grpSpPr"), x = kid(gp, "xfrm");
      if (!x) { const parts = []; for (const c of kids(sp)) if (c.localName !== "nvGrpSpPr" && c.localName !== "grpSpPr") parts.push(await shapeHtml(c, ctx, m, info)); return parts.join(""); }
      const b = boxOf(x), chOff = kid(x, "chOff"), chExt = kid(x, "chExt");
      const cx = px(num(chOff, "x", 0)), cy = px(num(chOff, "y", 0)), cw = px(num(chExt, "cx", 0)) || b.w, ch = px(num(chExt, "cy", 0)) || b.h;
      const G = m({ x: b.x, y: b.y, w: b.w, h: b.h });
      const sx = cw ? G.w / cw : 1, sy = ch ? G.h / ch : 1;
      // children in the group's box (rotated with it, if it is)
      const inner = (q) => ({ x: (q.x - cx) * sx, y: (q.y - cy) * sy, w: q.w * sx, h: q.h * sy });
      const groupFill = fillOf(fillIn(gp), ctx);
      const parts = [];
      for (const c of kids(sp)) if (c.localName !== "nvGrpSpPr" && c.localName !== "grpSpPr") parts.push(await shapeHtml(c, ctx, inner, { ...info, groupFill }));
      const tf = [];
      if (b.rot) tf.push(`rotate(${b.rot}deg)`);
      if (b.flipH) tf.push("scaleX(-1)");
      if (b.flipV) tf.push("scaleY(-1)");
      return `<div class="rrgrp" style="position:absolute;left:${G.x.toFixed(2)}px;top:${G.y.toFixed(2)}px;width:${G.w.toFixed(2)}px;height:${G.h.toFixed(2)}px;${tf.length ? `transform:${tf.join(" ")};` : ""}">${parts.join("")}</div>`;
    }
    if (n === "graphicFrame") return graphicFrame(sp, ctx, m, info);
    if (n !== "sp" && n !== "cxnSp" && n !== "pic") return "";
    // the placeholder this fills, in the layout and master
    const ph = phOf(sp), type = phType(ph);
    const lph = ph && info.level === "slide" ? findPh(ctx.layout, ph) : null;
    const mph = ph && info.level !== "master" ? findPh(ctx.master, lph ? phOf(lph) || ph : ph, false) : null;
    const spPr = kid(sp, "spPr"), chain = [spPr, kid(lph, "spPr"), kid(mph, "spPr")];
    const xf = chain.map(xfrmOf).find((x) => x && kid(x, "ext"));
    if (!xf) return "";
    const b0 = boxOf(xf), rotSrc = xfrmOf(spPr) || xf;
    const b = { ...b0, rot: num(rotSrc, "rot", 0) / 60000, flipH: bool(att(rotSrc, "flipH")), flipV: bool(att(rotSrc, "flipV")) };
    const M = m(b);
    if (M.w <= 0 && M.h <= 0) return "";
    // fill and line: the shape's own, else its placeholder's, else its style's (the theme's)
    const findIn = (fn) => { for (const s of chain) { const v = fn(s); if (v) return v; } return null; };
    let fill = fillOf(findIn(fillIn), ctx);
    if (!fill) fill = themeFill(styleRef(sp, "fillRef"), ctx) || themeFill(styleRef(lph, "fillRef"), ctx);
    if (fill && fill.group) fill = info.groupFill || null;
    let line = null;
    for (const s of chain) { const l = lineOf(kid(s, "ln"), ctx); if (l) { line = { ...(lineOf(null) || {}), ...l, ...(line || {}) }; } }
    const styleLine = themeLine(styleRef(sp, "lnRef"), ctx);
    if (styleLine) line = { ...styleLine, ...(line || {}) };
    if (line && line.none && !line.colour) line = null;
    if (line && line.none) line = null;
    const fontRefColour = firstColour(styleRef(sp, "fontRef"), ctx);
    // a shadow (outer): the shape's own effects, else its style's (the theme's effect style)
    let shadow = "";
    {
      let eff = findIn((q) => kid(q, "effectLst")), effPh = null;
      if (!eff) { const er = styleRef(sp, "effectRef"), idx = num(er, "idx", 0); const es = idx ? ctx.theme.effects[idx - 1] : null; eff = es ? kid(es, "effectLst") : null; effPh = firstColour(er, ctx); }
      const sh = kid(eff, "outerShdw");
      if (sh) {
        const c = firstColour(sh, ctx, effPh) || { rgb: [0, 0, 0], a: 0.35 };
        const dist = px(num(sh, "dist", 0)), dir = num(sh, "dir", 0) / 60000 * Math.PI / 180, blur = px(num(sh, "blurRad", 0));
        shadow = `filter:drop-shadow(${(dist * Math.cos(dir)).toFixed(2)}px ${(dist * Math.sin(dir)).toFixed(2)}px ${(blur / 2).toFixed(2)}px ${css(c)});`;
      }
    }
    // the shape's geometry
    const geom = findIn((s) => kid(s, "custGeom") || kid(s, "prstGeom"));
    const W2 = M.w, H2 = M.h;
    let d = null, isLine = n === "cxnSp", tbox = null;
    if (geom && geom.localName === "custGeom") d = customPath(geom, W2, H2);
    else if (geom) {
      const adj = kids(kid(geom, "avLst"), "gd").map((g) => { const m2 = /val\s+(-?\d+)/.exec(att(g, "fmla", "")); return m2 ? Number(m2[1]) : null; });
      const prst = att(geom, "prst", "rect");
      const r = presetPath(prst, W2, H2, adj);
      if (r === "LINE") { isLine = true; d = connectorPath(prst, W2, H2, adj); } else d = r;
      tbox = presetTextBox(prst, W2, H2, adj);
    }
    const tf = [];
    if (b.rot) tf.push(`rotate(${b.rot}deg)`);
    const box = `position:absolute;left:${M.x.toFixed(2)}px;top:${M.y.toFixed(2)}px;width:${W2.toFixed(2)}px;height:${H2.toFixed(2)}px;${tf.length ? `transform:${tf.join(" ")};` : ""}`;
    const flip = (b.flipH || b.flipV) ? ` transform="translate(${b.flipH ? W2 : 0} ${b.flipV ? H2 : 0}) scale(${b.flipH ? -1 : 1} ${b.flipV ? -1 : 1})"` : "";
    let svg = "";
    const defs = [];
    // a picture (a pic, or a shape filled with one)
    let picHtml = "";
    const blipFill = n === "pic" ? kid(sp, "blipFill") : (fill && fill.blip ? findIn(fillIn) : null);
    if (blipFill) {
      const blip = kid(blipFill, "blip");
      let target = blip ? info.relsMap.get(rid(blip))?.target : null;
      // an SVG kept beside the picture (PowerPoint 2016+): drawn instead, being sharper
      const svgBlip = blip ? [...blip.querySelectorAll("*")].find((e) => e.localName === "svgBlip") : null;
      if (svgBlip) { const t2 = info.relsMap.get(rid(svgBlip))?.target; if (t2 && files.has(t2)) target = t2; }
      const url = await mediaUrl(target);
      const src = kid(blipFill, "srcRect");
      const l = num(src, "l", 0) / 100000, t = num(src, "t", 0) / 100000, r = num(src, "r", 0) / 100000, bt = num(src, "b", 0) / 100000;
      const iw = W2 / Math.max(0.01, 1 - l - r), ih = H2 / Math.max(0.01, 1 - t - bt);
      const ftf = (b.flipH || b.flipV) ? `transform:scale(${b.flipH ? -1 : 1},${b.flipV ? -1 : 1});` : "";
      const clip = d ? `clip-path:path('${d}');` : "";
      if (url) picHtml = `<div style="position:absolute;inset:0;overflow:hidden;${clip}${ftf}"><img data-rr="${esc(url)}" src="${esc(url)}" alt="" draggable="false" style="position:absolute;left:${(-l * iw).toFixed(2)}px;top:${(-t * ih).toFixed(2)}px;width:${iw.toFixed(2)}px;height:${ih.toFixed(2)}px;max-width:none"></div>`;
      else if (target) picHtml = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#eee;color:#888;font:12px sans-serif;border:1px dashed #bbb">Picture (${esc(target.split(".").pop().toUpperCase())}) not shown</div>`;
      if (fill && fill.blip) fill = null;
    }
    if (isLine) {
      const ln = line || { colour: fontRefColour || { rgb: [0, 0, 0], a: 1 }, width: 1 };
      const sw = ln.width || 1, col = css(ln.colour || { rgb: [0, 0, 0], a: 1 });
      const mk = (kind, id) => { if (!kind || kind === "none") return ""; defs.push(`<marker id="${id}" viewBox="0 0 10 10" refX="${kind === "arrow" ? 9 : 8}" refY="5" markerWidth="${Math.max(3, 7 / sw)}" markerHeight="${Math.max(3, 7 / sw)}" orient="auto-start-reverse" markerUnits="strokeWidth">${kind === "oval" ? '<circle cx="5" cy="5" r="4"' : kind === "diamond" ? '<path d="M5 0 L10 5 L5 10 L0 5 Z"' : kind === "arrow" ? '<path d="M0 0 L10 5 L0 10" fill="none" stroke-width="2" stroke="' + col + '"' : '<path d="M0 0 L10 5 L0 10 Z"'} fill="${kind === "arrow" ? "none" : col}"/></marker>`); return id; };
      const id = "rrm" + (++gradN);
      const hs = mk(ln.head, id + "h"), ts = mk(ln.tail, id + "t");
      const pathD = d || `M0 0 L${W2} ${H2}`;
      svg = `<path d="${pathD}" fill="none" stroke="${col}" stroke-width="${sw}"${dashOf(ln.dash, sw)}${hs ? ` marker-start="url(#${hs})"` : ""}${ts ? ` marker-end="url(#${ts})"` : ""}/>`;
    } else if (d !== undefined) {
      const paint = svgPaint(fill, defs, W2, H2);
      const strokeOn = line && line.colour && !line.none;
      if (paint !== "none" || strokeOn) {
        const geomD = d || `M0 0 H${W2} V${H2} H0 Z`;
        svg = `<path d="${geomD}" fill="${paint}"${strokeOn ? ` stroke="${css(line.colour)}" stroke-width="${line.width || 1}"${dashOf(line.dash, line.width || 1)}` : ""}/>`;
      }
    } else {
      // a preset this doesn't know: a plain box, filled and outlined
      const paint = svgPaint(fill, defs, W2, H2), strokeOn = line && line.colour && !line.none;
      if (paint !== "none" || strokeOn) svg = `<rect x="0" y="0" width="${W2}" height="${H2}" fill="${paint}"${strokeOn ? ` stroke="${css(line.colour)}" stroke-width="${line.width || 1}"` : ""}/>`;
    }
    const svgHtml = svg ? `<svg xmlns="http://www.w3.org/2000/svg" width="${W2.toFixed(2)}" height="${H2.toFixed(2)}" style="position:absolute;left:0;top:0;overflow:visible;${shadow}"><defs>${defs.join("")}</defs><g${flip}>${svg}</g></svg>` : "";
    // the text
    let textHtml = "";
    const txBody = kid(sp, "txBody");
    if (txBody && kids(txBody, "p").some((p) => (p.textContent || "").trim() || kids(p, "r").length)) {
      const lists = [kid(kid(mph, "txBody"), "lstStyle"), kid(kid(lph, "txBody"), "lstStyle"), kid(txBody, "lstStyle")];
      const BP = bodyProps([kid(kid(mph, "txBody"), "bodyPr"), kid(kid(lph, "txBody"), "bodyPr"), kid(txBody, "bodyPr")], ctx);
      const html = textBody(txBody, ctx, { type: ph ? type : null, lists, fontRefColour, slideNo: info.slideNo, autofit: BP.autofit, relsMap: info.relsMap });
      const jc = { t: "flex-start", ctr: "center", b: "flex-end", just: "center", dist: "center" }[BP.anchor] || "flex-start";
      let vert = "";
      if (BP.vert === "vert" || BP.vert === "eaVert") vert = "writing-mode:vertical-rl;";
      else if (BP.vert === "vert270") vert = "writing-mode:vertical-rl;transform:rotate(180deg);";
      textHtml = `<div class="rrtx" style="position:absolute;inset:0;box-sizing:border-box;display:flex;flex-direction:column;justify-content:${jc};` +
        `padding:${(px(BP.t) + (tbox ? tbox.t : 0)).toFixed(2)}px ${(px(BP.r) + (tbox ? tbox.r : 0)).toFixed(2)}px ${(px(BP.b) + (tbox ? tbox.b : 0)).toFixed(2)}px ${(px(BP.l) + (tbox ? tbox.l : 0)).toFixed(2)}px;` +
        `${BP.wrap ? "white-space:pre-wrap;overflow-wrap:break-word;" : "white-space:pre;"}${vert}${BP.anchorCtr ? "align-items:center;" : ""}"><div>${html}</div></div>`;
    }
    if (!svgHtml && !picHtml && !textHtml) return "";
    return `<div class="rrsp" style="${box}">${svgHtml}${picHtml}${textHtml}</div>`;
  };
  const dashOf = (dash, w) => {
    const D = { dash: [4, 3], sysDash: [3, 1], dot: [1, 1], sysDot: [1, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1] }[dash];
    return D ? ` stroke-dasharray="${D.map((v) => (v * w).toFixed(1)).join(" ")}"` : "";
  };

  // tables, charts and SmartArt
  const graphicFrame = async (fr, ctx, m, info) => {
    const x = kid(fr, "xfrm");
    if (!x) return "";
    const b = boxOf(x), M = m(b);
    const gd = path(fr, "graphic", "graphicData");
    if (!gd) return "";
    const tbl = kid(gd, "tbl");
    const pos = `position:absolute;left:${M.x.toFixed(2)}px;top:${M.y.toFixed(2)}px;width:${M.w.toFixed(2)}px;height:${M.h.toFixed(2)}px;`;
    if (tbl) return `<div class="rrsp" style="${pos}">${await tableHtml(tbl, ctx, info)}</div>`;
    const chart = kid(gd, "chart");
    if (chart) { const t = info.relsMap.get(rid(chart, "id"))?.target; return `<div class="rrsp" style="${pos}">${await chartHtml(t, ctx, M.w, M.h)}</div>`; }
    const rel = [...gd.querySelectorAll("*")].find((e) => e.localName === "relIds");
    if (rel) {
      // SmartArt: PowerPoint keeps a drawing of it (its shapes, as drawn), linked from its data part
      const dataPath = info.relsMap.get(rid(rel, "dm"))?.target;
      const dataDoc = await doc(dataPath);
      let drawPath = null;
      const ext = dataDoc ? [...dataDoc.querySelectorAll("*")].find((e) => e.localName === "dataModelExt") : null;
      if (ext) drawPath = info.relsMap.get(att(ext, "relId"))?.target;
      if (!drawPath) for (const r of info.relsMap.values()) if (r.type === "diagramDrawing") { drawPath = r.target; break; }
      const dd = await doc(drawPath);
      if (dd) {
        const tree = path(dd, "spTree");
        const dRels = await rels(drawPath);
        const inner = (q) => { const o = m({ x: b.x + q.x, y: b.y + q.y, w: q.w, h: q.h }); return o; };
        const parts = [];
        for (const c of kids(tree)) parts.push(await shapeHtml(c, ctx, inner, { ...info, level: "drawing", relsMap: dRels }));
        return parts.join("");
      }
    }
    // an embedded object (a spreadsheet, an equation…): the picture of it kept in the file
    const oleImg = [...gd.querySelectorAll("*")].find((e) => e.localName === "pic");
    if (oleImg) {
      const inner = (q) => m({ x: q.x, y: q.y, w: q.w, h: q.h });
      return shapeHtml(oleImg, ctx, inner, info);
    }
    return "";
  };

  // --- tables, with their table style
  let tableStyles = null;
  const tableStyleOf = async (id) => {
    if (tableStyles === null) {
      tableStyles = new Map();
      const p = await relOfType(presPath, "tableStyles");
      const d = await doc(p);
      if (d) for (const s of kids(d, "tblStyle")) tableStyles.set(att(s, "styleId"), s);
    }
    return tableStyles.get(id) || null;
  };
  const tcStyleFill = (part, ctx) => {
    if (!part) return null;
    const f = path(part, "tcStyle", "fill");
    if (f) { const ff = fillOf(f.firstElementChild, ctx); if (ff) return ff; }
    const fr = path(part, "tcStyle", "fillRef");
    return fr ? themeFill(fr, ctx) : null;
  };
  const tableHtml = async (tbl, ctx, info) => {
    const tp = kid(tbl, "tblPr");
    const flags = { firstRow: bool(att(tp, "firstRow")), lastRow: bool(att(tp, "lastRow")), firstCol: bool(att(tp, "firstCol")), lastCol: bool(att(tp, "lastCol")), bandRow: bool(att(tp, "bandRow")), bandCol: bool(att(tp, "bandCol")) };
    const sid = (kid(tp, "tableStyleId") || {}).textContent;
    let style = sid ? await tableStyleOf(sid.trim()) : null;
    // PowerPoint's own default style (Medium Style 2 – Accent 1), when it names one it didn't save
    const fallback = !style && sid;
    const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((g) => px(num(g, "w", 0)));
    const rows = kids(tbl, "tr");
    const nR = rows.length, nC = cols.length;
    const out = [`<table style="border-collapse:collapse;table-layout:fixed;width:${cols.reduce((a, c) => a + c, 0).toFixed(2)}px">`, "<colgroup>", ...cols.map((w) => `<col style="width:${w.toFixed(2)}px">`), "</colgroup>"];
    const accent = { rgb: hexRgb(ctx.theme.colours.accent1 || "4F81BD"), a: 1 };
    rows.forEach((tr, ri) => {
      out.push(`<tr style="height:${px(num(tr, "h", 0)).toFixed(2)}px">`);
      kids(tr, "tc").forEach((tc, ci) => {
        if (bool(att(tc, "hMerge")) || bool(att(tc, "vMerge"))) return;
        const parts = [];
        const isFirst = flags.firstRow && ri === 0, isLast = flags.lastRow && ri === nR - 1, isFirstC = flags.firstCol && ci === 0, isLastC = flags.lastCol && ci === nC - 1;
        const bodyRow = ri - (flags.firstRow ? 1 : 0);
        if (style) {
          parts.push(kid(style, "wholeTbl"));
          if (flags.bandRow && bodyRow >= 0 && !isFirst && !isLast) parts.push(kid(style, bodyRow % 2 ? "band2H" : "band1H"));
          if (flags.bandCol) parts.push(kid(style, ci % 2 ? "band2V" : "band1V"));
          if (isFirstC) parts.push(kid(style, "firstCol"));
          if (isLastC) parts.push(kid(style, "lastCol"));
          if (isLast) parts.push(kid(style, "lastRow"));
          if (isFirst) parts.push(kid(style, "firstRow"));
        }
        let bg = null, textStyle = null, bold = false;
        const edges = {};                        // the style's lines for this cell's four sides
        for (const p2 of parts) {
          if (!p2) continue;
          const f = tcStyleFill(p2, ctx); if (f) bg = f;
          const tx = kid(p2, "tcTxStyle"); if (tx) { textStyle = tx; if (att(tx, "b") === "on") bold = true; }
          const bdr = path(p2, "tcStyle", "tcBdr");
          if (bdr) {
            const side = (name) => { const e = kid(bdr, name); if (!e) return undefined; const l = kid(e, "ln"); return l ? lineOf(l, ctx) : kid(e, "lnRef") ? themeLine(kid(e, "lnRef"), ctx) : undefined; };
            const pick = (outer, inside) => { const o = side(outer), i2 = side(inside); return { o, i: i2 }; };
            const lr = pick("left", "insideV"), rr = pick("right", "insideV"), tr2 = pick("top", "insideH"), br = pick("bottom", "insideH");
            const firstC = ci === 0, lastC2 = ci === nC - 1, firstR = ri === 0, lastR = ri === nR - 1;
            const set = (k, v) => { if (v !== undefined) edges[k] = v; };
            set("lnL", firstC ? lr.o : lr.i); set("lnR", lastC2 ? rr.o : rr.i);
            set("lnT", firstR ? tr2.o : tr2.i); set("lnB", lastR ? br.o : br.i);
            // a part for one row or column (header, banding) draws its own outer lines all round
            if (p2.localName !== "wholeTbl") { set("lnT", tr2.o); set("lnB", br.o); }
          }
        }
        if (fallback) {
          if (isFirst) { bg = { colour: accent }; bold = true; }
          else if (flags.bandRow && bodyRow % 2 === 0) bg = { colour: applyMods({ rgb: accent.rgb, a: 1 }, parse('<x xmlns="a"><tint val="40000"/></x>').documentElement) };
          else bg = { colour: applyMods({ rgb: accent.rgb, a: 1 }, parse('<x xmlns="a"><tint val="20000"/></x>').documentElement) };
        }
        const tcPr = kid(tc, "tcPr");
        const own = fillOf(fillIn(tcPr), ctx);
        if (own) bg = own;
        // borders: the cell's own, else the style's (wholeTbl's inside lines), else thin white (PowerPoint's usual)
        const bd = (side) => {
          const l = lineOf(kid(tcPr, side), ctx) || edges[side];
          if (l) return l.none || !l.colour ? "none" : `${(l.width || 1).toFixed(2)}px solid ${css(l.colour)}`;
          return fallback ? "1px solid rgba(255,255,255,0.9)" : "none";
        };
        const ins = (k, d2) => px(num(tcPr, k, d2));
        const anchor = { t: "top", ctr: "middle", b: "bottom" }[att(tcPr, "anchor", "t")] || "top";
        let txtColour = null;
        if (textStyle) txtColour = firstColour(textStyle, ctx) || (kid(textStyle, "fontRef") ? firstColour(kid(textStyle, "fontRef"), ctx) : null);
        if (fallback && isFirst) txtColour = { rgb: hexRgb(ctx.theme.colours.lt1 || "FFFFFF"), a: 1 };
        const tStyleEl = parse(`<r xmlns="a"${bold ? ' b="1"' : ""}/>`).documentElement;
        const body = kid(tc, "txBody");
        const html = body ? textBody(body, ctx, { type: null, lists: [kid(body, "lstStyle")], fontRefColour: txtColour, slideNo: info.slideNo, tableStyle: tStyleEl, relsMap: info.relsMap }) : "";
        const span = (num(tc, "gridSpan", 1) > 1 ? ` colspan="${num(tc, "gridSpan")}"` : "") + (num(tc, "rowSpan", 1) > 1 ? ` rowspan="${num(tc, "rowSpan")}"` : "");
        out.push(`<td${span} style="vertical-align:${anchor};padding:${ins("marT", 45720).toFixed(2)}px ${ins("marR", 91440).toFixed(2)}px ${ins("marB", 45720).toFixed(2)}px ${ins("marL", 91440).toFixed(2)}px;` +
          `background:${cssBackground(bg) || "transparent"};border-left:${bd("lnL")};border-right:${bd("lnR")};border-top:${bd("lnT")};border-bottom:${bd("lnB")};white-space:pre-wrap;overflow-wrap:break-word">${html}</td>`);
      });
      out.push("</tr>");
    });
    out.push("</table>");
    return out.join("");
  };

  // --- charts, drawn from the figures saved with them: column and bar (clustered, stacked, 100%), line, area (and
  // stacked, 100%; the 3-D kinds drawn flat), scatter, bubble, radar, pie and doughnut; titles, legends, dates
  const chartHtml = async (p, ctx, w, h) => {
    const d = await doc(p);
    if (!d) return "";
    const chart = path(d, "chart"), plot = kid(chart, "plotArea");
    if (!plot) return "";
    const colours = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((k) => "#" + (ctx.theme.colours[k] || "888888"));
    const all = (el, name) => el ? [...el.querySelectorAll("*")].filter((e) => e.localName === name) : [];
    const txt = (el) => all(el, "t").map((e) => e.textContent).join("");
    // a cache's points, and its number format
    const cacheOf = (el) => el ? [...el.querySelectorAll("*")].find((e) => /^(numCache|strCache|numLit|strLit)$/.test(e.localName)) : null;
    const ptsOf = (el) => { const c = cacheOf(el), out = []; for (const pt of kids(c, "pt")) out[num(pt, "idx", 0)] = (kid(pt, "v") || {}).textContent; return out; };
    const fmtOf = (el) => { const c = cacheOf(el); return c ? (kid(c, "formatCode") || {}).textContent || "" : ""; };
    // text sizes: an axis's, the legend's or the title's own, else the whole chart's, else Office's 10 points
    const sizeIn = (el) => { const t = kid(el, "txPr"); const z = t ? all(t, "defRPr").concat(all(t, "rPr")).find((e) => e.hasAttribute("sz")) : null; return z ? num(z, "sz", 1000) / 100 * 96 / 72 : null; };
    const font = fontStack(ctx.theme.minor), fs0 = sizeIn(d) || 10 * 96 / 72;
    const valAx = kid(plot, "valAx"), catAx = kid(plot, "catAx") || kid(plot, "dateAx");
    const fs = sizeIn(valAx) || sizeIn(catAx) || fs0, legendFs = sizeIn(kid(chart, "legend")) || fs0;
    const titleEl = kid(chart, "title");
    const titleRun = titleEl ? all(titleEl, "rPr").concat(all(titleEl, "defRPr")).find((e) => e.hasAttribute("sz")) : null;
    const titleFs = titleRun ? num(titleRun, "sz", 1400) / 100 * 96 / 72 : fs0 * 1.4;
    // the series, by chart type
    const groups = kids(plot).filter((e) => /Chart$/.test(e.localName));
    if (!groups.length) return "";
    const series = [];
    for (const g of groups) {
      const type = g.localName.replace("3D", "");
      const grouping = att(kid(g, "grouping"), "val", type === "barChart" ? "clustered" : "standard");
      for (const s of kids(g, "ser")) {
        const spPr = kid(s, "spPr"), f = fillOf(fillIn(spPr), ctx), ln = lineOf(kid(spPr, "ln"), ctx);
        const order = num(kid(s, "order"), "val", series.length);
        series.push({ type, grouping, dir: att(kid(g, "barDir"), "val", "col"), hole: num(kid(g, "holeSize"), "val", 50),
          style: att(kid(g, "scatterStyle"), "val", "lineMarker"), radar: att(kid(g, "radarStyle"), "val", "marker"),
          name: txt(kid(s, "tx")) || ptsOf(kid(s, "tx"))[0] || `Series ${order + 1}`,
          cats: ptsOf(kid(s, "cat")), catFmt: fmtOf(kid(s, "cat")), vals: ptsOf(kid(s, "val")).map(Number),
          xs: ptsOf(kid(s, "xVal")).map(Number), ys: ptsOf(kid(s, "yVal")).map(Number), sizes: ptsOf(kid(s, "bubbleSize")).map(Number),
          colour: f && f.colour ? css(f.colour) : ln && ln.colour ? css(ln.colour) : null, noLine: !!(ln && ln.none),
          noMarker: att(path(s, "marker", "symbol"), "val") === "none",
          points: kids(s, "dPt").map((dp) => ({ idx: num(kid(dp, "idx"), "val", 0), f: fillOf(fillIn(kid(dp, "spPr")), ctx) })) });
      }
    }
    if (!series.length) return "";
    series.forEach((s, i) => { if (!s.colour) s.colour = colours[i % 6]; });
    // a value shown as its format asks (dates kept as Excel's day numbers become dates)
    const fmtCat = (v, code) => {
      if (v == null) return "";
      if (code && /[dmy]/i.test(code.replace(/"[^"]*"/g, "")) && !isNaN(Number(v))) {
        const dt = new Date(Date.UTC(1899, 11, 30) + Number(v) * 86400000);
        const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        return code.replace(/\[[^\]]*\]|"[^"]*"|\\./g, "").replace(/yyyy|yy|mmmm|mmm|mm|m|dd|d/gi, (t) => {
          const k = t.toLowerCase(), y = dt.getUTCFullYear(), mo = dt.getUTCMonth(), da = dt.getUTCDate();
          return k === "yyyy" ? y : k === "yy" ? String(y).slice(-2) : k === "mmmm" ? M[mo] : k === "mmm" ? M[mo] : k === "mm" ? String(mo + 1).padStart(2, "0") : k === "m" ? mo + 1 : k === "dd" ? String(da).padStart(2, "0") : da;
        });
      }
      return String(v);
    };
    const first = series[0];
    const cats = (first.cats.length ? first.cats : first.vals.map((_, i) => String(i + 1))).map((c) => fmtCat(c, first.catFmt));
    // the title: its own words; else, for one series (unless taken away), the series' name, as Office shows it
    const autoDeleted = att(kid(chart, "autoTitleDeleted"), "val") === "1";
    let titleText = titleEl ? txt(titleEl) : "";
    if (!titleText && !autoDeleted && series.length === 1 && (titleEl || first.type === "pieChart" || first.type === "doughnutChart" || first.type === "ofPieChart")) titleText = first.name;
    else if (!titleText && titleEl && series.length === 1) titleText = first.name;
    const parts = [];
    const top = titleText ? titleFs * 1.8 : fs * 0.8;
    if (titleText) parts.push(`<text x="${w / 2}" y="${titleFs * 1.25}" text-anchor="middle" font-size="${titleFs.toFixed(1)}" font-weight="bold" font-family='${font}' fill="#404040">${esc(titleText)}</text>`);
    const legend = kid(chart, "legend"), legendPos = legend ? att(kid(legend, "legendPos"), "val", "r") : null;
    const T_ = (x, y, s, anchor, fill, sz = fs, extra = "") => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${sz.toFixed(1)}" font-family='${font}' fill="${fill}"${extra}>${esc(s)}</text>`;
    // the legend: down the right, or along the foot (or top)
    const legendItems = (items, box) => {
      if (!legendPos || !items.length) return;
      if (legendPos === "r" || legendPos === "l" || legendPos === "tr") {
        const x = legendPos === "l" ? box.x : box.x, total = items.length * legendFs * 1.5;
        let y = box.y + (box.h - total) / 2 + legendFs;
        for (const [name, col] of items) { parts.push(`<rect x="${x}" y="${y - legendFs * 0.78}" width="${legendFs * 0.78}" height="${legendFs * 0.78}" fill="${col}"/>` + T_(x + legendFs * 1.15, y, name, "start", "#595959", legendFs)); y += legendFs * 1.5; }
      } else {
        const widths = items.map(([name]) => legendFs * 1.6 + String(name).length * legendFs * 0.52 + legendFs * 0.8);
        let x = box.x + (box.w - widths.reduce((a, b2) => a + b2, 0)) / 2;
        items.forEach(([name, col], i) => { parts.push(`<rect x="${x}" y="${box.y - legendFs * 0.78}" width="${legendFs * 0.78}" height="${legendFs * 0.78}" fill="${col}"/>` + T_(x + legendFs * 1.15, box.y, name, "start", "#595959", legendFs)); x += widths[i]; });
      }
    };
    const sideW = (names) => Math.min(w * 0.35, legendFs * 2.2 + Math.max(...names.map((n2) => String(n2).length)) * legendFs * 0.55);
    // --- pie and doughnut: the first series, a slice for each category
    if (/^(pieChart|doughnutChart|ofPieChart)$/.test(first.type)) {
      const s = first, total = s.vals.reduce((a, v) => a + (v > 0 ? v : 0), 0) || 1;
      const sliceCol = (i) => { const own = s.points.find((q) => q.idx === i); return own && own.f && own.f.colour ? css(own.f.colour) : colours[i % 6]; };
      const rightW = legendPos === "r" || legendPos === "l" || legendPos === "tr" ? sideW(cats) : 0, footH = legendPos === "b" || legendPos === "t" ? legendFs * 2.2 : 0;
      const areaW = w - rightW, areaH = h - top - footH;
      const cx = areaW / 2, cy = top + areaH / 2, r = Math.max(4, Math.min(areaW, areaH) / 2 * 0.86);
      const inner = s.type === "doughnutChart" ? r * s.hole / 100 : 0;
      let a0 = -Math.PI / 2 + num(kid(groups[0], "firstSliceAng"), "val", 0) * Math.PI / 180;
      s.vals.forEach((v, i) => {
        if (!(v > 0)) return;
        const a1 = a0 + v / total * 2 * Math.PI, large = a1 - a0 > Math.PI ? 1 : 0;
        const P = (rr, a) => `${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`;
        const dd = v / total > 0.9999 ? (inner ? `M${cx - r} ${cy} A${r} ${r} 0 1 1 ${cx + r} ${cy} A${r} ${r} 0 1 1 ${cx - r} ${cy} Z M${cx - inner} ${cy} A${inner} ${inner} 0 1 0 ${cx + inner} ${cy} A${inner} ${inner} 0 1 0 ${cx - inner} ${cy} Z` : `M${cx - r} ${cy} A${r} ${r} 0 1 1 ${cx + r} ${cy} A${r} ${r} 0 1 1 ${cx - r} ${cy} Z`)
          : inner ? `M${P(r, a0)} A${r} ${r} 0 ${large} 1 ${P(r, a1)} L${P(inner, a1)} A${inner} ${inner} 0 ${large} 0 ${P(inner, a0)} Z` : `M${cx} ${cy} L${P(r, a0)} A${r} ${r} 0 ${large} 1 ${P(r, a1)} Z`;
        parts.push(`<path d="${dd}" fill="${sliceCol(i)}" stroke="#fff" stroke-width="1.5" fill-rule="evenodd"/>`);
        a0 = a1;
      });
      const items = cats.map((c, i) => [c, sliceCol(i)]);
      if (rightW) legendItems(items, { x: w - rightW + legendFs * 0.5, y: top, w: rightW, h: areaH });
      else if (footH) legendItems(items, { x: 0, y: legendPos === "t" ? top : h - legendFs * 0.7, w, h: footH });
      return svgOf(parts, w, h);
    }
    // --- radar: a spoke for each category, a ring for each step
    if (first.type === "radarChart") {
      const rightW = legendPos ? sideW(series.map((s) => s.name)) : 0;
      const cx = (w - rightW) / 2, cy = top + (h - top) / 2, r = Math.max(4, Math.min(w - rightW, h - top) / 2 * 0.72);
      const vmax0 = Math.max(0, ...series.flatMap((s) => s.vals.filter((v) => !isNaN(v)))), step = niceStep(vmax0 / 4), vmax = Math.ceil(vmax0 / step) * step || 1;
      const nC = cats.length, ang = (i) => -Math.PI / 2 + i * 2 * Math.PI / nC;
      for (let v = step; v <= vmax + 1e-9; v += step) parts.push(`<polygon points="${cats.map((_, i) => `${(cx + r * v / vmax * Math.cos(ang(i))).toFixed(1)},${(cy + r * v / vmax * Math.sin(ang(i))).toFixed(1)}`).join(" ")}" fill="none" stroke="#d9d9d9"/>`);
      cats.forEach((c, i) => {
        parts.push(`<line x1="${cx}" y1="${cy}" x2="${cx + r * Math.cos(ang(i))}" y2="${cy + r * Math.sin(ang(i))}" stroke="#d9d9d9"/>`);
        const lx = cx + (r + fs * 0.9) * Math.cos(ang(i)), ly = cy + (r + fs * 0.9) * Math.sin(ang(i)) + fs * 0.35;
        parts.push(T_(lx, ly, c, Math.abs(Math.cos(ang(i))) < 0.2 ? "middle" : Math.cos(ang(i)) > 0 ? "start" : "end", "#595959"));
      });
      for (let v = 0; v <= vmax + 1e-9; v += step) parts.push(T_(cx - 3, cy - r * v / vmax + fs * 0.35, fmtNum(v), "end", "#595959"));
      for (const s of series) {
        const pts = cats.map((_, i) => { const v = isNaN(s.vals[i]) ? 0 : s.vals[i]; return [cx + r * v / vmax * Math.cos(ang(i)), cy + r * v / vmax * Math.sin(ang(i))]; });
        const filled = s.radar === "filled";
        parts.push(`<polygon points="${pts.map((q) => q.map((x) => x.toFixed(1)).join(",")).join(" ")}" fill="${filled ? s.colour : "none"}" fill-opacity="${filled ? 0.85 : 0}" stroke="${s.colour}" stroke-width="${Math.max(1.5, fs / 6)}"/>`);
      }
      if (rightW) legendItems(series.map((s) => [s.name, s.colour]), { x: w - rightW + legendFs * 0.5, y: top, w: rightW, h: h - top });
      return svgOf(parts, w, h);
    }
    // --- the rest on axes: categories (or x values) along one, values up the other
    const xy = first.type === "scatterChart" || first.type === "bubbleChart";
    const horiz = first.type === "barChart" && first.dir === "bar";
    const stackedOf = (s) => /stacked/i.test(s.grouping), percentOf = (s) => /percentStacked/i.test(s.grouping);
    // the values as drawn: stacked ones on those below them, 100% ones as shares of the category's total
    const drawn = new Map();
    for (const type of new Set(series.map((s) => s.type))) {
      const same = series.filter((s) => s.type === type);
      if (!stackedOf(same[0])) { for (const s of same) drawn.set(s, s.vals.map((v) => [0, v])); continue; }
      const pos = cats.map(() => 0), neg = cats.map(() => 0), tot = cats.map((_, i) => same.reduce((a, s) => a + Math.abs(s.vals[i] || 0), 0) || 1);
      for (const s of same) drawn.set(s, s.vals.map((v0, i) => {
        if (isNaN(v0)) return [NaN, NaN];
        const v = percentOf(s) ? v0 / tot[i] * 100 : v0;
        if (v >= 0) { const a = pos[i]; pos[i] += v; return [a, pos[i]]; }
        const a = neg[i]; neg[i] += v; return [a, neg[i]];
      }));
    }
    const valsAll = xy ? series.flatMap((s) => s.ys.filter((v) => !isNaN(v))) : [...drawn.values()].flatMap((l) => l.flatMap((q) => q)).filter((v) => !isNaN(v));
    let max = Math.max(0, ...valsAll), min = Math.min(0, ...valsAll);
    if (series.every(percentOf)) { max = 100; min = Math.min(0, min); }
    const step = niceStep((max - min) / 7);
    max = Math.ceil(max / step) * step || step; min = Math.floor(min / step) * step;
    const pctFmt = series.every(percentOf);
    const vLabel = (v) => pctFmt ? fmtNum(v) + "%" : fmtNum(v);
    // x values (scatter, bubble)
    let xmin = 0, xmax = 1, xstep = 1;
    if (xy) {
      const xs = series.flatMap((s) => (s.xs.length ? s.xs : s.ys.map((_, i) => i + 1)).filter((v) => !isNaN(v)));
      xmin = Math.min(...xs); xmax = Math.max(...xs);
      xstep = niceStep((xmax - xmin) / 6 || 1); xmin = Math.floor(xmin / xstep) * xstep; xmax = Math.ceil(xmax / xstep) * xstep; if (xmax === xmin) xmax = xmin + xstep;
    }
    const legendOn = !!legendPos, sideLegend = legendOn && (legendPos === "r" || legendPos === "l" || legendPos === "tr");
    const rightW = sideLegend ? sideW(series.map((s) => s.name)) : 0, footH = legendOn && !sideLegend ? legendFs * 2.2 : 0;
    const catLabelW = Math.max(...cats.map((c) => String(c).length)) * fs * 0.55;
    const L = horiz ? Math.min(w * 0.35, catLabelW + fs) : fs * (vLabel(max).length * 0.6 + 1.2) + (vLabel(min).length > vLabel(max).length ? fs * 0.6 : 0);
    const nC = cats.length, R = fs + rightW, T = top + fs * 0.5;
    const pw0 = w - L - R, band0 = (horiz ? 1 : pw0) / Math.max(1, nC);
    const tilt = !horiz && !xy && catLabelW > band0 * 0.95;          // (crowded labels tilted, as Office tilts them)
    const Bm = (tilt ? Math.min(h * 0.3, catLabelW * 0.72 + fs) : fs * 2.2) + footH;
    const pw = w - L - R, ph2 = Math.max(10, h - T - Bm);
    const val = (v) => horiz ? L + (v - min) / (max - min) * pw : T + ph2 - (v - min) / (max - min) * ph2;
    const xpos = (x) => L + (x - xmin) / (xmax - xmin) * pw;
    for (let v = min; v <= max + 1e-9; v += step) {
      const y = val(v);
      parts.push(horiz ? `<line x1="${y}" y1="${T}" x2="${y}" y2="${T + ph2}" stroke="#d9d9d9"/>` + T_(y, T + ph2 + fs * 1.3, vLabel(v), "middle", "#595959")
        : `<line x1="${L}" y1="${y}" x2="${L + pw}" y2="${y}" stroke="#d9d9d9"/>` + T_(L - fs * 0.4, y + fs * 0.35, vLabel(v), "end", "#595959"));
    }
    if (xy) for (let x = xmin; x <= xmax + 1e-9; x += xstep) parts.push(T_(xpos(x), T + ph2 + fs * 1.3, fmtNum(x), "middle", "#595959"));
    const reverse = att(path(catAx, "scaling", "orientation"), "val") === "maxMin";
    const band = (horiz ? ph2 : pw) / Math.max(1, nC);
    // the categories go up a bar chart from its foot (Office's way), across the others from the left
    const catMid = (i) => { const k = horiz ? (reverse ? i : nC - 1 - i) : (reverse ? nC - 1 - i : i); return (horiz ? T : L) + band * (k + 0.5); };
    if (!xy) cats.forEach((c, i) => {
      const mid = catMid(i);
      if (horiz) parts.push(T_(L - fs * 0.4, mid + fs * 0.35, c, "end", "#595959"));
      else if (tilt) parts.push(T_(mid, T + ph2 + fs * 0.9, c, "end", "#595959", fs, ` transform="rotate(-45 ${mid.toFixed(1)} ${(T + ph2 + fs * 0.9).toFixed(1)})"`));
      else parts.push(T_(mid, T + ph2 + fs * 1.3, c, "middle", "#595959"));
    });
    // bars
    const bars = series.filter((s) => s.type === "barChart");
    if (bars.length) {
      const stacked = stackedOf(bars[0]);
      const gap = num(kid(groups.find((g) => g.localName.startsWith("bar")), "gapWidth"), "val", 150) / 100;
      const gw = band / (1 + gap), bw = stacked ? gw : gw / bars.length;
      cats.forEach((_, i) => {
        const mid = catMid(i);
        bars.forEach((s, k) => {
          const [a, b2] = drawn.get(s)[i] || [NaN, NaN];
          if (isNaN(a) || isNaN(b2)) return;
          const p0 = val(a), p1 = val(b2), off = mid - gw / 2 + (stacked ? 0 : (horiz ? bars.length - 1 - k : k) * bw);
          const own = s.points.find((q) => q.idx === i), col = own && own.f && own.f.colour ? css(own.f.colour) : s.colour;
          parts.push(horiz ? `<rect x="${Math.min(p0, p1).toFixed(2)}" y="${off.toFixed(2)}" width="${Math.abs(p1 - p0).toFixed(2)}" height="${(bw * 0.96).toFixed(2)}" fill="${col}"/>`
            : `<rect x="${off.toFixed(2)}" y="${Math.min(p0, p1).toFixed(2)}" width="${(bw * 0.96).toFixed(2)}" height="${Math.abs(p1 - p0).toFixed(2)}" fill="${col}"/>`);
        });
      });
    }
    // areas (the last series drawn first, so the first is in front, as Office draws them unstacked)
    const areas = series.filter((s) => s.type === "areaChart");
    for (const s of (stackedOf(areas[0] || {}) ? areas : [...areas].reverse())) {
      const q = drawn.get(s), pts = q.map(([a, b2], i) => isNaN(b2) ? null : [catMid(i), val(b2), val(a)]).filter(Boolean);
      if (!pts.length) continue;
      parts.push(`<path d="M${pts.map((p2) => p2[0].toFixed(2) + " " + p2[1].toFixed(2)).join(" L")} L${[...pts].reverse().map((p2) => p2[0].toFixed(2) + " " + p2[2].toFixed(2)).join(" L")} Z" fill="${s.colour}" fill-opacity="${stackedOf(s) ? 1 : 0.85}"/>`);
    }
    // lines
    const sw = Math.max(2, fs / 5), mr = Math.max(2.5, fs / 4);
    for (const s of series.filter((q) => q.type === "lineChart")) {
      const pts = drawn.get(s).map(([, b2], i) => isNaN(b2) ? null : [catMid(i), val(b2)]).filter(Boolean);
      if (!pts.length) continue;
      if (!s.noLine) parts.push(`<polyline points="${pts.map((q) => q.map((x) => x.toFixed(2)).join(",")).join(" ")}" fill="none" stroke="${s.colour}" stroke-width="${sw}" stroke-linejoin="round"/>`);
      if (!s.noMarker) parts.push(pts.map((q) => `<circle cx="${q[0].toFixed(2)}" cy="${q[1].toFixed(2)}" r="${mr}" fill="${s.colour}"/>`).join(""));
    }
    // scatter and bubble
    const maxSize = Math.max(1, ...series.flatMap((s) => s.sizes.filter((v) => !isNaN(v))));
    for (const s of series.filter((q) => q.type === "scatterChart" || q.type === "bubbleChart")) {
      const xs = s.xs.length ? s.xs : s.ys.map((_, i) => i + 1);
      const pts = s.ys.map((y, i) => isNaN(y) || isNaN(xs[i]) ? null : [xpos(xs[i]), val(y), s.sizes[i]]).filter(Boolean);
      if (s.type === "bubbleChart") { parts.push(pts.map((q) => `<circle cx="${q[0].toFixed(2)}" cy="${q[1].toFixed(2)}" r="${(Math.sqrt((q[2] || 1) / maxSize) * Math.min(pw, ph2) * 0.12).toFixed(2)}" fill="${s.colour}" fill-opacity="0.85"/>`).join("")); continue; }
      const lineOn = !s.noLine && s.style !== "marker" && s.style !== "none";
      if (lineOn) {
        const smooth = /smooth/.test(s.style) && pts.length > 2;
        if (smooth) {
          let dd = `M${pts[0][0]} ${pts[0][1]}`;
          for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
            dd += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]} ${p2[1]}`;
          }
          parts.push(`<path d="${dd}" fill="none" stroke="${s.colour}" stroke-width="${sw}"/>`);
        } else parts.push(`<polyline points="${pts.map((q) => q[0].toFixed(2) + "," + q[1].toFixed(2)).join(" ")}" fill="none" stroke="${s.colour}" stroke-width="${sw}" stroke-linejoin="round"/>`);
      }
      if (!s.noMarker && /marker|Marker/.test(s.style || "lineMarker")) parts.push(pts.map((q) => `<circle cx="${q[0].toFixed(2)}" cy="${q[1].toFixed(2)}" r="${mr}" fill="${s.colour}"/>`).join(""));
    }
    // the axes
    const zero = Math.max(min, Math.min(max, 0));
    parts.push(horiz ? `<line x1="${val(zero)}" y1="${T}" x2="${val(zero)}" y2="${T + ph2}" stroke="#a6a6a6"/>`
      : `<line x1="${L}" y1="${val(zero)}" x2="${L + pw}" y2="${val(zero)}" stroke="#a6a6a6"/><line x1="${L}" y1="${T}" x2="${L}" y2="${T + ph2}" stroke="#a6a6a6"/>`);
    const items = series.map((s) => [s.name, s.colour]);
    if (sideLegend) legendItems(items, { x: w - rightW + legendFs * 0.5, y: T, w: rightW, h: ph2 });
    else if (legendOn) legendItems(items, { x: 0, y: legendPos === "t" ? top : h - legendFs * 0.7, w, h: footH });
    return svgOf(parts, w, h);
  };
  const svgOf = (parts, w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}" height="${h.toFixed(2)}" style="position:absolute;left:0;top:0;overflow:hidden">${parts.join("")}</svg>`;
  const niceStep = (raw) => { if (!(raw > 0)) return 1; const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  const fmtNum = (v) => String(+v.toFixed(2));

  // a part's background: the slide's, else its layout's, else its master's
  const backgroundOf = async (ctx) => {
    for (const [el, p] of [[ctx.slide, ctx.sp], [ctx.layout, ctx.lp], [ctx.master, ctx.mp]]) {
      const bg = path(el, "cSld", "bg");
      if (!bg) continue;
      const pr = kid(bg, "bgPr"), ref = kid(bg, "bgRef");
      let f = pr ? fillOf(fillIn(pr), ctx) : ref ? themeFill(ref, ctx) : null;
      if (!f) continue;
      if (f.blip) {
        const target = (await rels(p)).get(f.blip)?.target;
        const url = await mediaUrl(target);
        return url ? `background:url("${url}") center/cover no-repeat;` : "";
      }
      const cssBg = cssBackground(f);
      if (cssBg) return `background:${cssBg};`;
    }
    return "background:#fff;";
  };

  // --- the slides
  const slides = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const sp = slidePaths[i];
    const ctx = await chainOf(sp);
    slides.push({ path: sp, ctx, hidden: att(ctx.slide, "show") === "0" });
  }

  const slideCache = new Map();
  const slideHtml = async (i) => {
    if (slideCache.has(i)) return slideCache.get(i);
    const S = slides[i], ctx = S.ctx;
    const ident = (q) => q;
    const parts = [];
    const showMaster = att(ctx.slide, "showMasterSp") !== "0" && att(ctx.layout, "showMasterSp") !== "0";
    const draw = async (tree, level, relsPath) => {
      if (!tree) return;
      const relsMap = await rels(relsPath);
      for (const c of kids(path(tree, "cSld", "spTree"))) {
        if (c.localName === "nvGrpSpPr" || c.localName === "grpSpPr") continue;
        if (level !== "slide") {
          // the layout's and master's placeholders are only patterns for the slide's; their other shapes are drawn
          const ph = phOf(c);
          if (ph) continue;
          if (c.localName === "AlternateContent" && [...c.querySelectorAll("*")].some((e) => e.localName === "ph")) continue;
        }
        // (a shape that can't be read is left out, not the whole slide)
        try { parts.push(await shapeHtml(c, ctx, ident, { level, relsMap, slideNo: i + 1 })); }
        catch (e) { console.warn("Ross Reader: a shape on slide " + (i + 1) + " couldn't be drawn:", e); }
      }
    };
    if (showMaster) await draw(ctx.master, "master", ctx.mp);
    await draw(ctx.layout, "layout", ctx.lp);
    await draw(ctx.slide, "slide", ctx.sp);
    const html = `<div class="rrslide" style="position:relative;overflow:hidden;width:${W.toFixed(2)}px;height:${H.toFixed(2)}px;${await backgroundOf(ctx)}` +
      `font-family:${esc(fontStack(ctx.theme.minor))};color:#000;line-height:1.2;-webkit-text-size-adjust:none;text-size-adjust:none">${parts.join("")}</div>`;
    slideCache.set(i, html);
    return html;
  };

  // the notes, and each slide's plain text
  const notesOf = async (i) => {
    const np = await relOfType(slides[i].path, "notesSlide");
    const nd = await doc(np);
    if (!nd) return "";
    for (const sp of [...nd.querySelectorAll("*")].filter((e) => e.localName === "sp")) {
      const ph = phOf(sp);
      if (ph && phType(ph) === "body") return kids(kid(sp, "txBody"), "p").map((p) => [...p.querySelectorAll("*")].filter((e) => e.localName === "t").map((e) => e.textContent).join("")).join("\n").trim();
    }
    return "";
  };
  const textOf = (i) => {
    const t = [];
    for (const p of [...slides[i].ctx.slide.querySelectorAll("*")].filter((e) => e.localName === "p" && e.namespaceURI && e.namespaceURI.includes("drawingml"))) {
      const s = [...p.querySelectorAll("*")].filter((e) => e.localName === "t").map((e) => e.textContent).join("");
      if (s.trim()) t.push(s);
    }
    return t.join("\n");
  };

  // a slide as one picture (for Present, the shelf's cover): its HTML in an SVG, the pictures and fonts put inside
  const fontData = new Map();
  const fontFace = async (fam) => {
    if (fontData.has(fam)) return fontData.get(fam);
    const base = FONT_FILES[fam];
    let out = "";
    if (base) {
      for (const [w, st] of [[400, "normal"], [700, "normal"], [400, "italic"], [700, "italic"]]) {
        try {
          const r = await fetch(new URL(`../fonts/${base}-latin-${w}-${st}.woff2`, import.meta.url));
          if (!r.ok) continue;
          const b = new Uint8Array(await r.arrayBuffer());
          let s = ""; for (let k = 0; k < b.length; k += 0x8000) s += String.fromCharCode.apply(null, b.subarray(k, k + 0x8000));
          out += `@font-face{font-family:"${fam}";src:url(data:font/woff2;base64,${btoa(s)}) format("woff2");font-weight:${w};font-style:${st}}`;
        } catch (e) { /* without it */ }
      }
    }
    fontData.set(fam, out);
    return out;
  };
  const slideSvg = async (i, tw, th) => {
    let html = await slideHtml(i);
    // the pictures as data: URLs (a picture drawn from an SVG can't reach object URLs)
    const used = [...new Set([...html.matchAll(/blob:[^"')\s]+/g)].map((m) => m[0]))];
    for (const u of used) { const d = await dataUrlOf(u); html = html.split(u).join(d); }
    let faces = "";
    for (const fam of Object.keys(FONT_FILES)) if (html.includes(`"${fam}"`)) faces += await fontFace(fam);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${tw}" height="${th}" viewBox="0 0 ${W.toFixed(2)} ${H.toFixed(2)}">` +
      `<foreignObject x="0" y="0" width="${W.toFixed(2)}" height="${H.toFixed(2)}"><div xmlns="${XH}" style="margin:0"><style>${faces} p{margin:0}</style>${toXhtml(html)}</div></foreignObject></svg>`;
  };
  // HTML as XHTML (an SVG is XML: <br>, <img>, <col> closed; & left as entities)
  const toXhtml = (html) => {
    const t = document.createElement("template");
    t.innerHTML = html;
    return [...t.content.childNodes].map((nd) => new XMLSerializer().serializeToString(nd)).join("");
  };
  const imageOf = async (i, tw, th) => {
    const svg = await slideSvg(i, Math.max(1, Math.round(tw)), Math.max(1, Math.round(th)));
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      img.decoding = "sync";
      img.src = url;
      await img.decode();
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  };

  const deck = {
    title: title || name.replace(/\.pptx$/i, ""), author, width: W, height: H, count: slides.length,
    hidden: (i) => slides[i].hidden,
    html: slideHtml,
    async slide(i) {
      const holder = document.createElement("div");
      holder.innerHTML = await slideHtml(i);
      return holder.firstElementChild;
    },
    notes: notesOf, text: textOf, image: imageOf,
    // the first slide, small, for the shelf: an SVG picture of it (a page can't read back a picture drawn from HTML,
    // so this isn't turned into a JPEG), its pictures made small inside it
    async cover(w = 300) {
      if (!slides.length) return null;
      const h = Math.round(w * H / W);
      let html = await slideHtml(0);
      const used = [...new Set([...html.matchAll(/blob:[^"')\s]+/g)].map((m) => m[0]))];
      for (const u of used) {
        const m = [...media.values()].find((x) => x.url === u);
        let small = "";
        try {
          const bmp = await createImageBitmap(m.blob);
          const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
          c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
          small = c.toDataURL(m.type === "image/png" || m.type === "image/gif" ? "image/png" : "image/jpeg", 0.8);
        } catch (e) { small = ""; }
        html = html.split(u).join(small);
      }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${W.toFixed(2)} ${H.toFixed(2)}">` +
        `<foreignObject x="0" y="0" width="${W.toFixed(2)}" height="${H.toFixed(2)}"><div xmlns="${XH}" style="margin:0"><style>p{margin:0}</style>${toXhtml(html)}</div></foreignObject></svg>`;
      return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    },
    // the slides as pdf.js gives a PDF's pages, so present.js can show them: getPage(k), getViewport, render
    pdfLike(all = false) {
      const order = slides.map((s, i) => (all || !s.hidden ? i : -1)).filter((i) => i >= 0);
      return {
        numPages: order.length, order,
        async getPage(k) {
          const i = order[k - 1];
          return {
            getViewport: ({ scale = 1 } = {}) => ({ width: W * scale, height: H * scale, scale }),
            render({ canvasContext: g, viewport }) {
              let cancelled = false;
              const promise = (async () => {
                const img = await imageOf(i, viewport.width, viewport.height);
                if (cancelled) throw new Error("cancelled");
                g.drawImage(img, 0, 0, viewport.width, viewport.height);
              })();
              return { promise, cancel() { cancelled = true; } };
            },
            cleanup() {},
          };
        },
        destroy() {},
      };
    },
    close() { for (const u of urls) URL.revokeObjectURL(u); urls.length = 0; slideCache.clear(); },
  };
  return deck;
}
