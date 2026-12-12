import { useEffect, useRef } from "react";

/**
 * Standard modal behaviour for a native <dialog>: opens with showModal() (focus trap, Esc to close,
 * inert background), closes when `open` turns false, and returns focus to the element that had it.
 */
export function useModalDialog(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { opener.current = document.activeElement; d.showModal(); }
    if (!open && d.open) d.close();
    if (!open && opener.current instanceof HTMLElement && opener.current.isConnected) { opener.current.focus(); opener.current = null; }
  }, [open]);
  return ref;
}
