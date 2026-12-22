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

/** The button that was pressed last, and where focus was then. An edit after
 * it means that a fault is no longer the answer to that press. */
let asked: { button: Element; focus: Element | null } | null = null;
const SAVES = "button, input[type=submit]";
/** Buttons that change a value or open something ask for nothing. */
const TOOLS =
  ".field *, [role]:not([role=button]), [aria-pressed], [aria-expanded], [aria-haspopup]";

function press({ target }: Event) {
  const button = target instanceof Element ? target.closest(SAVES) : null;
  asked =
    button && !button.matches(TOOLS)
      ? { button, focus: document.activeElement }
      : null;
}
const edited = () => {
  asked = null;
};
let watchers = 0;
/** For `Field`: listens once, however many fields there are. */
export function watchSaves() {
  if (!watchers++) {
    addEventListener("click", press, true);
    addEventListener("input", edited, true);
  }
  return () => {
    if (--watchers) return;
    removeEventListener("click", press, true);
    removeEventListener("input", edited, true);
    asked = null;
  };
}

/** Whether a fault that just arrived at `control` is the first answer to a
 * save without a `Form`, and the person is still where they pressed. */
export function answersSave(control: HTMLElement) {
  if (!asked) return false;
  const { button, focus } = asked;
  const now = document.activeElement;
  if (now && now !== document.body && now !== focus && now !== button)
    return false;
  const layer = '[role="dialog"], dialog';
  if (button.closest(layer) !== control.closest(layer)) return false;
  let both: Element | null = button;
  while (both && !both.contains(control)) both = both.parentElement;
  if (both?.querySelector('.field [aria-invalid="true"]') !== control)
    return false;
  asked = null;
  return true;
}
