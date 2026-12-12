import { useEffect, useRef } from "react";
import { Icon } from "./icons";
import { WORKSPACE_GROUPS, WORKSPACES, type Workspace } from "./workspaces";

type Props = {
  active: Workspace;
  open: boolean;                                  // drawer state on narrow screens
  alerts: Partial<Record<Workspace, string>>;      // workspace → why it needs attention
  onGo: (w: Workspace) => void;
  onPalette: () => void;
  onClose: () => void;                             // closes the drawer (Esc)
};

/** Grouped workspace navigation: full at ≥1280 px, an icon rail below, a drawer below 768 px. */
export function Sidebar({ active, open, alerts, onGo, onPalette, onClose }: Props) {
  const ref = useRef<HTMLElement>(null);
  // As a drawer: focus moves into it when opened; Esc closes it and returns focus to the menu button.
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLElement>('[aria-current="page"], .nav-item')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); document.querySelector<HTMLElement>(".nav-toggle")?.focus(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <nav ref={ref} className={`sidebar${open ? " open" : ""}`} aria-label="Workspaces" id="sidebar">
      {WORKSPACE_GROUPS.map((g) => (
        <div key={g} className="nav-group" role="group" aria-labelledby={`nav-${g}`}>
          <div className="nav-group-label" id={`nav-${g}`}>{g}</div>
          {WORKSPACES.filter((w) => w.group === g).map((w) => (
            <button key={w.id} className="nav-item" aria-current={active === w.id ? "page" : undefined} title={`${w.label} — ${w.hint}`} onClick={() => onGo(w.id)}>
              <span className="nav-icon"><Icon name={w.icon} /></span>
              <span className="nav-label">{w.label}</span>
              {alerts[w.id] && <span className="nav-badge nav-alert" role="img" aria-label={`Needs attention: ${alerts[w.id]}`} title={alerts[w.id]} />}
            </button>
          ))}
        </div>
      ))}
      <div className="nav-foot">
        <button className="nav-item" onClick={onPalette} title="Search rooms, findings and commands (⌘K / Ctrl+K)">
          <span className="nav-icon"><Icon name="search" /></span><span className="nav-label">Search & commands</span>
          <span className="nav-badge"><kbd className="kbd">⌘K</kbd></span>
        </button>
      </div>
    </nav>
  );
}
