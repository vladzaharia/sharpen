import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { describedBy } from "./blocked.js";
import { feel } from "./feel.js";
import { move } from "./motion.js";

export type SlabOption<V extends string> = {
  value: V;
  label: ReactNode;
  /** Spoken in place of the label. */
  say?: string;
  sign?: ReactElement;
  disabled?: boolean;
};

/** The colors of an answer, by its place: yes, perhaps, no. */
export const answerTone = (index: number, count: number) =>
  index === 0 ? "yes" : index === count - 1 ? "no" : "perhaps";

/** Where an arrow key leads in a row of buttons. */
export function nextIndex(key: string, index: number, count: number) {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp")
    return (index + count - 1) % count;
  return null;
}

/** Choices whose words do not fit side by side stand on one another. */
function useRoom(
  root: RefObject<HTMLElement | null>,
  key: string,
  views: boolean,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words need another look.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || views) return;
    const words = [...element.querySelectorAll<HTMLElement>(".ui-slab__words")];
    const measure = () => {
      element.removeAttribute("data-tall");
      // With room for the check on every answer, so a choice never makes them stand up.
      element.setAttribute("data-fit", "");
      const tight = words.some((word) => word.scrollWidth > word.clientWidth);
      element.removeAttribute("data-fit");
      element.toggleAttribute("data-tall", tight);
    };
    measure();
    // Standing up changes the height, which an observer may not do in its own turn.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    // Larger text changes the words, not always the row they stand in.
    for (const item of [
      element,
      ...words.flatMap((word) => [...word.children]),
    ])
      observer.observe(item);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [root, key, views]);
}

/** Views stand in one row whatever the room. The thumb takes the size of the
 * chosen one, and the row is turned until that one is in sight. */
function usePlace(
  root: RefObject<HTMLElement | null>,
  key: string,
  shown: number,
  views: boolean,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words need another look.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !views) return;
    const items = [
      ...element.querySelectorAll<HTMLElement>(".ui-slab__option"),
    ];
    const place = () => {
      const item = items[shown];
      if (!item) return;
      element.style.setProperty("--at", `${item.offsetLeft}px`);
      element.style.setProperty("--wide", `${item.offsetWidth}px`);
      element.scrollLeft =
        item.offsetLeft - (element.clientWidth - item.offsetWidth) / 2;
    };
    place();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    });
    for (const one of [element, ...items]) observer.observe(one);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [root, key, shown, views]);
}

/** One row of choices. Its thumb has the cut, so the slanted seam between two
 * options moves with the choice. */
export function Slab<V extends string>({
  label,
  options,
  value,
  pending = null,
  onChange,
  onBlocked,
  buttons,
  views = false,
  answer,
  big = answer,
  lead,
  note,
  disabled,
  name,
  form,
  required,
  className = "",
}: {
  /** Without one the caller names the group. */
  label?: string;
  options: readonly SlabOption<V>[];
  /** What holds now. */
  value: V | null;
  /** What was pressed and is not confirmed. */
  pending?: V | null;
  onChange: (value: V) => void;
  /** Takes every press in place of `onChange`. */
  onBlocked?: () => void;
  /** Buttons rather than radios. An arrow key only moves the focus, as it does
   * between the radios of an `answer`. */
  buttons?: boolean;
  /** It switches what the page shows: one row, scrolled sideways. */
  views?: boolean;
  answer?: boolean;
  big?: boolean;
  /** The first option is wider. */
  lead?: boolean;
  /** Says why it is blocked. */
  note?: string;
  disabled?: boolean;
  name?: string;
  form?: string;
  required?: boolean;
  className?: string;
}) {
  const group = useId();
  const root = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLElement>(null);
  const sign = useRef<HTMLSpanElement>(null);
  const shown = options.findIndex((item) => item.value === (pending ?? value));
  const none = shown < 0;
  const before = useRef({ none, value });
  const worded = options
    .map((item) => (typeof item.label === "string" ? item.label : item.value))
    .join("\n");
  useRoom(root, worded, views);
  usePlace(root, worded, shown, views);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { none, value };
    if (was.none && !none && thumb.current)
      move(
        thumb.current,
        { scale: "1 1" },
        { from: { scale: "0.4 1" }, ms: 180, spring: "settle" },
      );
    if (answer && was.value !== value && sign.current)
      move(
        sign.current,
        { scale: "1", rotate: "0deg" },
        { from: { scale: "0.2", rotate: "-20deg" }, spring: "pop" },
      );
  }, [none, value, answer]);

  function press(next: V) {
    if (onBlocked) onBlocked();
    else if (next !== (pending ?? value)) {
      feel("tick", root.current ?? undefined);
      onChange(next);
    }
  }
  function step(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled)",
      ),
    ];
    const at = items.indexOf(event.target as HTMLElement);
    const to = at < 0 ? null : nextIndex(event.key, at, items.length);
    if (to === null) return;
    event.preventDefault();
    items[to]?.focus();
  }

  const words = (
    option: SlabOption<V>,
    on: boolean,
    held: boolean,
    waits: boolean,
  ) => (
    <span className="ui-slab__words">
      {option.sign && (!answer || (on && held && pending === null)) && (
        <span className="ui-slab__sign" ref={on ? sign : undefined}>
          {option.sign}
        </span>
      )}
      <span>{option.label}</span>
      {waits && <i className="ui-slab__wait" />}
    </span>
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a row of buttons is a group, and only it takes the keys.
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: without a label the fieldset around it is the group.
    <div
      ref={root}
      className={`ui-slab ${className}`}
      role={buttons ? "group" : label ? "radiogroup" : undefined}
      aria-label={label}
      aria-busy={pending !== null || undefined}
      aria-disabled={onBlocked ? true : undefined}
      aria-describedby={describedBy(note)}
      data-answer={
        answer ? (none ? "" : answerTone(shown, options.length)) : undefined
      }
      data-big={big || undefined}
      data-views={views || undefined}
      data-lead={lead || undefined}
      data-none={none || undefined}
      data-off={disabled || onBlocked ? "" : undefined}
      style={{ "--n": options.length, "--i": shown } as object}
      // An answer is sent by a press, also where it is drawn with radios.
      onKeyDown={buttons || answer ? step : undefined}
    >
      {!none && (
        <span
          className="ui-slab__thumb"
          data-first={shown === 0 || undefined}
          data-last={shown === options.length - 1 || undefined}
          aria-hidden
        >
          <i ref={thumb} />
        </span>
      )}
      {options.map((option, index) => {
        const on = index === shown;
        const held = value !== null && option.value === value;
        const waits = pending !== null && option.value === pending;
        const shared = {
          className: "ui-slab__option",
          "data-on": on || undefined,
          "data-closed": option.disabled || undefined,
        };
        return buttons ? (
          <button
            {...shared}
            key={option.value}
            type="button"
            aria-pressed={held}
            aria-label={option.say}
            aria-disabled={onBlocked ? true : undefined}
            disabled={disabled || option.disabled}
            onClick={() => press(option.value)}
          >
            {words(option, on, held, waits)}
          </button>
        ) : (
          <label {...shared} key={option.value}>
            <input
              type="radio"
              name={name ?? group}
              form={form}
              value={option.value}
              checked={held}
              aria-label={option.say}
              aria-disabled={onBlocked ? true : undefined}
              disabled={disabled || option.disabled}
              required={required && !option.disabled}
              onClick={(event) => {
                if (!onBlocked) return;
                event.preventDefault();
                onBlocked();
              }}
              onChange={() => {
                if (!onBlocked) press(option.value);
              }}
            />
            {words(option, on, held, waits)}
          </label>
        );
      })}
    </div>
  );
}
