// The 2D plan as a standalone SVG for the printable report: a clone of the plan already on screen, with
// the computed paint of each element written inline (the app's stylesheet does not travel with it).
// Returns null when the plan is not rendered (for example while the 3D view is shown).
const PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-opacity", "opacity", "font-family", "font-size", "font-weight", "display", "visibility"];

export function planSnapshot(doc: Document = document): string | null {
  const svg = doc.querySelector<SVGSVGElement>("svg.canvas");
  if (!svg || !svg.getBoundingClientRect().width) return null;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const src = [svg, ...svg.querySelectorAll("*")], dst = [clone, ...clone.querySelectorAll("*")];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const out = dst[i] as SVGElement;
    out.removeAttribute("class");
    for (const k of ["tabindex", "role", "aria-pressed"]) out.removeAttribute(k);
    out.setAttribute("style", PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(";"));
  });
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", "900");
  clone.removeAttribute("height");
  return new XMLSerializer().serializeToString(clone);
}
