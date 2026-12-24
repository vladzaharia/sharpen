import { ArrowRight, Minus, Plus, X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import {
  confirmHollow,
  confirmPasses,
  cycles,
  PASSES_PER_BLADE,
  passes as passesWord,
} from "../src/copy";
import { HOLLOW_CATALOG, hollowLabel } from "../src/hollows";
import { ringCycles } from "../src/sharpening/work";
import { WorkTours } from "./apps/sharpening/work-tours";
import { JerseyDisc, useChangeMotion } from "./brand";
import type { Choice, Hollow } from "./client";
import { Ring } from "./hollows/ring";
import styles from "./session-work.css?url";
import {
  Button,
  ConfirmDialog,
  Field,
  HollowSelect,
  IconButton,
  Options,
  RingImage,
  Sheet,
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

/** The form owns the draft. Only its presentation changes with the roster width. */
export function WorkPane({
  inline,
  title,
  heading,
  player,
  profile,
  busy,
  onClose,
  children,
  footer,
}: {
  inline: boolean;
  title: string;
  heading: string;
  player?: ReactNode;
  profile?: ReactNode;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLDivElement>(null);
  const previous = useRef(inline);
  useLayoutEffect(() => {
    // The drawer's focus trap goes away when the same edit becomes inline.
    if (inline && !previous.current && document.activeElement === document.body)
      panel.current?.focus();
    previous.current = inline;
  }, [inline]);
  const tools = player ? <WorkTours>{profile}</WorkTours> : profile;
  if (!inline)
    return (
      <Sheet
        title={title}
        className="work-sheet"
        initialFocus={player ? headingRef : undefined}
        titleContent={
          <div className="scan-title" ref={headingRef} tabIndex={-1}>
            {player ?? <h2>{heading}</h2>}
            {tools}
          </div>
        }
        onClose={onClose}
        busy={busy}
        footer={footer}
      >
        {children}
      </Sheet>
    );
  return (
    <section
      ref={panel}
      aria-label={title}
      className="work-pane stack"
      data-tour-pane=""
      tabIndex={-1}
    >
      <header className="work-pane__heading">
        {player ?? <h2>{heading}</h2>}
        {tools}
        <IconButton
          label="Close"
          variant="quiet"
          disabled={busy}
          onClick={onClose}
        >
          <X size={19} aria-hidden />
        </IconButton>
      </header>
      {children}
      {footer && <footer className="scan-submit">{footer}</footer>}
    </section>
  );
}

export function WorkPlayer({
  name,
  number,
  detail,
  outcome,
  prominent,
}: Skater & {
  detail?: ReactNode;
  outcome?: "sharpened" | "not-sharpened";
  prominent?: boolean;
}) {
  const motion = useChangeMotion<HTMLSpanElement>(outcome, "receipt");
  return (
    <div className="work-player" data-prominent={prominent || undefined}>
      {number && <JerseyDisc number={number} size={prominent ? 48 : 32} />}
      <div>
        <strong data-tour={prominent ? "grind-identity" : undefined}>
          {name}
        </strong>
        {detail && <div className="muted">{detail}</div>}
      </div>
      {outcome && (
        <span ref={motion}>
          <StatusBadge status={outcome} />
        </span>
      )}
    </div>
  );
}

/** Receipts use saved quantities, including legacy multiple pairs. */
export function WorkFacts({
  walkIn = false,
  booked,
  actual,
  passes,
  pairs,
  usage,
}: {
  walkIn?: boolean;
  booked?: string | null;
  actual?: string | null;
  passes?: number | null;
  pairs?: number | null;
  usage: number | null;
}) {
  const ref = useChangeMotion<HTMLElement>(usage ?? "unknown", "count");
  const ring = actual && HOLLOW_CATALOG.find((item) => item.id === actual);
  return (
    <dl className="work-facts">
      {booked && (
        <div>
          <dt>Booked</dt>
          <dd>{hollowLabel(booked).replace('"', "″")}</dd>
        </div>
      )}
      {actual && (
        <div>
          <dt>Actual hollow</dt>
          <dd className="work-facts__actual">
            {ring && <RingImage ring={ring} size={24} />}
            {hollowLabel(actual).replace('"', "″")}
          </dd>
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
      <div data-tour={walkIn ? "grind-walk-receipt" : "grind-receipt"}>
        <dt>Ring usage</dt>
        <dd ref={ref}>{usage === null ? "Unknown" : cycles(usage)}</dd>
      </div>
    </dl>
  );
}

type PassProps = {
  value: string;
  minimum: number;
  confirmMinimum?: boolean;
  busy?: boolean;
  onPasses: (passes: string) => void;
};

function PassInput({
  value,
  minimum,
  confirmMinimum,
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
          // Only raise a manual entry when the operator will confirm it separately.
          if (
            confirmMinimum &&
            Number.isInteger(count) &&
            count > 0 &&
            count < minimum
          )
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

function ScanRing({ ring, compact }: { ring?: Hollow; compact: boolean }) {
  const ref = useChangeMotion<HTMLElement>(ring?.id, "receipt");
  if (!ring) return <span>Choose hollow</span>;
  return (
    <span className="scan-ring" data-compact={compact || undefined}>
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
  ring,
  ...passes
}: PassProps & {
  catalog: Hollow[];
  hollow: string;
  onHollow: (value: string) => void;
  identify?: boolean | "compact";
  ready?: boolean;
  label?: string;
  pairs?: { value: string; onChange: (value: string) => void };
  ring?: { remaining: number };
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
  const usage = valid ? ringCycles(count, quantity) : null;
  const motion = useChangeMotion<HTMLSpanElement>(usage ?? "unknown", "count");
  const stock = useChangeMotion<HTMLSpanElement>(ring?.remaining, "count");
  return (
    <section
      className="work-controls"
      aria-label="Sharpening instructions"
      data-tour={identify ? "grind-change" : undefined}
      data-tour-control=".work-usage, .work-facts"
    >
      <HollowSelect
        label={label}
        catalog={catalog}
        value={hollow}
        onChange={onHollow}
        renderValue={
          identify
            ? (id) => (
                <ScanRing
                  compact={identify === "compact"}
                  ring={catalog.find((item) => item.id === id)}
                />
              )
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
      {ready &&
        (ring ? (
          <div className="work-context work-usage">
            <span ref={motion}>
              {usage === null ? "Usage unknown" : cycles(usage)}
            </span>
            <span ref={stock}>{ring.remaining} left on ring</span>
          </div>
        ) : (
          <WorkFacts usage={usage} />
        ))}
    </section>
  );
}

export function HollowConfirmation({
  name,
  number,
  booked,
  actual,
  passes,
  detail,
  onConfirm,
  onClose,
  busy,
  error,
  quiet,
}: Skater & {
  /** Front Office's volume: the two rings and what follows from them. */
  quiet?: boolean;
  booked?: string;
  actual: string;
  passes: number;
  detail?: string;
  onConfirm: () => void;
  onClose: () => void;
  busy: boolean;
  error: Error | null;
}) {
  return (
    <ConfirmDialog
      title="Hollow changed"
      confirm={
        quiet ? confirmHollow(hollowLabel(actual)) : confirmPasses(passes)
      }
      cancel="Back"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      {quiet && booked ? (
        <>
          <WorkStyles />
          <p
            className="hollow-change"
            role="img"
            aria-label={`${hollowLabel(booked)} to ${hollowLabel(actual)}`}
          >
            <Ring id={booked} figures />
            <ArrowRight aria-hidden />
            <Ring id={actual} figures />
          </p>
          <p className="hollow-change__facts">
            {name} booked {hollowLabel(booked)}. {passesWord(passes)},{" "}
            {cycles(ringCycles(passes))}.
          </p>
        </>
      ) : (
        <>
          <WorkPlayer name={name} number={number} detail={detail} />
          <WorkFacts
            booked={booked}
            actual={actual}
            passes={passes}
            usage={ringCycles(passes)}
          />
        </>
      )}
    </ConfirmDialog>
  );
}
