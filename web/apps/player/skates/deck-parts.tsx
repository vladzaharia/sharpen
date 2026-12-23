import { CircleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { SelectField } from "../../../../packages/ui/src";
import { HOLLOW_CATALOG } from "../../../../src/hollows";
import { zoneLabel } from "../../../team/format";
import { calendarDay, calendarTime } from "../../calendar/dates";
import { byDepth, hollowWords, isFire } from "./blade";
import { type Refusal, useSkates } from "./context";
import { EdgeSign } from "./steel";

/** The shop's own words over the button they are about. */
export function Refused({ refusal }: { refusal: Refusal | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const next = refusal && box.current?.nextElementSibling;
    if (!(next instanceof HTMLElement)) return;
    next.scrollIntoView({ block: "nearest" });
    // The button was disabled while it saved, which dropped its focus.
    if (document.activeElement === document.body)
      next.focus({ preventScroll: true });
  }, [refusal]);
  if (!refusal) return null;
  return (
    <div ref={box} className="stride-skates__refused is-wide" role="alert">
      <CircleAlert aria-hidden />
      <p>
        {refusal.about && <b>{refusal.about} </b>}
        {refusal.words}
      </p>
    </div>
  );
}

/** What a form of the log could not save, at its foot. */
export function FormRefused({ error }: { error?: Error }) {
  return (
    error && (
      <div className="stride-skates__refused" role="alert">
        <CircleAlert aria-hidden />
        <p>{error.message}</p>
      </div>
    )
  );
}

/** Asked only while the shop does not know it. */
export function OnSkatesNow() {
  const { data, told, setTold } = useSkates();
  if (data.current) return null;
  return (
    <div className="is-wide">
      <SelectField
        label="On your skates now"
        options={[
          { value: "", label: "Choose" },
          ...HOLLOW_CATALOG.map(({ id, label }) => ({
            value: id,
            label: hollowWords(label),
          })),
        ]}
        value={told}
        onValueChange={setTold}
        required
      />
    </div>
  );
}

/** Hollows side by side, deepest first, each with its own edge. */
export function Curves({
  label,
  options,
  value,
  gone,
  long = false,
  onChange,
}: {
  label: string;
  options: { id: string; label: string }[];
  value: string;
  /** Chosen, but off the wheel since. */
  gone?: string;
  long?: boolean;
  onChange: (id: string) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (long && on && row.current) row.current.scrollLeft = on.offsetLeft - 90;
  }, [long]);
  // A short row keeps the plain hollows together, as the shop lists them.
  const sorted = [...options].sort(
    (a, b) =>
      (long ? 0 : +isFire(a.label) - +isFire(b.label)) ||
      byDepth(a.label, b.label),
  );
  return (
    <>
      <p className="stride-skates__scale is-wide" aria-hidden>
        <span>More bite</span>
        <span>More glide</span>
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: a row of buttons, not form fields */}
      <div
        ref={row}
        className={`stride-skates__curves is-wide${long ? " is-long" : ""}`}
        role="group"
        aria-label={label}
      >
        {sorted.map((hollow) => (
          <button
            key={hollow.id}
            type="button"
            aria-pressed={hollow.id === value}
            disabled={hollow.id === gone}
            onClick={() => onChange(hollow.id)}
          >
            <EdgeSign hollow={hollow.label} className="stride-skates__foot" />
            <span>{hollowWords(hollow.label).replace(" FIRE", "")}</span>
            {isFire(hollow.label) && <small>FIRE</small>}
          </button>
        ))}
      </div>
    </>
  );
}

/** The same moment on my own clock, when I am somewhere else. */
export function Elsewhere({ at, zone }: { at: number; zone: string }) {
  const { visitor } = calendarTime({ startsAt: at, timeZone: zone });
  return visitor ? (
    <span className="stride-skates__elsewhere">
      {zoneLabel(zone, calendarDay(at, zone))}{" "}
      <span className="calendar-visitor">{visitor}</span>
    </span>
  ) : null;
}
