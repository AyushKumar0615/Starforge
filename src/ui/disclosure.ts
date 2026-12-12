// Progressive disclosure: long explanation text is folded to its first words by default.
// The folded line reads like a link ("▸ first words…"); click it, or press Enter/Space,
// to show the whole text, and again to fold it. Nothing is removed from the page, so
// screen readers, search and tests still see the full text.
//
// It works on the rendered page rather than inside each panel, so every panel (current
// and future) gets the same behaviour without being rewritten: any element that matches
// FOLD_SELECTOR and holds more than MIN_CHARS characters is folded.

/** Explanation-style text: hints, notes, "why" lines, intros and plain paragraphs in panels and dialogs. */
export const FOLD_SELECTOR = [
  ".hint", ".status-sub", ".bar-note", ".rec-why", ".finding-why", ".view3d-note", ".verdict",
  ".mc-notes", ".m26-notes", ".m27-notes", ".di-notes", ".di-explain", ".stress-notes",
  ".guide-sub", ".guide-lead", ".guide-text", ".compare-hint", ".workflow-summary-text", ".palette-hint", ".explain-source",
  ".panel p", ".right-col p", ".mission-control p", "[role=dialog] p", "dialog p", ".fold",
].join(",");

/** Never fold these (or anything inside them). */
const SKIP_SELECTOR = "[data-no-fold],[role=alert],pre,code,table,input,textarea,select,.status-badge,.hud-text";

/** Text shorter than this already fits on a line or two: leave it alone. */
export const MIN_CHARS = 60;

const opened = new WeakSet<Element>();
let installed = false;

export function shouldFold(el: Element): boolean {
  if (el.closest(SKIP_SELECTOR)) return false;
  // <details> already opens and closes on its own.
  if (el.tagName === "DETAILS" || el.querySelector("details,summary")) return false;
  // Text that carries its own button or link stays whole, so the control is never hidden.
  if (el.querySelector("a[href],button,input,select,textarea")) return false;
  // A fold inside another fold would hide the outer one's first words; fold the outermost only.
  const outer = el.parentElement?.closest(FOLD_SELECTOR);
  if (outer && shouldFoldText(outer)) return false;
  return shouldFoldText(el);
}

function shouldFoldText(el: Element): boolean {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim().length > MIN_CHARS;
}

function apply(el: HTMLElement) {
  const fold = shouldFold(el);
  if (!fold) {
    if (el.classList.contains("sf-fold")) {
      el.classList.remove("sf-fold", "sf-open", "sf-fits");
      if (el.dataset.sfOwnTitle) { el.removeAttribute("title"); delete el.dataset.sfOwnTitle; }
      el.removeAttribute("aria-expanded");
      if (el.dataset.sfOwnRole) { el.removeAttribute("role"); el.removeAttribute("tabindex"); delete el.dataset.sfOwnRole; }
    }
    return;
  }
  const open = opened.has(el);
  if (!el.classList.contains("sf-fold")) el.classList.add("sf-fold");
  if (el.classList.contains("sf-open") !== open) el.classList.toggle("sf-open", open);
  if (!el.classList.contains("sf-fits") && el.getAttribute("aria-expanded") !== String(open)) el.setAttribute("aria-expanded", String(open));
  if (!el.hasAttribute("role") && !el.classList.contains("sf-fits")) { el.setAttribute("role", "button"); el.setAttribute("tabindex", "0"); el.dataset.sfOwnRole = "1"; }
  // Text that already fits on its one line has nothing to reveal: show it plainly. Measured only
  // while it is on screen (a hidden panel has no size), and re-measured on later scans.
  if (!open && el.getClientRects().length > 0) {
    const fits = el.scrollHeight <= el.clientHeight + 1;
    if (el.classList.contains("sf-fits") !== fits) el.classList.toggle("sf-fits", fits);
    if (!fits && !el.title) { el.title = "Click to show more"; el.dataset.sfOwnTitle = "1"; }
    else if (fits && el.dataset.sfOwnTitle) { el.removeAttribute("title"); delete el.dataset.sfOwnTitle; }
    if (el.dataset.sfOwnRole) {
      if (fits && el.hasAttribute("tabindex")) { el.removeAttribute("tabindex"); el.removeAttribute("role"); el.removeAttribute("aria-expanded"); }
      else if (!fits && !el.hasAttribute("tabindex")) { el.setAttribute("tabindex", "0"); el.setAttribute("role", "button"); el.setAttribute("aria-expanded", "false"); }
    }
  }
}

export function scan(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>(FOLD_SELECTOR).forEach(apply);
}

function toggle(el: HTMLElement) {
  if (opened.has(el)) opened.delete(el); else opened.add(el);
  apply(el);
}

const INTERACTIVE = "a,button,input,select,textarea,label,summary,[contenteditable=true]";

export function installDisclosure(doc: Document = document) {
  if (installed) return;
  installed = true;
  doc.addEventListener("click", (e) => {
    const t = e.target as Element | null;
    if (!t) return;
    const el = t.closest<HTMLElement>(".sf-fold:not(.sf-fits)");
    if (!el) return;
    // A real control inside the text keeps its own click.
    const ctl = t.closest(INTERACTIVE);
    if (ctl && el.contains(ctl)) return;
    // Selecting text in an opened note should not fold it again.
    if (opened.has(el) && (doc.getSelection()?.toString() ?? "") !== "") return;
    toggle(el);
  });
  doc.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = e.target as HTMLElement | null;
    if (!el?.classList?.contains("sf-fold") || el.classList.contains("sf-fits")) return;
    e.preventDefault();
    toggle(el);
  });
  // Panels render, re-render and swap content all the time: re-check shortly after changes,
  // at most a few times per second (some readouts update every frame).
  let timer: number | null = null;
  const schedule = () => {
    if (timer !== null) return;
    timer = window.setTimeout(() => { timer = null; scan(doc); }, 150);
  };
  new MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "open", "style"] });
  window.addEventListener("resize", schedule);
  scan(doc);
}
