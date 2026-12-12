import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { confirmPasses, cycles, PASSES_PER_BLADE } from "../src/copy";
import { hollowLabel } from "../src/hollows";
import { ringCycles } from "../src/sharpening/work";
import { JerseyDisc, useChangeMotion } from "./brand";
import type { Choice, Hollow } from "./client";
import styles from "./session-work.css?url";
import {
  Button,
  ConfirmDialog,
  Field,
  HollowSelect,
  Options,
  RingImage,
  StatusBadge,
} from "./ui";

export function WorkStyles() {
  return <link rel="stylesheet" href={styles} precedence="work" />;
}

export type WorkTarget = { kind: "adhoc" } | { kind: "event"; id: string };

export function WorkChoice({
  target,
  events,
  onChange,
}: {
  target?: WorkTarget;
  events: Choice[];
  onChange: (target: WorkTarget) => void;
}) {
  return (
    <>
      <fieldset className="work-choice work-purpose">
        <legend>Sharpening for</legend>
        <label className="work-option">
          <input
            type="radio"
            name="purpose"
            value="event"
            required
            checked={target?.kind === "event"}
            disabled={!events.length}
            onChange={() =>
              onChange({
                kind: "event",
                id: events.length === 1 ? (events[0]?.id ?? "") : "",
              })
            }
          />
          Event
        </label>
        <label className="work-option">
          <input
            type="radio"
            name="purpose"
            value="adhoc"
            required
            checked={target?.kind === "adhoc"}
            onChange={() => onChange({ kind: "adhoc" })}
          />
          Walk-in
        </label>
      </fieldset>
      {target?.kind === "event" && (
        <Field label="Event">
          <Options
            name="event"
            required
            value={target.id}
            options={events}
            empty="Choose an event"
            onChange={(event) =>
              onChange({ kind: "event", id: event.target.value })
            }
          />
        </Field>
      )}
    </>
  );
}

type Skater = { name: string; number?: string | null };
export function WorkPlayer({
  name,
  number,
  detail,
  outcome,
}: Skater & { detail?: ReactNode; outcome?: "sharpened" | "not-sharpened" }) {
  return (
    <div className="work-player">
      {number && <JerseyDisc number={number} />}
      <div>
        <strong>{name}</strong>
        {detail && <div className="muted">{detail}</div>}
      </div>
      {outcome && <StatusBadge status={outcome} />}
    </div>
  );
}

/** Receipts use saved quantities, including legacy multiple pairs. */
export function WorkFacts({
  booked,
  actual,
  passes,
  pairs,
  usage,
}: {
  booked?: string | null;
  actual?: string | null;
  passes?: number | null;
  pairs?: number | null;
  usage: number | null;
}) {
  const ref = useChangeMotion<HTMLElement>(usage ?? "unknown", "count");
  return (
    <dl className="work-facts">
      {booked && (
        <div>
          <dt>Booked</dt>
          <dd>{hollowLabel(booked)}</dd>
        </div>
      )}
      {actual && (
        <div>
          <dt>Actual hollow</dt>
          <dd>{hollowLabel(actual)}</dd>
        </div>
      )}
      {passes !== undefined && (
        <div>
          <dt>{PASSES_PER_BLADE}</dt>
          <dd>{passes ?? "Unknown"}</dd>
        </div>
      )}
      {pairs != null && pairs > 1 && (
        <div>
          <dt>Pairs</dt>
          <dd>{pairs}</dd>
        </div>
      )}
      <div>
        <dt>Ring usage</dt>
        <dd ref={ref}>{usage === null ? "Unknown" : cycles(usage)}</dd>
      </div>
    </dl>
  );
}

type PassProps = {
  value: string;
  minimum: number;
  busy?: boolean;
  onPasses: (passes: string) => void;
};

function PassInput({
  value,
  minimum,
  busy,
  onPasses,
  ...a11y
}: PassProps & {
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const count = Number(value);
  const step = (delta: number) =>
    onPasses(
      String(Math.min(20, Math.max(minimum, Math.trunc(count) + delta))),
    );
  return (
    <div className="pass-input">
      <Button
        aria-label="Decrease passes"
        disabled={busy || count <= minimum}
        onClick={() => step(-1)}
      >
        <Minus size={18} aria-hidden />
      </Button>
      <input
        {...a11y}
        type="number"
        name="cyclesPerBlade"
        inputMode="numeric"
        min={minimum}
        max="20"
        value={value}
        required
        disabled={busy}
        onChange={(event) => onPasses(event.target.value)}
        onBlur={() => {
          if (Number.isInteger(count) && count > 0 && count < minimum)
            onPasses(String(minimum));
        }}
      />
      <Button
        aria-label="Increase passes"
        disabled={busy || count >= 20}
        onClick={() => step(1)}
      >
        <Plus size={18} aria-hidden />
      </Button>
    </div>
  );
}

export function PassField(props: PassProps) {
  return (
    <Field label={PASSES_PER_BLADE}>
      <PassInput {...props} />
    </Field>
  );
}

function ScanRing({ ring }: { ring?: Hollow }) {
  const ref = useChangeMotion<HTMLElement>(ring?.id, "receipt");
  if (!ring) return <span>Choose hollow</span>;
  return (
    <span className="scan-ring">
      <RingImage ring={ring} size={56} />
      <span>
        <strong ref={ref}>{ring.label.replace(/"( FIRE)?$/, "″")}</strong>
        <span>{ring.kind} ring</span>
      </span>
    </span>
  );
}

export function WorkControls({
  catalog,
  hollow,
  onHollow,
  identify = false,
  ready = true,
  label = "Actual hollow",
  pairs,
  ...passes
}: PassProps & {
  catalog: Hollow[];
  hollow: string;
  onHollow: (value: string) => void;
  identify?: boolean;
  ready?: boolean;
  label?: string;
  pairs?: { value: string; onChange: (value: string) => void };
}) {
  const count = Number(passes.value);
  const quantity = pairs ? Number(pairs.value) : 1;
  const valid =
    Number.isInteger(count) &&
    count >= passes.minimum &&
    count <= 20 &&
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= 10000;
  return (
    <section className="work-controls" aria-label="Sharpening instructions">
      <HollowSelect
        label={label}
        catalog={catalog}
        value={hollow}
        onChange={onHollow}
        renderValue={
          identify
            ? (id) => <ScanRing ring={catalog.find((item) => item.id === id)} />
            : undefined
        }
        required
        disabled={passes.busy}
      />
      {pairs && (
        <Field label="Pairs">
          <input
            type="number"
            name="uses"
            inputMode="numeric"
            min="1"
            max="10000"
            value={pairs.value}
            onChange={(event) => pairs.onChange(event.target.value)}
            disabled={passes.busy}
            required
          />
        </Field>
      )}
      {ready && <PassField {...passes} />}
      {ready && (
        <WorkFacts usage={valid ? ringCycles(count, quantity) : null} />
      )}
    </section>
  );
}

export function HollowConfirmation({
  name,
  number,
  booked,
  actual,
  passes,
  onConfirm,
  onClose,
  busy,
  error,
}: Skater & {
  booked?: string;
  actual: string;
  passes: number;
  onConfirm: () => void;
  onClose: () => void;
  busy: boolean;
  error: Error | null;
}) {
  return (
    <ConfirmDialog
      title="Hollow changed"
      confirm={confirmPasses(passes)}
      cancel="Back"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <WorkPlayer name={name} number={number} />
      <WorkFacts
        booked={booked}
        actual={actual}
        passes={passes}
        usage={ringCycles(passes)}
      />
    </ConfirmDialog>
  );
}
