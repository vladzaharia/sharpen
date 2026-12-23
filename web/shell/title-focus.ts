/** Gives a task's title the focus once it is shown: a wing that is only now opening takes none. */
export function focusWhenShown(title: HTMLElement) {
  const shown = new ResizeObserver(() => {
    if (!title.checkVisibility()) return;
    shown.disconnect();
    // A tour's card that came with the pane keeps the focus. So does a field of the task that
    // was reached before this report: what is typed there must land there.
    const active = document.activeElement;
    if (active?.closest(".coach")) return;
    if (title.closest("section")?.contains(active)) return;
    title.focus({ preventScroll: true });
  });
  shown.observe(title);
  return () => shown.disconnect();
}
