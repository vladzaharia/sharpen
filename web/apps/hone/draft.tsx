import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  DescriptionList,
  Disclosure,
  KeyValue,
  Sheet,
} from "../../../packages/ui/src";
import { counted } from "../../../src/copy";
import { slotTitle } from "../../../src/team/lineup-slots";
import type { DraftInsights } from "../../../src/team/smartmatch/insights";
import {
  draftReasons,
  draftSummary,
} from "../../../src/team/smartmatch/reasons";
import type { Game } from "../gameday/ops";
import { HoneLink } from "./entry";

type Props = {
  game: Game;
  onSwap: (a: string, b: string, version: number) => void;
  disabled: boolean;
};

export function DraftCheck(props: Props) {
  const { game } = props;
  const draft = game.draftInsights;
  if (
    !draft ||
    game.roster?.revision !== draft.revision ||
    game.team?.coaching === false ||
    game.honeEnabled === false ||
    game.method !== "smart"
  )
    return null;
  // A poll can change who moves, even with the same two slot names.
  const key = JSON.stringify([
    game.id,
    draft.revision,
    draft.evidenceVersion,
    draft.alternative,
  ]);
  return <CurrentDraft key={key} {...props} draft={draft} />;
}

function CurrentDraft({
  game,
  draft,
  disabled,
  onSwap,
}: Props & { draft: DraftInsights }) {
  const [open, show] = useState(false);
  return (
    <>
      <Button
        variant="quiet"
        className="hone-draft-check"
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <span>Why these lines</span>
        <span className="hone-draft-compact">
          {draft.open ? `${draft.open} open` : counted(draft.skaters, "skater")}
        </span>
        <span className="hone-draft-wide">{draftSummary(draft)}</span>
        <ChevronRight size={17} aria-hidden />
      </Button>
      {open && (
        <DraftSheet draft={draft} game={game} onClose={() => show(false)}>
          {draft.alternative && (
            <Swap
              game={game}
              draft={draft}
              disabled={disabled}
              onSwap={(from, to, version) => {
                show(false);
                onSwap(from, to, version);
              }}
            />
          )}
          {draft.matchup && (
            <Matchup team={game.teamId} matchup={draft.matchup} />
          )}
        </DraftSheet>
      )}
    </>
  );
}

export function DraftSheet({
  draft,
  game,
  onClose,
  children,
}: {
  draft: DraftInsights;
  game?: Game;
  onClose: () => void;
  children: ReactNode;
}) {
  // Start at the review, even when the first button is a proposed swap.
  const totals = useRef<HTMLElement | null>(null);
  return (
    <Sheet
      title="Why these lines"
      initialFocus={totals}
      onClose={onClose}
      className="hone-draft-sheet"
    >
      <DraftReasons
        draft={draft}
        game={game}
        focusTotals={(node) => {
          totals.current = node?.querySelector("summary") ?? node;
        }}
      />
      {children}
    </Sheet>
  );
}

function playerNames(game: Game) {
  const names = new Map<string, string>();
  const people = new Map(game.people.map((p) => [p.id, p]));
  for (const { slot, personId } of game.roster?.slots ?? []) {
    const person = personId && people.get(personId);
    if (!person) continue;
    const { id, name, number } = person;
    const duplicate =
      number && game.people.some((p) => p.name === name && p.id !== id);
    names.set(slot, duplicate ? `#${number} ${name}` : name);
  }
  return names;
}

export function DraftReasons({
  draft,
  game,
  focusTotals,
}: {
  draft: DraftInsights;
  game?: Game;
  focusTotals?: (node: HTMLElement | null) => void;
}) {
  const lines = draftReasons(draft);
  const names =
    game?.roster?.revision === draft.revision ? [...playerNames(game)] : [];
  const totals = [
    counted(draft.skaters, "skater"),
    counted(draft.goalies, "goalie"),
    draft.locked ? `${draft.locked} locked` : null,
    draft.open ? `${draft.open} open` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const highlights = draft.highlights.map((line) => <p key={line}>{line}</p>);
  return (
    <>
      {lines.length && highlights.length ? (
        <Disclosure
          ref={focusTotals}
          className="hone-draft-total"
          summary={totals}
        >
          {highlights}
        </Disclosure>
      ) : (
        <>
          <p ref={focusTotals} tabIndex={-1} className="hone-draft-total">
            {totals}
          </p>
          {highlights}
        </>
      )}
      {lines.length > 0 && (
        <DescriptionList className="hone-draft-lines">
          {lines.map(({ title, facts }) => {
            const players = names
              .filter(([slot]) => slotTitle(slot) === title)
              .map(([, name]) => name)
              .join(", ");
            return (
              <KeyValue key={title} label={title}>
                {players && <span>{players}</span>}
                <span className="hone-draft-facts">{facts.join(" · ")}</span>
              </KeyValue>
            );
          })}
        </DescriptionList>
      )}
    </>
  );
}

function Matchup({
  team,
  matchup,
}: {
  team: string;
  matchup: NonNullable<DraftInsights["matchup"]>;
}) {
  const { pressure, games, attempts, unclear, reviewedOnly } = matchup;
  return (
    <section className="hone-draft-section">
      <h3>{reviewedOnly ? "Scouting only" : "Opponent matchup"}</h3>
      <p>
        {pressure === "one" ? "One forechecker" : "Two forecheckers"} ·{" "}
        {counted(attempts, reviewedOnly ? "reviewed exit" : "exit")} over{" "}
        {counted(games, "game")}
        {unclear ? ` · ${unclear} unclear` : ""}
      </p>
      <HoneLink staff team={team} section="matchups">
        Head to head
      </HoneLink>
    </section>
  );
}

function Swap({
  game,
  draft,
  disabled,
  onSwap,
}: Props & { draft: DraftInsights }) {
  const [confirm, ask] = useState(false);
  const exchange = useId();
  const { alternative: pair, comparison, tradeoffs } = draft;
  if (!pair) return null;
  const names = playerNames(game);
  const from = names.get(pair.from),
    to = names.get(pair.to);
  if (!from || !to) return null;
  return (
    <section className="hone-draft-section">
      <h3>{tradeoffs[0] ?? "Compare a swap"}</h3>
      <DescriptionList id={exchange} className="hone-draft-exchange">
        <KeyValue label={from}>
          {slotTitle(pair.from)} to {slotTitle(pair.to).toLowerCase()}
        </KeyValue>
        <KeyValue label={to}>
          {slotTitle(pair.to)} to {slotTitle(pair.from).toLowerCase()}
        </KeyValue>
        {comparison && (
          <>
            <KeyValue label="Gain">{comparison.gains.join(" · ")}</KeyValue>
            {comparison.costs.length > 0 && (
              <KeyValue label="Cost">{comparison.costs.join(" · ")}</KeyValue>
            )}
            {comparison.caution && (
              <KeyValue label="Caution">{comparison.caution}</KeyValue>
            )}
          </>
        )}
      </DescriptionList>
      {!comparison &&
        tradeoffs.slice(1).map((line) => <p key={line}>{line}</p>)}
      <Button
        aria-describedby={exchange}
        disabled={disabled}
        onClick={() => ask(true)}
      >
        Swap players
      </Button>
      {confirm && (
        <ConfirmDialog
          title={`Swap ${from} and ${to}?`}
          confirm="Swap"
          disabled={disabled}
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            onSwap(pair.from, pair.to, draft.evidenceVersion);
          }}
        >
          <p>
            Both spots will lock.{" "}
            {game.roster?.published
              ? "Players see the change when you update the lineup."
              : "Players see the lineup when you publish it."}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
