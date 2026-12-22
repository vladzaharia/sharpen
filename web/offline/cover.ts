/** Whether the page is hidden, with all that is in it, until the server says who the open session is. */
export function createCover() {
  let on = false;
  const listeners = new Set<() => void>();
  const change = (next: boolean) => {
    if (on === next) return;
    on = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => on,
    draw: () => change(true),
    lift: () => change(false),
  };
}
export type Cover = ReturnType<typeof createCover>;
