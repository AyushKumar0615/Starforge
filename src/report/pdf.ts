import type { AuditReport, Block } from "./auditReport";

// OFFLINE PDF WRITER (M22, pure, no dependency). Lays out the report model on A4 pages with the PDF base-14
// fonts Helvetica and Helvetica-Bold (WinAnsi encoding, built into every PDF reader, so nothing is embedded or
// downloaded). Supports headings, paragraphs, notes, key-value lists, bullet lists and tables with wrapped cells,
// header rows repeated after a page break, and "Page i of N" footers. Same model → identical bytes.

const PAGE = { w: 595.28, h: 841.89, margin: 46, footer: 28 };
const SIZE = { title: 20, subtitle: 11, h2: 13, body: 9, table: 8, footer: 7.5 };
const LEAD = 1.3; // line height / font size

// Helvetica glyph widths (1/1000 em) for ASCII 32–126 (Adobe font metrics); other WinAnsi glyphs use a table
// or an average. Bold is about 5–10 % wider: widths are scaled, so wrapping stays conservative.
const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const EXTRA: Record<number, number> = { 0x96: 556, 0x97: 1000, 0xb0: 400, 0xb2: 333, 0xb3: 333, 0xb7: 278, 0xd7: 584, 0x92: 222, 0x93: 333, 0x94: 333, 0x85: 1000 };
const width = (s: string, size: number, bold = false) => { let w = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); w += c >= 32 && c <= 126 ? HW[c - 32] : EXTRA[c] ?? 556; } return (w / 1000) * size * (bold ? 1.08 : 1); };

// Unicode → WinAnsi (the encoding of the base fonts). Characters without a WinAnsi glyph get a readable stand-in.
const MAP: Record<string, string> = { "–": "\x96", "—": "\x97", "’": "\x92", "‘": "'", "“": "\x93", "”": "\x94", "…": "\x85", "≤": "<=", "≥": ">=", "→": "->", "←": "<-", "≈": "~", "✕": "x", "✓": "OK", "−": "-", "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9", "•": "\xb7", " ": " " };
export function toWinAnsi(s: string): string {
  let out = "";
  for (const ch of s) {
    if (MAP[ch] !== undefined) { out += MAP[ch]; continue; }
    const c = ch.codePointAt(0)!;
    out += (c >= 32 && c <= 126) || (c >= 0xa0 && c <= 0xff) ? ch : "?";
  }
  return out;
}
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

// Greedy word wrap to a width; long words are split.
export function wrap(text: string, maxW: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const para of toWinAnsi(text).split("\n")) {
    let line = "";
    for (const word of para.split(/ +/)) {
      let w = word;
      while (width(w, size, bold) > maxW && w.length > 1) { // split a word longer than the line
        let k = w.length - 1;
        while (k > 1 && width(w.slice(0, k), size, bold) > maxW) k--;
        if (line) { lines.push(line); line = ""; }
        lines.push(w.slice(0, k)); w = w.slice(k);
      }
      const t = line ? `${line} ${w}` : w;
      if (width(t, size, bold) <= maxW) line = t; else { lines.push(line); line = w; }
    }
    lines.push(line);
  }
  return lines;
}

type Op = string; // PDF content-stream operators for one page
class Layout {
  pages: Op[][] = [];
  y = 0;
  private get page() { return this.pages[this.pages.length - 1]; }
  readonly x0 = PAGE.margin; readonly x1 = PAGE.w - PAGE.margin; readonly bottom = PAGE.margin + PAGE.footer;
  constructor() { this.newPage(); }
  newPage() { this.pages.push([]); this.y = PAGE.h - PAGE.margin; }
  ensure(h: number) { if (this.y - h < this.bottom) this.newPage(); }
  text(x: number, y: number, s: string, size: number, bold = false, grey = false) {
    this.page.push(`BT ${grey ? "0.35 0.38 0.45 rg " : "0.08 0.1 0.15 rg "}/${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(s)}) Tj ET`);
  }
  rect(x: number, y: number, w: number, h: number, fill: string) { this.page.push(`${fill} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); }
  stroke(x: number, y: number, w: number, h: number, fill: string, lw: number) { this.page.push(`${fill} rg 0.35 0.38 0.45 RG ${lw} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B`); }
  line(xa: number, ya: number, xb: number, yb: number) { this.page.push(`0.75 0.78 0.84 RG 0.5 w ${xa.toFixed(2)} ${ya.toFixed(2)} m ${xb.toFixed(2)} ${yb.toFixed(2)} l S`); }
  paragraph(s: string, size = SIZE.body, bold = false, indent = 0, grey = false) {
    for (const ln of wrap(s, this.x1 - this.x0 - indent, size, bold)) { this.ensure(size * LEAD); this.y -= size * LEAD; this.text(this.x0 + indent, this.y, ln, size, bold, grey); }
  }
  table(columns: string[], rows: string[][], weights: number[] | undefined, align: ("l" | "r")[] | undefined, size = SIZE.table, header = true) {
    const total = this.x1 - this.x0, ws = weights ?? columns.map(() => 1), sum = ws.reduce((a, b) => a + b, 0), cw = ws.map((w) => (w / sum) * total), pad = 3, lh = size * LEAD;
    const cells = (r: string[], bold: boolean) => r.map((c, i) => wrap(c, cw[i] - 2 * pad, size, bold));
    const rowH = (cs: string[][]) => Math.max(...cs.map((c) => c.length)) * lh + 2 * pad;
    const draw = (cs: string[][], bold: boolean, shade: string | null) => {
      const h = rowH(cs), top = this.y;
      if (shade) this.rect(this.x0, top - h, total, h, shade);
      let x = this.x0;
      cs.forEach((lines, i) => {
        lines.forEach((ln, k) => { const tx = align?.[i] === "r" ? x + cw[i] - pad - width(ln, size, bold) : x + pad; this.text(tx, top - pad - (k + 1) * lh + size * 0.25, ln, size, bold); });
        x += cw[i];
      });
      this.line(this.x0, top - h, this.x1, top - h);
      this.y = top - h;
    };
    const head = header ? cells(columns, true) : null;
    const startPage = () => { if (head) draw(head, true, "0.9 0.92 0.96"); };
    this.ensure((head ? rowH(head) : 0) + lh * 2 + 2 * pad);
    this.line(this.x0, this.y, this.x1, this.y);
    startPage();
    rows.forEach((r, i) => {
      const cs = cells(r, false), h = rowH(cs);
      if (this.y - h < this.bottom) { this.newPage(); this.line(this.x0, this.y, this.x1, this.y); startPage(); }
      draw(cs, false, i % 2 ? "0.97 0.975 0.985" : null);
    });
    this.y -= 4;
  }
}

function block(L: Layout, b: Block) {
  switch (b.kind) {
    case "p": L.ensure(SIZE.body * LEAD * 4); L.paragraph(b.text); L.y -= 3; break; // keep a short label with what follows
    case "note": {
      const lines = wrap(b.text, L.x1 - L.x0 - 12, SIZE.body), h = lines.length * SIZE.body * LEAD + 8;
      L.ensure(h); L.rect(L.x0, L.y - h, L.x1 - L.x0, h, b.tone === "warning" ? "1 0.95 0.85" : "0.92 0.95 1");
      lines.forEach((ln, i) => L.text(L.x0 + 6, L.y - 4 - (i + 1) * SIZE.body * LEAD + 2, ln, SIZE.body));
      L.y -= h + 5; break;
    }
    case "list": for (const it of b.items) L.paragraph(`\xb7 ${it}`, SIZE.body, false, 6); L.y -= 3; break;
    case "kv": L.table(["", ""], b.rows.map(([k, v]) => [k, v]), [2, 5], undefined, SIZE.body, false); break;
    case "table": L.table(b.columns, b.rows, b.widths, b.align); break;
    case "plan": { // M23: vector plan, scaled to the text width and at most 230 pt tall; PDF y grows upwards
      const k = Math.min((L.x1 - L.x0) / b.width, 230 / b.length), h = b.length * k;
      L.ensure(h + 30); L.paragraph(toWinAnsi(b.caption), SIZE.table, false); // caption stays with its drawing
      const top = L.y - 2, X = (x: number) => L.x0 + x * k, Y = (y: number) => top - y * k;
      const fill = { unsafe: "0.96 0.7 0.7", caution: "1 0.88 0.6", nominal: "0.88 0.9 0.93" } as const;
      L.stroke(L.x0, top - h, b.width * k, h, "0.97 0.975 0.985", 1);
      for (const r of b.rooms) {
        L.stroke(X(r.x), Y(r.y + r.h), r.w * k, r.h * k, fill[r.risk], 0.5);
        let t = toWinAnsi(r.label); while (t.length > 1 && width(t, 6) > r.w * k - 4) t = t.slice(0, -1);
        if (r.w * k > 14 && r.h * k > 9) L.text(X(r.x) + 2, Y(r.y) - 8, t, 6);
      }
      for (const e of b.exits) L.rect(X(e.x), Y(e.y + e.h), Math.max(e.w * k, 2), Math.max(e.h * k, 2), "0.2 0.65 0.35");
      L.y = top - h - 10; break;
    }
  }
}

export function reportPdf(r: AuditReport): Uint8Array {
  const L = new Layout();
  L.y -= SIZE.title; L.text(L.x0, L.y, toWinAnsi(r.title), SIZE.title, true);
  L.y -= SIZE.subtitle * 1.8; L.text(L.x0, L.y, toWinAnsi(r.subtitle), SIZE.subtitle, false, true);
  L.y -= 8;
  L.table(["", ""], r.meta, [2, 5], undefined, SIZE.body, false);
  for (const s of r.sections) {
    L.ensure(SIZE.h2 * 3); L.y -= SIZE.h2 * 1.6; L.text(L.x0, L.y, toWinAnsi(s.title), SIZE.h2, true); L.y -= 4;
    for (const b of s.blocks) block(L, b);
  }
  // Footers need the page count, so they are added once every page exists.
  const N = L.pages.length, foot = toWinAnsi(r.footer);
  L.pages.forEach((ops, i) => {
    const pg = `Page ${i + 1} of ${N}`;
    ops.push(`BT 0.35 0.38 0.45 rg /F1 ${SIZE.footer} Tf ${PAGE.margin} ${PAGE.margin - 10} Td (${esc(foot.length > 110 ? foot.slice(0, 107) + "..." : foot)}) Tj ET`);
    ops.push(`BT 0.35 0.38 0.45 rg /F1 ${SIZE.footer} Tf ${(PAGE.w - PAGE.margin - width(pg, SIZE.footer)).toFixed(2)} ${PAGE.margin - 10} Td (${pg}) Tj ET`);
  });
  return serialise(L.pages, toWinAnsi(r.title));
}

// PDF 1.4 file: catalog, page tree, two base fonts, one page + content stream per page, info, xref, trailer.
function serialise(pages: Op[][], title: string): Uint8Array {
  const objs: string[] = [];
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const first = 5; // object numbers: 1 catalog, 2 pages, 3–4 fonts, then page/content pairs, then info
  const kids = pages.map((_, i) => `${first + 2 * i} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, font("Helvetica"), font("Helvetica-Bold"));
  pages.forEach((ops, i) => {
    const content = ops.join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${first + 2 * i + 1} 0 R >>`);
    objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  objs.push(`<< /Title (${esc(title)}) /Producer (ORBITAL) >>`);
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff; // every character is ≤ 0xFF (WinAnsi)
  return bytes;
}
