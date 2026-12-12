// Browser-only output helpers for reports (M22). No libraries: a Blob download, and printing through a hidden
// iframe so the browser's own print dialog can "Save as PDF" (real text, the system's Unicode fonts, and
// tagged structure in Chromium-based browsers).

export function downloadText(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Prints a complete HTML document. Resolves false if the browser blocked printing (then the caller offers the
// HTML file instead, which prints the same from any browser).
export function printHtml(html: string): Promise<boolean> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.title = "Report print preview";
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    let done = false;
    const finish = (ok: boolean) => { if (done) return; done = true; resolve(ok); setTimeout(() => frame.remove(), 60_000); };
    frame.onload = () => {
      const w = frame.contentWindow;
      if (!w) { finish(false); return; }
      w.addEventListener("afterprint", () => { finish(true); frame.remove(); });
      try { w.focus(); w.print(); finish(true); } catch { finish(false); }
    };
    frame.srcdoc = html;
    document.body.append(frame);
  });
}

export function reportFileName(layoutName: string, ext: "md" | "html", now = new Date()): string {
  const slug = layoutName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "layout";
  return `habiterra-audit-${slug}-${now.toISOString().slice(0, 10)}.${ext}`;
}
