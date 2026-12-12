import { useCallback, useEffect, useMemo, useState } from "react";
import { activeProfile, customFrom, loadSettings, parseSettings, profileProblems, saveSettings, THRESHOLD_KEY, thresholdFingerprint, toLimits,
  type ProfileId, type Threshold, type ThresholdSettings } from "../domain/thresholds";

// M21: the App's active threshold profile, persisted in localStorage and kept in step across tabs
// (a change in one tab is picked up by the others through the `storage` event).
export function useThresholds() {
  const [{ settings, warning }, setState] = useState(() => loadSettings());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === THRESHOLD_KEY) setState(parseSettings(e.newValue)); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const commit = useCallback((next: ThresholdSettings) => {
    setError(saveSettings(next) ?? null);
    setState({ settings: next });
  }, []);

  const profile = useMemo(() => activeProfile(settings), [settings]);
  const limits = useMemo(() => toLimits(profile.thresholds), [profile]);
  const fingerprint = useMemo(() => thresholdFingerprint(profile), [profile]);

  return {
    settings, profile, limits, fingerprint, warning: error ?? warning,
    selectProfile: (id: ProfileId) => commit({ ...settings, profile: id, custom: id === "custom" && !settings.custom ? customFrom(profile.thresholds).thresholds : settings.custom }),
    // Returns the validation problems; saves only a valid profile.
    saveCustom: (ts: Threshold[]): string[] => {
      const problems = profileProblems(ts);
      if (!problems.length) commit({ profile: "custom", custom: ts.map((t) => ({ ...t, origin: "user" as const })) });
      return problems;
    },
    resetCustom: (from: ProfileId = "prototype") => commit({ profile: "custom", custom: customFrom(activeProfile({ profile: from, custom: null }).thresholds).thresholds }),
  };
}
export type ThresholdState = ReturnType<typeof useThresholds>;
