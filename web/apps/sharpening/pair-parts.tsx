import { ChevronDown, CircleAlert, Minus, Plus } from "lucide-react";
import type { CSSProperties } from "react";
import { Button, IconButton, TextField } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { feel } from "../../../packages/ui/src/feel";
import {
  cycles,
  PASSES,
  PASSES_PER_BLADE,
  passes as passesWord,
} from "../../../src/copy";
import type { Hollow } from "../../client";
import { signInUrl } from "../../workspace";
import { Alert } from "./alert";
import { inches } from "./bench/art";
import { nearest } from "./bench/pair";
import { Ring } from "./bench/ring";
import { leftPasses, MOST_PASSES } from "./jobs";
import type { PairWork, Trouble } from "./pair-work";

/** What went wrong, over the buttons that put it right. */
export const Said = ({ children }: { children: string }) => (
  <Alert className="grind-pair__said">
    <CircleAlert aria-hidden />
    <strong>{children}</strong>
  </Alert>
);

/**
 * The main button: the act, or while something stands in the way the one thing
 * that puts it right. It is one button throughout, so it keeps the focus.
 */
export function MainButton({
  trouble,
  busy,
  blocked,
  onBack,
  label,
  disabled,
  onPress,
  wide,
  tour,
}: {
  trouble?: Trouble;
  busy: boolean;
  blocked?: string;
  onBack: () => void;
  label: string;
  disabled?: boolean;
  onPress: () => void;
  wide?: boolean;
  tour?: string;
}) {
  if (trouble?.fix === "sign-in")
    return (
      <a
        className={buttonClass({ variant: "primary", size: "big" })}
        href={signInUrl(location.pathname + location.search)}
      >
        Sign in
      </a>
    );
  const fix = trouble && (trouble.fix || { label: "Back", run: onBack });
  const off = busy || (!fix && disabled);
  return (
    <Button
      variant="primary"
      size="big"
      wide={!fix && wide}
      data-tour={fix ? undefined : tour}
      aria-disabled={off || undefined}
      blocked={trouble && !trouble.fix ? undefined : blocked}
      onClick={() => {
        if (!off) (fix ? fix.run : onPress)();
      }}
    >
      {fix ? fix.label : label}
    </Button>
  );
}

function Tiles({
  hollows,
  work,
  label,
}: {
  hollows: Hollow[];
  work: PairWork;
  label: string;
}) {
  return (
    <fieldset className="grind-pair__rings" disabled={work.locked}>
      <legend className="sr-only">{label}</legend>
      {hollows.map(({ id }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === work.hollow}
          data-tour={
            work.least > 1 && id === work.hollow ? "grind-change" : undefined
          }
          onClick={() => {
            feel("tick");
            // The number of passes belongs to the hollow it was set for.
            work.keep({
              note: work.draft.note,
              hollow: id === work.asked ? undefined : id,
            });
          }}
        >
          <Ring id={id} />
          {inches(id)}
        </button>
      ))}
    </fieldset>
  );
}

/** Five hollows around the one that was asked for, and the rest of the catalog behind them. */
export function HollowTiles({
  catalog,
  work,
}: {
  catalog: Hollow[];
  work: PairWork;
}) {
  const near = nearest(catalog, work.asked, work.hollow);
  const others = catalog.filter((item) => !near.includes(item));
  return (
    <div data-tour="grind-actual">
      <Tiles hollows={near} work={work} label="Hollow" />
      {others.length > 0 && (
        <details className="grind-pair__other">
          <summary className={buttonClass({ wide: true })}>
            Other hollows
            <ChevronDown aria-hidden />
          </summary>
          <Tiles hollows={others} work={work} label="Other hollows" />
        </details>
      )}
    </div>
  );
}

export function PassStep({
  work,
  meter = true,
}: {
  work: PairWork;
  meter?: boolean;
}) {
  const { passes, least, locked, draft, keep, valid, ring, left, usage } = work;
  const step = (by: number) => {
    feel("tick");
    keep({
      ...draft,
      passes: String(
        Math.min(
          MOST_PASSES,
          Math.max(least, (Number.isFinite(passes) ? passes : least) + by),
        ),
      ),
    });
  };
  const stays =
    ring && ring.remaining > 0 ? Math.max(0, 1 - usage / ring.remaining) : 0;
  const at = (share: number) => ({ "--at": share }) as CSSProperties;
  return (
    <>
      <div className="grind-pair__step" data-tour="grind-passes">
        <IconButton
          label="One pass less"
          disabled={locked || passes <= least}
          onClick={() => step(-1)}
        >
          <Minus aria-hidden />
        </IconButton>
        <label>
          <input
            aria-label={PASSES_PER_BLADE}
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={draft.passes ?? String(passes)}
            disabled={locked}
            aria-invalid={!valid || undefined}
            onFocus={({ target }) => target.select()}
            onChange={({ target }) =>
              keep({ ...draft, passes: target.value.replace(/\D/g, "") })
            }
            onBlur={() =>
              draft.passes !== undefined &&
              keep({ ...draft, passes: leftPasses(draft.passes, least) })
            }
          />
          <span aria-hidden="true">
            {passes === 1 ? passesWord(1).replace(/^\d+\s/u, "") : PASSES}
          </span>
        </label>
        <IconButton
          label="One pass more"
          disabled={locked || passes >= MOST_PASSES}
          onClick={() => step(1)}
        >
          <Plus aria-hidden />
        </IconButton>
      </div>
      {meter && ring && left !== undefined && (
        <div className="grind-pair__meter" aria-hidden="true">
          <i data-left="" style={at(stays - 1)} />
          <i data-held="" style={at(stays)} />
        </div>
      )}
      <p className="grind-pair__life" data-tour="grind-usage">
        <span>{cycles(usage)}</span>
        <span>
          {left === undefined
            ? "Not on offer"
            : left >= 0
              ? `${left} left after`
              : `${cycles(-left)} past its life`}
        </span>
      </p>
    </>
  );
}

export function NoteField({ work, note }: { work: PairWork; note: string }) {
  return (
    <TextField
      label="Note for sharpeners"
      maxLength={200}
      autoComplete="off"
      value={work.draft.note ?? note}
      disabled={work.locked}
      onChange={({ target }) =>
        work.keep({ ...work.draft, note: target.value })
      }
    />
  );
}
