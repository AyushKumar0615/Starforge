// TAB-SAFE SAVING (M23). Two browser tabs share one localStorage key per collection (layouts, missions). A
// tab used to write its whole in-memory list, so a save in tab 2 silently erased what tab 1 had saved.
// mergeById is a three-way merge done at the moment of saving:
//   base   = the list this tab last read from or wrote to storage
//   mine   = the list this tab wants to write
//   theirs = what storage holds right now (possibly written by another tab since `base`)
// Only this tab's own changes (mine vs base) are applied on top of theirs. Nothing is lost silently:
// - an item changed in both tabs keeps the other tab's version and adds this tab's as a conflict copy;
// - an item deleted here but edited in the other tab is kept (the edit wins over the delete);
// - an item edited here but deleted in the other tab is kept (restored).
// Pure: no storage access, deterministic given `copy`.

export type MergeNote =
  | { kind: "conflict"; id: string; copyId: string; name: string }
  | { kind: "kept-edited-elsewhere"; id: string; name: string }
  | { kind: "restored-deleted-elsewhere"; id: string; name: string };

export type MergeResult<T> = { list: T[]; notes: MergeNote[] };

type Item = { id: string; name: string };
const key = (v: unknown) => JSON.stringify(v);

export function mergeById<T extends Item>(base: readonly T[], mine: readonly T[], theirs: readonly T[], copy: (item: T) => T): MergeResult<T> {
  const b = new Map(base.map((x) => [x.id, x]));
  const m = new Map(mine.map((x) => [x.id, x]));
  const t = new Map(theirs.map((x) => [x.id, x]));
  const list: T[] = [];
  const notes: MergeNote[] = [];
  const added: T[] = [];

  for (const their of theirs) {
    const was = b.get(their.id), my = m.get(their.id);
    if (!my) {
      // Not in this tab's list: either deleted here (was in base) or added by another tab.
      if (was && key(was) === key(their)) continue; // deleted here, untouched elsewhere: delete
      if (was) notes.push({ kind: "kept-edited-elsewhere", id: their.id, name: their.name });
      list.push(their);
      continue;
    }
    const mineChanged = !was || key(my) !== key(was);
    const theirsChanged = !was || key(their) !== key(was);
    if (!mineChanged || key(my) === key(their)) list.push(their);
    else if (!theirsChanged) list.push(my);
    else {
      list.push(their);
      const c = copy(my);
      added.push(c);
      notes.push({ kind: "conflict", id: my.id, copyId: c.id, name: c.name });
    }
  }
  for (const my of mine) {
    if (t.has(my.id)) continue;
    const was = b.get(my.id);
    if (was && key(was) === key(my)) continue; // deleted in another tab, untouched here: respect the delete
    if (was) notes.push({ kind: "restored-deleted-elsewhere", id: my.id, name: my.name });
    added.push(my);
  }
  return { list: [...list, ...added], notes };
}

export function describeMergeNotes(notes: MergeNote[], noun: string): string | undefined {
  if (!notes.length) return undefined;
  const text = notes.map((n) =>
    n.kind === "conflict" ? `“${n.name}” was also changed in another tab; both versions are kept (yours is saved as “${n.name}”).`
      : n.kind === "kept-edited-elsewhere" ? `“${n.name}” was not deleted because another tab changed it.`
        : `“${n.name}” had been deleted in another tab; your edited version was saved again.`);
  return `Another browser tab changed the saved ${noun}. ${text.join(" ")}`;
}
