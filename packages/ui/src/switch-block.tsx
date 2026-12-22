import { Check, ChevronDown, CircleAlert, WifiOff } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { feel } from "./feel.js";
import { move } from "./motion.js";
import { type Paint, paintProps } from "./paint.js";
import { Reveal } from "./reveal.js";
import { Roll } from "./roll.js";
import { toast } from "./toast.js";

export type SwitchMessage = {
  tone: "waits" | "failed";
  text: string;
  action: string;
  onAction: () => void;
};

const THUNK = [
  { translate: "0 0" },
  { translate: "4px 0", offset: 0.45 },
  { translate: "-1px 0", offset: 0.75 },
  { translate: "0 0" },
];

/** The line that is pressed: sign, name and lever on one slope. */
function Line({
  name,
  label,
  sign,
  fact,
  value,
  grown,
  held,
  pending,
  blocked,
  onChange,
}: {
  name: string;
  label?: string;
  sign?: ReactElement;
  fact?: string;
  value: boolean;
  /** Something stands under it, so the name is a heading. */
  grown?: boolean;
  /** A change is on its way. */
  held: boolean;
  pending?: boolean;
  blocked?: string;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  const words = useRef<HTMLSpanElement>(null);
  const lever = useRef<HTMLSpanElement>(null);
  const size = useRef<{ grown: boolean; wide: number; type: number }>(null);
  // The name grows in place: it has its new type at once and is drawn from
  // the old size to the new one.
  useLayoutEffect(() => {
    const node = words.current;
    if (!node) return;
    const now = {
      grown: !!grown,
      wide: node.offsetWidth,
      type: Number.parseFloat(getComputedStyle(node).fontSize),
    };
    const was = size.current;
    size.current = now;
    if (!was || was.grown === now.grown || !now.wide || was.type === now.type)
      return;
    // A name of several lines breaks elsewhere, so there is no way between.
    if (node.offsetHeight > now.type * 1.6) return;
    move(
      node,
      { scale: "1 1" },
      {
        from: { scale: `${was.wide / now.wide} ${was.type / now.type}` },
        ms: 260,
      },
    );
  }, [grown]);
  return (
    <>
      <button
        type="button"
        role="switch"
        className="ui-switch-block__line"
        aria-label={label}
        aria-checked={value}
        aria-busy={pending || undefined}
        aria-disabled={held || blocked ? true : undefined}
        aria-describedby={blocked ? `${id}-blocked` : undefined}
        onClick={(event) => {
          if (blocked) return void toast(blocked, "neutral", "blocked");
          if (held) return;
          feel("tick", event.currentTarget);
          if (lever.current) move(lever.current, THUNK, { ms: 260, delay: 90 });
          onChange(!value);
        }}
      >
        {sign && (
          <span className="ui-switch-block__sign" aria-hidden>
            {sign}
          </span>
        )}
        <span className="ui-switch-block__name">
          <span ref={words}>{name}</span>
          {fact && <small>{fact}</small>}
        </span>
        <span className="ui-switch-block__lever" ref={lever} aria-hidden>
          <span>
            <Check strokeWidth={3.6} />
          </span>
        </span>
      </button>
      {blocked && (
        <span id={`${id}-blocked`} className="sr-only">
          {blocked}
        </span>
      )}
    </>
  );
}

/** What the switch says, and in its place what became of the last press. */
function Says({
  note,
  message,
}: {
  note?: string;
  message?: SwitchMessage | null;
}) {
  const waits = message?.tone === "waits";
  return (
    <div className="ui-switch-block__says">
      {note && <p data-out={message ? "" : undefined}>{note}</p>}
      {message && (
        <div className="ui-switch-block__message">
          <span role={waits ? "status" : "alert"}>
            {waits ? <WifiOff aria-hidden /> : <CircleAlert aria-hidden />}
            {message.text}
          </span>
          <button
            type="button"
            onClick={(event) => {
              // The message goes with this button; focus goes to the lever.
              event.currentTarget
                .closest(".ui-switch-block")
                ?.querySelector<HTMLElement>('[role="switch"]')
                ?.focus({ preventScroll: true });
              message.onAction();
            }}
          >
            {message.action}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A switch with what belongs to it. Off it is one line; on, waiting for a
 * signal or not saved, it is open. Blocks that follow one another share
 * their cut.
 */
export function SwitchBlock({
  name,
  sign,
  paint = "accent",
  value,
  onChange,
  pending,
  message,
  note,
  fact,
  blocked,
  children,
}: {
  name: string;
  sign?: ReactElement;
  paint?: Paint;
  value: boolean;
  onChange: (value: boolean) => void;
  pending?: boolean;
  message?: SwitchMessage | null;
  /** Who sees it, or what it does, while it is on. */
  note?: string;
  /** One word on the closed line, only when somebody needs it to decide. */
  fact?: string;
  blocked?: string;
  children?: ReactNode;
}) {
  const held = !!pending || message?.tone === "waits";
  const open = value || !!pending || !!message;
  return (
    <section className="ui-switch-block">
      <div
        className="ui-switch-block__face"
        {...paintProps(paint)}
        data-on={value || undefined}
        data-open={(open && !!children) || undefined}
        data-waits={held || undefined}
      >
        <Line
          name={name}
          sign={sign}
          fact={open ? undefined : fact}
          value={value}
          grown={open && !!children}
          held={held}
          pending={pending}
          blocked={blocked}
          onChange={onChange}
        />
        <Reveal when={open && !!(children || message || note)}>
          <div className="ui-switch-block__body">
            {children}
            {(note || message) && <Says note={note} message={message} />}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/** The one value a `SwitchBlock` is about, large, on its slope. */
export function SwitchBlockValue({
  sign,
  label,
  value,
  unit,
  open,
  onOpen,
}: {
  sign?: ReactElement;
  label: string;
  value: string | number;
  unit?: string;
  /** Whether what changes it is open. */
  open: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="ui-switch-block__value"
      aria-expanded={open}
      onClick={onOpen}
    >
      <small>
        {sign && (
          <span className="ui-switch-block__sign" aria-hidden>
            {sign}
          </span>
        )}
        {label}
      </small>{" "}
      <span className="ui-switch-block__number">
        <Roll value={value} /> {unit && <em>{unit}</em>}
        <ChevronDown strokeWidth={3} aria-hidden />
      </span>
    </button>
  );
}

export type SwitchHalf = {
  id: string;
  name: string;
  sign?: ReactElement;
  value: boolean;
  pending?: boolean;
  blocked?: string;
};

/** One thing to switch for each of a few teams: a name over a half for each. */
export function SwitchHalves({
  name,
  sign,
  paint = "accent",
  halves,
  onChange,
  message,
}: {
  name: string;
  sign?: ReactElement;
  paint?: Paint;
  halves: readonly SwitchHalf[];
  onChange: (id: string, value: boolean) => void;
  message?: SwitchMessage | null;
}) {
  const title = useId();
  return (
    <fieldset className="ui-switch-block" aria-labelledby={title}>
      <div className="ui-switch-block__face">
        <p className="ui-switch-block__line ui-switch-block__line--name">
          {sign && (
            <span className="ui-switch-block__sign" aria-hidden>
              {sign}
            </span>
          )}
          <span className="ui-switch-block__name" id={title}>
            {name}
          </span>
        </p>
        <Reveal when={!!message}>
          <div className="ui-switch-block__body">
            {message && <Says message={message} />}
          </div>
        </Reveal>
      </div>
      <div className="ui-switch-block__halves">
        {halves.map((half) => (
          <div
            key={half.id}
            className="ui-switch-block__half"
            {...paintProps(paint)}
            data-on={half.value || undefined}
            data-waits={half.pending || undefined}
          >
            <Line
              name={half.name}
              label={`${name}, ${half.name}`}
              sign={half.sign}
              value={half.value}
              held={!!half.pending}
              pending={half.pending}
              blocked={half.blocked}
              onChange={(value) => onChange(half.id, value)}
            />
          </div>
        ))}
      </div>
    </fieldset>
  );
}
