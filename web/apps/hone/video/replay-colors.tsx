import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  Field,
  Form,
  ListRow,
  Modal,
  Notice,
  Options,
  RowList,
} from "../../../../packages/ui/src";
import { refusalWords } from "../../../../packages/ui/src/states";
import type {
  KitChange,
  StudyKits,
} from "../../../../src/team/coaching/learning-types";
import {
  shirtColors,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { when } from "../../../ui";
import { SideTask } from "../../step";
import type { HubData } from "../data";

type Editor = {
  busy: boolean;
  save: (body: KitChange) => Promise<boolean>;
};

type Selection = {
  home?: number;
  away?: number;
  clear?: boolean;
  /** Both sides are ours. */
  both?: boolean;
  confirmed: boolean;
};

function saved({ home, away, both }: StudyKits) {
  if (both) return "Both are ours";
  if (validColor(home) && validColor(away) && home !== away)
    return `Home ${shirtColors[home]?.toLowerCase()}, away ${shirtColors[away]?.toLowerCase()}`;
}

// The recording is the only source of choices. Keep a saved pair removable
// even if there are no longer two observable colors to choose from.
function eligible(row: StudyKits) {
  if (
    !row.id ||
    !row.version ||
    (row.ourSide !== "home" && row.ourSide !== "away")
  )
    return [];
  const choices = [...new Set(row.choices.filter(validColor))];
  return choices.length >= 2 || saved(row) || row.mayBeBoth
    ? [{ ...row, choices }]
    : [];
}

export function colorReview(
  opened: StudyKits,
  current: StudyKits,
  selection: Selection,
) {
  const { id, version, choices } = opened;
  const stale = JSON.stringify(opened) !== JSON.stringify(current);
  const { home, away, clear, both, confirmed } = selection;
  let change: KitChange | undefined;
  if (!stale && id && version) {
    if (clear && saved(opened))
      change = { action: "study-colors", id, version, home: null, away: null };
    else if (!clear && both) {
      if (opened.mayBeBoth && !opened.both)
        change = { action: "study-colors", id, version, home: 0, away: 0 };
    } else if (
      !clear &&
      validColor(home) &&
      validColor(away) &&
      home !== away &&
      choices.includes(home) &&
      choices.includes(away) &&
      (home !== opened.home || away !== opened.away)
    )
      change = { action: "study-colors", id, version, home, away };
  }
  // Nothing about lineups comes of saying both are ours, so it asks for no consent.
  const agreed = confirmed || (!clear && !!both);
  return { stale, valid: !!change, body: agreed ? change : undefined };
}

function gameLabel(row: StudyKits) {
  return `${row.title || "Game"}, ${when(row.startsAt)}`;
}

export function ReplayColors({
  data,
  busy,
  save,
  fallback,
}: Editor & {
  data: Pick<HubData, "hone" | "plus" | "studyKits">;
  fallback?: RefObject<HTMLElement | null>;
}) {
  const [active, open] = useState<StudyKits>();
  const [all, expand] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const games =
    data.hone && data.plus ? data.studyKits?.flatMap(eligible) : undefined;
  const current = games?.find((g) => g.id === active?.id);
  useLayoutEffect(() => {
    if (current) return;
    if (active) open(undefined);
    // Clearing a saved pair can also remove the recording from this list.
    if (opener.current && !opener.current.isConnected) {
      const target = heading.current ?? fallback?.current;
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) target?.focus();
      });
    }
    opener.current = null;
  }, [active, current, fallback]);
  if (!games?.length) return null;
  return (
    <section className="hv-stack">
      <h2 ref={heading} tabIndex={-1}>
        Replay colors
      </h2>
      <RowList label="Replay colors" cells={{ action: true }}>
        {(all ? games : games.slice(0, 3)).map((row) => {
          const pair = saved(row);
          const action = !pair
            ? "Set colors"
            : row.choices.length < 2 && !row.mayBeBoth
              ? "Clear colors"
              : "Edit colors";
          return (
            <ListRow
              key={row.id}
              item={row.id}
              className="hv-job"
              name={row.title || "Game"}
              meta={
                <>
                  <span>
                    {when(row.startsAt)}
                    {!row.both && `, we’re ${row.ourSide}`}
                  </span>
                  {pair && <span>{pair}</span>}
                </>
              }
              action={
                <Button
                  variant="secondary"
                  aria-label={`${action} for ${gameLabel(row)}`}
                  aria-haspopup="dialog"
                  disabled={busy && active?.id !== row.id}
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    open(row);
                  }}
                >
                  {action}
                </Button>
              }
            />
          );
        })}
      </RowList>
      {games.length > 3 && (
        <Button
          variant="quiet"
          disabled={busy}
          aria-expanded={all}
          onClick={() => expand(!all)}
        >
          {all ? "Show fewer games" : `Show all ${games.length} games`}
        </Button>
      )}
      {active && current && (
        <ColorDialog
          opened={active}
          current={current}
          busy={busy}
          save={save}
          close={() => open(undefined)}
        />
      )}
    </section>
  );
}

function ColorDialog({
  opened,
  current,
  busy,
  save,
  close,
}: Editor & { opened: StudyKits; current: StudyKits; close: () => void }) {
  const [selection, choose] = useState<Selection>({
    confirmed: false,
    clear: opened.choices.length < 2 && !opened.mayBeBoth,
    both: opened.both,
  });
  const [expired, expire] = useState(false);
  const [status, setStatus] = useState<"saving" | "retry" | "failed">();
  const [why, setWhy] = useState<unknown>();
  const locked = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const consent = useRef<HTMLInputElement>(null);
  const pending = busy || status === "saving";
  const review = colorReview(opened, current, selection);
  const stale = expired || review.stale;
  const pair = saved(opened);
  const clearing = selection.clear;

  useLayoutEffect(() => {
    // A later refresh must not revive a confirmation the user saw expire.
    if (review.stale) expire(true);
    if (pending) return;
    if ((stale || clearing) && cancel.current) {
      // Keep the game visible when the edit form becomes a short confirmation.
      cancel.current.focus({ preventScroll: true });
      cancel.current.closest('[role="dialog"]')?.scrollTo(0, 0);
    } else if (status === "retry") consent.current?.focus();
  }, [review.stale, stale, clearing, pending, status]);

  async function submit() {
    if (stale || !review.body || pending || locked.current) return;
    locked.current = true;
    setStatus("saving");
    try {
      if (await save(review.body)) close();
      else {
        choose({ ...selection, confirmed: false });
        setStatus("retry");
      }
    } catch (error) {
      setWhy(error);
      setStatus("failed");
      choose({ ...selection, confirmed: false });
    } finally {
      locked.current = false;
    }
  }

  // The form stands at the side; only the question lies over the page.
  const Layer = clearing ? Modal : SideTask;
  return (
    <Layer
      title={clearing ? "Clear replay colors?" : "Replay colors"}
      busy={pending}
      initialFocus={clearing ? cancel : undefined}
      onClose={close}
      footer={
        <>
          <Button ref={cancel} disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button
            variant={clearing ? "danger" : "primary"}
            disabled={pending || stale || !review.body}
            onClick={submit}
          >
            {clearing ? "Clear colors" : "Confirm colors"}
          </Button>
        </>
      }
    >
      {stale ? (
        <Notice tone="warning">Game changed. Reopen replay colors.</Notice>
      ) : (
        <Form className="stack" onSubmit={(e) => e.preventDefault()}>
          <strong>
            {gameLabel(opened)}
            {!(selection.both ?? opened.both) && `, we’re ${opened.ourSide}`}
          </strong>
          {pair && (
            <div className="spread">
              <span>{pair}</span>
              {!clearing && (
                <Button
                  variant="quiet"
                  disabled={pending}
                  onClick={() => choose({ clear: true, confirmed: false })}
                >
                  Clear saved colors
                </Button>
              )}
            </div>
          )}
          {!clearing && opened.mayBeBoth && (
            <Checkbox
              label="Both are ours"
              disabled={pending}
              checked={!!selection.both}
              onCheckedChange={(both) =>
                choose({ ...selection, both, confirmed: false })
              }
            />
          )}
          {!clearing &&
            !selection.both &&
            opened.choices.length >= 2 &&
            (["home", "away"] as const).map((side) => (
              <Field
                key={side}
                label={side === "home" ? "Home sweater" : "Away sweater"}
              >
                <Options
                  empty="Choose color"
                  required
                  disabled={pending}
                  value={selection[side] ?? ""}
                  options={opened.choices
                    .filter(
                      (c) => c !== selection[side === "home" ? "away" : "home"],
                    )
                    .map((c) => ({
                      id: String(c),
                      name: shirtColors[c] ?? "",
                    }))}
                  onChange={(e) =>
                    choose({
                      ...selection,
                      [side]: Number(e.currentTarget.value) || undefined,
                      confirmed: false,
                    })
                  }
                />
              </Field>
            ))}
          {(clearing || !selection.both) && (
            <Checkbox
              ref={consent}
              label={
                clearing
                  ? "Stop using this replay’s shared ice for lineup suggestions"
                  : "Use time together across games for lineup suggestions"
              }
              disabled={pending || !review.valid}
              checked={selection.confirmed}
              onCheckedChange={(confirmed) =>
                choose({ ...selection, confirmed })
              }
            />
          )}
          {status === "failed" && (
            <Notice tone="error">{refusalWords(why)}</Notice>
          )}
        </Form>
      )}
    </Layer>
  );
}
