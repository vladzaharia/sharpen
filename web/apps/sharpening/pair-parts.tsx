import { ChevronDown, CircleAlert, Minus, Plus } from "lucide-react";
import type { CSSProperties } from "react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button, IconButton, TextField } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { feel } from "../../../packages/ui/src/feel";
import {
  cycles,
  NOT_ON_OFFER,
  PASSES,
  PASSES_PER_BLADE,
  passes as passesWord,
} from "../../../src/copy";
import type { Hollow } from "../../client";
import { Ring } from "../../hollows/ring";
import { signInUrl } from "../../workspace";
import { Alert } from "./alert";
import { inches } from "./bench/art";
import { Picks } from "./bench/pair";
import { ShortRing } from "./bench/short-ring";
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
  plain = false,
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
  /** Nothing was gained by it, so it does not shine. */
  plain?: boolean;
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
      variant={plain && !fix ? undefined : "primary"}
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

/** The ring picker over a pair's own draft. */
export function HollowTiles({
  catalog,
  rings,
  work,
}: {
  catalog: Hollow[];
  rings?: Parameters<typeof Picks>[0]["rings"];
  work: PairWork;
}) {
  const row = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const tiles = useId();
  // The player's own hollow is the answer nearly always: the others wait behind it.
  const [open, setOpen] = useState(!work.hollow);
  // Where the tiles stand in one row, the chosen one is brought into it.
  useLayoutEffect(() => {
    if (!open) return;
    const chosen = row.current?.querySelector<HTMLElement>(
      `[aria-pressed="true"][data-hollow="${CSS.escape(work.hollow)}"]`,
    );
    const set = chosen?.parentElement;
    if (!chosen || !set || set.scrollWidth <= set.clientWidth) return;
    set.scrollLeft +=
      chosen.getBoundingClientRect().left -
      set.getBoundingClientRect().left -
      (set.clientWidth - chosen.offsetWidth) / 2;
  }, [open, work.hollow]);
  return (
    <div data-tour="grind-actual" ref={row}>
      <div
        className="grind-pair__cut"
        data-tour={work.least > 1 ? "grind-change" : undefined}
      >
        {work.hollow ? (
          <>
            <Ring id={work.hollow} />
            <strong>
              {inches(work.hollow)}
              {work.asked && work.asked !== work.hollow && (
                <small>{`Booked ${inches(work.asked)}`}</small>
              )}
            </strong>
          </>
        ) : (
          <strong>No hollow</strong>
        )}
        <Button
          ref={opener}
          aria-expanded={open}
          aria-controls={open ? tiles : undefined}
          disabled={work.locked}
          onClick={() => setOpen(!open)}
        >
          Hollow
          <ChevronDown aria-hidden />
        </Button>
      </div>
      {open && (
        <div id={tiles} className="grind-pair__picks">
          <Picks
            className="grind-pair__rings"
            catalog={catalog}
            rings={rings}
            booked={work.asked}
            value={work.hollow}
            disabled={work.locked}
            onPick={(id) => {
              feel("tick");
              // The number of passes belongs to the hollow it was set for.
              work.keep({
                note: work.draft.note,
                hollow: id === work.asked ? undefined : id,
              });
              setOpen(false);
              opener.current?.focus();
            }}
          />
        </div>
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
  const { hollow, short } = work;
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
      {meter && short && ring ? (
        <ShortRing hollow={hollow} left={ring.remaining} needed={usage} />
      ) : (
        <>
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
                ? NOT_ON_OFFER
                : left >= 0
                  ? `${left} left after`
                  : `${cycles(-left)} past its life`}
            </span>
          </p>
        </>
      )}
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
