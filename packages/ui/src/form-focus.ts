const WHEELS =
  'input:is([type="date"],[type="time"],[type="datetime-local"],[type="month"],[type="week"])';

/** Safari on a phone opens the wheel of a date or time that gets the focus from
 * a script, and fills in the present. So the focus goes to the whole field,
 * which a screen reader reads by its name and its fault. */
function standAt(control: HTMLInputElement) {
  const field = control.closest<HTMLElement>(".field");
  const label = control.labels?.[0];
  if (!field || !label) {
    control.scrollIntoView({ block: "center", behavior: "instant" });
    return true;
  }
  label.id ||= `${control.id}-label`;
  field.tabIndex = -1;
  field.setAttribute("role", "group");
  // The fault may be drawn only after this; the reference finds it then.
  field.setAttribute("aria-labelledby", `${label.id} ${control.id}-error`);
  field.addEventListener(
    "blur",
    () => {
      for (const name of ["tabindex", "role", "aria-labelledby"])
        field.removeAttribute(name);
    },
    { once: true },
  );
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center", behavior: "instant" });
  return document.activeElement === field;
}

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
  if (control.matches(WHEELS) && matchMedia("(pointer: coarse)").matches)
    return standAt(control as HTMLInputElement);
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
let asked: (Asked & { button: Element }) | null = null;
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

type Asked = { button: Element | null; focus: Element | null };

/** Whether focus has not gone elsewhere since. A button that is busy drops it
 * to the body or to what stands around the form. */
function unmoved({ button, focus }: Asked, around: Element | null) {
  const now = document.activeElement;
  return (
    !now ||
    now === document.body ||
    now === focus ||
    now === button ||
    (!!around && now.contains(around))
  );
}

const sends = new WeakMap<HTMLFormElement, Asked>();

/** A `Form` was sent. `data-sent` stays until a fault or an edit answers it. */
export function sent(form: HTMLFormElement, button: Element | null) {
  form.setAttribute("data-sent", "");
  sends.set(form, { button, focus: document.activeElement });
}

/** Whether the person is still where they sent the form from. */
export function stillThere(form: HTMLFormElement) {
  const from = sends.get(form);
  return !!from && unmoved(from, form);
}

/** Whether a fault that just arrived at `control` is the first answer to a
 * save without a `Form`, and the person is still where they pressed. */
export function answersSave(control: HTMLElement) {
  if (!asked) return false;
  const { button } = asked;
  if (!unmoved(asked, null)) return false;
  const layer = '[role="dialog"], dialog';
  if (button.closest(layer) !== control.closest(layer)) return false;
  let both: Element | null = button;
  while (both && !both.contains(control)) both = both.parentElement;
  if (both?.querySelector('.field [aria-invalid="true"]') !== control)
    return false;
  asked = null;
  return true;
}
