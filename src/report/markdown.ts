import type { AuditReport, Block } from "./auditReport";

// MARKDOWN RENDERER (M22, pure): the report model as GitHub-flavoured Markdown.
const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

function block(b: Block): string {
  switch (b.kind) {
    case "p": return b.text;
    case "note": return `> **${b.tone === "warning" ? "Note" : "Info"}:** ${b.text}`;
    case "list": return b.items.map((i) => `- ${i}`).join("\n");
    case "plan": return `_${b.caption} (drawing in the PDF version)_`;
    case "kv": return ["| | |", "|---|---|", ...b.rows.map(([k, v]) => `| **${cell(k)}** | ${cell(v)} |`)].join("\n");
    case "table": {
      const al = (i: number) => (b.align?.[i] === "r" ? "---:" : "---");
      return [`| ${b.columns.map(cell).join(" | ")} |`, `|${b.columns.map((_, i) => al(i)).join("|")}|`, ...b.rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
    }
  }
}

export function reportMarkdown(r: AuditReport): string {
  const out = [`# ${r.title}`, "", `_${r.subtitle}_`, "", ...r.meta.map(([k, v]) => `- **${k}:** ${v}`), ""];
  for (const s of r.sections) { out.push(`## ${s.title}`, ""); for (const b of s.blocks) out.push(block(b), ""); }
  out.push("---", "", `_${r.footer}_`, "");
  return out.join("\n");
}
