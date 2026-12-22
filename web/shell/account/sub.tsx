import { CircleAlert, Clock, Hand } from "lucide-react";
import { type PointerEvent, useId, useRef, useState } from "react";
import { SwitchBlock, SwitchBlockValue } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import type { SwitchMessage } from "../../../packages/ui/src/switch-block";
import { SUB_AVAILABLE, SUB_BEFORE, subAudience } from "../../../src/copy";
import type { PlayerMe, Read } from "../../apps/player/api";
import { useRoom } from "./context";
import { useSubWindow } from "./sub-window";
import { type Cutoff, cutoffs } from "./words";

/** A time stands this long before the slats fold. */
const SEEN = 420;

/** Five times as five slats: the later, the taller. */
function Slats({
  list,
  value,
  disabled,
  onChange,
}: {
  list: readonly Cutoff[];
  value: number;
  disabled: boolean;
  onChange: (until: number) => void;
}) {
  const name = useId();
  const [over, pass] = useState<number>();
  const row = useRef<HTMLFieldSetElement>(null);
  const shown = over ?? value;
  const under = (event: PointerEvent) => {
    const at = [...(row.current?.children ?? [])].findIndex((slat) => {
      const { left, right } = slat.getBoundingClientRect();
      return event.clientX >= left && event.clientX < right;
    });
    return list[at]?.until;
  };
  return (
    <fieldset
      className="shell-account__slats"
      aria-label={SUB_BEFORE}
      ref={row}
      disabled={disabled}
      onPointerDown={(event) => {
        if (disabled || event.button) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pass(under(event));
      }}
      onPointerMove={(event) => {
        if (over === undefined) return;
        const next = under(event);
        if (next === undefined || next === over) return;
        feel("tick");
        pass(next);
      }}
      onPointerUp={() => {
        if (over === undefined) return;
        pass(undefined);
        onChange(over);
      }}
      onPointerCancel={() => pass(undefined)}
    >
      {list.map(({ until, label, time, unit, hours }) => (
        <label
          key={until}
          className="shell-account__slat"
          data-lit={until <= shown || undefined}
          data-chosen={until === shown || undefined}
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            aria-label={label}
            checked={until === shown}
            onChange={() => onChange(until)}
          />
          <i style={{ height: `${16 + hours * 10.5}%` }} aria-hidden />
          <b aria-hidden>
            {time}
            <small>{unit}</small>
          </b>
        </label>
      ))}
    </fieldset>
  );
}

/** "Available to sub", until when, and who may ask. */
export function SubBlock({ data }: { data: Read<PlayerMe> }) {
  const sub = useSubWindow(data);
  const room = useRoom();
  const box = useRef<HTMLDivElement>(null);
  const open = room.view === "until";
  const choose = () => {
    // The panel keeps its height while the rest of it is away.
    const main = box.current?.parentElement;
    main?.style.setProperty("--was", `${main.offsetHeight}px`);
    room.open("until");
  };
  const prefs = data.prefs;
  if (!prefs || prefs.subRequests === "off" || !sub.until) return null;
  const tried = sub.waiting ?? sub.failed?.tried;
  const held = sub.saving || !!sub.waiting;
  // What the person chose stays, also when it was not saved.
  const value = tried ? tried.until !== null : !!sub.active;
  const until = tried?.until ?? sub.until;
  const list = cutoffs(sub.choices, sub.now, sub.zone);
  const chosen =
    list.find((item) => item.until === until) ??
    cutoffs([{ until, label: "" }], sub.now, sub.zone)[0];
  const refused = sub.failed?.message;
  // Another time answers it, the same one again would not.
  const late = !!refused?.startsWith("Choose ");
  const message: SwitchMessage | null = sub.waiting
    ? {
        tone: "waits",
        text: value ? "Turns on when connected" : "Turns off when connected",
        action: "Cancel",
        onAction: sub.cancel,
      }
    : refused && !late
      ? {
          tone: "failed",
          text: refused,
          action: "Try again",
          onAction: () => void sub.retry(),
        }
      : null;
  return (
    <div className="shell-account__sub" ref={box}>
      <span className="sr-only" role="status">
        {sub.said}
      </span>
      <SwitchBlock
        name={SUB_AVAILABLE}
        sign={<Hand strokeWidth={2.4} />}
        value={value}
        pending={sub.saving}
        message={message}
        note={
          value && !late
            ? subAudience(prefs.subRequests, true, true)
            : undefined
        }
        onChange={(on) => {
          feel("tick");
          if (!on && open) room.back();
          sub.change(on ? until : null);
        }}
      >
        {value && chosen && (
          <>
            <SwitchBlockValue
              sign={<Clock strokeWidth={2.6} />}
              label={SUB_BEFORE}
              value={chosen.time}
              unit={chosen.unit}
              open={open}
              onOpen={() => (open ? room.back() : choose())}
            />
            {late && (
              <div className="ui-switch-block__says">
                <div className="ui-switch-block__message">
                  <span role="alert">
                    <CircleAlert aria-hidden />
                    {refused}
                  </span>
                </div>
              </div>
            )}
            {open && (
              <Slats
                list={list}
                value={until}
                disabled={held}
                onChange={(next) => {
                  if (next !== until || late) sub.change(next);
                  setTimeout(room.back, SEEN);
                }}
              />
            )}
          </>
        )}
      </SwitchBlock>
    </div>
  );
}
