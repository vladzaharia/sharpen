/** A field may be inside a native disclosure or a collapsed group. Skip
 * hidden and disabled controls. Open only the invalid control's ancestors. */
export function focusInvalidControl(control: HTMLElement) {
  if (
    control.matches(":disabled") ||
    control.closest('[hidden], [inert], [aria-hidden="true"]')
  )
    return false;
  for (
    let parent = control.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    if (parent instanceof HTMLDetailsElement && !parent.open)
      parent.open = true;
  }
  if (
    !control.getClientRects().length ||
    getComputedStyle(control).visibility !== "visible"
  )
    return false;
  control.focus();
  if (document.activeElement !== control) return false;
  revealFieldError(control);
  return true;
}

/** Native focus only reveals the input. Include the message below it, honoring
 * the scroll padding set by a sticky header, footer or on-screen keyboard. */
export function revealFieldError(control: Element) {
  const field = control.closest<HTMLElement>(".field");
  const issue = field?.querySelector<HTMLElement>(".field-error");
  if (
    !field ||
    !issue?.getClientRects().length ||
    field.closest('[inert], [aria-hidden="true"]')
  )
    return;
  // A wrapped label can make the entire field taller than the available
  // space. Keep the input visible even when its explanation cannot fit.
  const nearest = {
    block: "nearest",
    inline: "nearest",
    behavior: "instant",
  } as const;
  issue.scrollIntoView(nearest);
  control.scrollIntoView(nearest);
}
