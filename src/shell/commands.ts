// Command palette registry (docs/EXPERIENCE_2_PLAN.md §8). Commands only call handlers that already exist in
// the application; a command that cannot run now says why instead of running.
export type Command = {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  hint?: string;           // shown on the right, e.g. a shortcut or the room's storey
  disabled?: string;       // reason the command cannot run now
  run: () => void;
};

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Every query word must appear in the title, group or keywords. Title-prefix matches rank first. */
export function filterCommands(commands: Command[], query: string, limit = 60): Command[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return commands.filter((c) => !c.group.startsWith("Search")).slice(0, limit);
  const scored: { c: Command; score: number }[] = [];
  for (const c of commands) {
    const title = norm(c.title), hay = `${title} ${norm(c.group)} ${norm(c.keywords ?? "")}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const score = (title.startsWith(words[0]) ? 0 : title.includes(words[0]) ? 1 : 2) + (c.disabled ? 3 : 0);
    scored.push({ c, score });
  }
  return scored.sort((a, b) => a.score - b.score).slice(0, limit).map((x) => x.c);
}
