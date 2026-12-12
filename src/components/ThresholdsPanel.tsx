import { useEffect, useId, useState } from "react";
import { PARAMETER, PROFILES, profileProblems, type ProfileId, type Threshold } from "../domain/thresholds";
import type { ThresholdState } from "./useThresholds";
import "./stressTests.css";

// M21: choose the threshold profile and edit the Custom one. Thresholds classify readings and stress-test results;
// they never change the simulated physics.
const ORIGIN_LABEL = { standard: "Standard", prototype: "Prototype", user: "User" } as const;
const fmt = (v: number | [number, number]) => (Array.isArray(v) ? `${v[0]} – ${v[1]}` : String(v));
const dirText = (t: Threshold) => (t.direction === "low" ? "below" : t.direction === "high" ? "above" : "outside");

export function ThresholdsPanel({ thresholds }: { thresholds: ThresholdState }) {
  const { settings, profile, fingerprint, warning, selectProfile, saveCustom, resetCustom } = thresholds;
  const [draft, setDraft] = useState<Threshold[]>(profile.thresholds);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const id = useId();
  useEffect(() => { setDraft(profile.thresholds); setProblems([]); }, [profile]);
  const editing = settings.profile === "custom";
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(profile.thresholds);

  const setValue = (k: number, field: "caution" | "unsafe", index: 0 | 1 | null, raw: string) => {
    const v = raw.trim() === "" ? NaN : Number(raw);
    setSaved(false);
    setDraft((ts) => ts.map((t, i) => {
      if (i !== k) return t;
      const cur = t[field];
      return { ...t, [field]: index === null || !Array.isArray(cur) ? v : (index === 0 ? [v, cur[1]] : [cur[0], v]) };
    }));
  };
  const input = (k: number, t: Threshold, field: "caution" | "unsafe", index: 0 | 1 | null) => {
    const value = index === null ? t[field] as number : (t[field] as [number, number])[index];
    const spec = PARAMETER[t.key];
    return <input type="number" inputMode="decimal" step={spec.step} min={spec.min} max={spec.max} value={Number.isFinite(value) ? value : ""}
      aria-label={`${t.label} ${field}${index === null ? "" : index === 0 ? " low" : " high"} (${t.unit})`}
      onChange={(e) => setValue(k, field, index, e.target.value)} />;
  };
  const cell = (k: number, t: Threshold, field: "caution" | "unsafe") => !editing ? fmt(t[field])
    : Array.isArray(t[field]) ? <>{input(k, t, field, 0)} – {input(k, t, field, 1)}</> : input(k, t, field, null);

  return <section className="m21-thresholds" aria-labelledby={`${id}-h`}>
    <h2 id={`${id}-h`}>Safety thresholds</h2>
    <p className="hint">Limits used to classify readings in Life support and Mission, and to judge stress tests. They do not change the simulation or the crew-health model.
      A standard value is a reference point for comparison, not a certification of the design.</p>
    <div className="m21-profiles" role="radiogroup" aria-label="Threshold profile">
      {(["prototype", "nasa", "custom"] as ProfileId[]).map((p) => <button key={p} role="radio" aria-checked={settings.profile === p}
        className={`btn small${settings.profile === p ? " primary" : ""}`} onClick={() => selectProfile(p)}>
        {p === "custom" ? "Custom" : PROFILES[p].label}</button>)}
    </div>
    <p className="hint">{profile.description} <span title="Profile fingerprint, recorded in stress-test results">({fingerprint})</span></p>
    {warning && <p className="m21-errors" role="alert">{warning}</p>}
    <ul className="m21-list">{draft.map((t, k) => <li key={t.key}>
      <div className="m21-head"><strong>{t.label}</strong> <span className={`origin ${t.origin}`}>{ORIGIN_LABEL[t.origin]}</span></div>
      <div className="m21-values">
        <span>Caution {cell(k, t, "caution")}</span><span>Unsafe {cell(k, t, "unsafe")}</span>
        <span className="m21-ref">{t.unit} · flags values {dirText(t)} the limit{t.averagingS ? ` · ${t.averagingS / 60}-min average` : ""}</span>
      </div>
      {t.reference && <p className="m21-ref">{t.reference}</p>}{t.note && <p className="m21-ref">{t.note}</p>}
    </li>)}</ul>
    {editing && <div>
      <button className="btn small primary" disabled={!dirty} onClick={() => { const p = saveCustom(draft); setProblems(p); setSaved(!p.length); }}>Save custom limits</button>{" "}
      <button className="btn small" disabled={!dirty} onClick={() => { setDraft(profile.thresholds); setProblems([]); }}>Discard edits</button>{" "}
      <button className="btn small" onClick={() => resetCustom("prototype")}>Reset from prototype</button>{" "}
      <button className="btn small" onClick={() => resetCustom("nasa")}>Reset from NASA reference</button>
      {dirty && !problems.length && profileProblems(draft).length > 0 && <p className="hint">Unsaved edits have problems; saving will list them.</p>}
      {problems.length > 0 && <ul className="m21-errors" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {saved && !dirty && <p className="hint" role="status">Custom limits saved in this browser.</p>}
    </div>}
  </section>;
}
