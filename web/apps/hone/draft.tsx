import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  Button,
  ConfirmDialog,
  DescriptionList,
  Disclosure,
  KeyValue,
} from "../../../packages/ui/src";
import { counted } from "../../../src/copy";
import { dayLabel } from "../../../src/core/game-clock";
import { lineupKey } from "../../../src/team/coaching/rating-types";
import { lineDrills, unitOf } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { filmClock } from "../../../src/team/film-facts";
import { slotTitle } from "../../../src/team/lineup-slots";
import type { DraftInsights } from "../../../src/team/smartmatch/insights";
import {
  type DraftLine,
  type DraftRoster,
  draftLabels,
  draftReasons,
  draftSummary,
  groupLabel,
  hubNames,
} from "../../../src/team/smartmatch/reasons";
import type { UnitReview } from "../../../src/team/smartmatch/unit-review";
import type { Game } from "../gameday/ops";
import { SideTask } from "../step";
import { HoneLink } from "./entry";
import { Rated, RateFrom } from "./rated";

type Props = {
  game: Game;
  onSwap: (a: string, b: string, version: number) => void;
  /** The sheet was opened and shows a swap. */
  onOffer: (version: number, revision: number) => void;
  disabled: boolean;
};

type ReviewProps = {
  draft: DraftInsights;
  game?: Game;
  /** Only the staff hub supplies a team without an editable roster. */
  team?: string;
  opponent?: string;
  next?: string;
  roster?: DraftRoster;
};

function current(game: Game, draft: DraftInsights) {
  return (
    !!game.team &&
    game.team.id === game.teamId &&
    game.team.coaching !== false &&
    game.team.hone !== "training" &&
    game.honeEnabled !== false &&
    game.lineupEnabled !== false &&
    game.method === "smart" &&
    Number.isSafeInteger(draft.revision) &&
    game.roster?.revision === draft.revision &&
    game.draftInsights?.revision === draft.revision &&
    game.draftInsights.evidenceVersion === draft.evidenceVersion
  );
}

export function DraftCheck(props: Props) {
  const { game } = props;
  const draft = game.draftInsights;
  if (!draft || !current(game, draft)) return null;
  // A poll can change who moves, even with the same two slot names.
  const key = JSON.stringify([
    game.id,
    game.teamId,
    game.team?.hone,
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
  onOffer,
}: Props & { draft: DraftInsights }) {
  const [open, show] = useState(false);
  const offered =
    !!draft.alternative &&
    Number.isSafeInteger(draft.evidenceVersion) &&
    ((!draft.comparison?.review && !draft.comparison?.related?.length) ||
      game.team?.hone === "plus");
  return (
    <>
      <Button
        variant="quiet"
        className="hone-draft-check"
        aria-haspopup="dialog"
        onClick={() => {
          show(true);
          if (offered) onOffer(draft.evidenceVersion as number, draft.revision);
        }}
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
          {offered && (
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
        </DraftSheet>
      )}
    </>
  );
}

export function DraftSheet({
  onClose,
  children,
  ...review
}: ReviewProps & {
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <SideTask title="Why these lines" onClose={onClose}>
      <div className="stack hone-draft-sheet">
        <DraftReasons {...review} />
        {children}
      </div>
    </SideTask>
  );
}

function playerNames(game: Game) {
  return new Map(draftLabels(game.roster?.slots ?? [], game.people));
}

export function DraftReasons({
  draft,
  game,
  team: hubTeam,
  next,
  roster,
  opponent,
}: ReviewProps & {}) {
  if (game && !current(game, draft)) return null;
  const versioned = Number.isSafeInteger(draft.evidenceVersion);
  const names = !versioned
    ? undefined
    : game
      ? playerNames(game)
      : hubNames(draft, hubTeam, next, roster);
  const team =
    versioned && (game ? game.team?.hone === "plus" && game.teamId : hubTeam);
  const lines = draftReasons({
    ...draft,
    lines: team
      ? draft.lines
      : draft.lines?.map((line) => ({ ...line, connected: undefined })),
  });
  const swap = draft.alternative;
  const proposed = swap && draft.comparison?.review;
  const related = swap ? draft.comparison?.related : undefined;
  const totals = [
    counted(draft.skaters, "skater"),
    counted(draft.goalies, "goalie"),
    draft.locked ? `${draft.locked} locked` : null,
    draft.open ? `${draft.open} open` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const highlights = draft.highlights.map((line) => <p key={line}>{line}</p>);
  return (
    <>
      {lines.length && highlights.length ? (
        <Disclosure className="hone-draft-total" summary={totals}>
          {highlights}
        </Disclosure>
      ) : (
        <>
          <p tabIndex={-1} className="hone-draft-total">
            {totals}
          </p>
          {highlights}
        </>
      )}
      {lines.length > 0 && (
        <DescriptionList className="hone-draft-lines">
          {lines.map(({ title, facts }, i) => {
            const connected = draft.lines?.[i]?.connected;
            const players = [...(names ?? [])]
              .filter(([slot]) => slotTitle(slot) === title)
              .map(([, name]) => name);
            return (
              <KeyValue key={title} label={title}>
                {players.length > 0 &&
                  players.length === draft.lines?.[i]?.filled && (
                    <span>{players.join(", ")}</span>
                  )}
                <span className="hone-draft-facts">{facts.join(", ")}</span>
                {team && connected && (
                  <Sighting team={team} connected={connected} names={names} />
                )}
              </KeyValue>
            );
          })}
        </DescriptionList>
      )}
      {team && (!!draft.units?.length || proposed || !!related?.length) && (
        <section className="hone-draft-section">
          <div className="hone-draft-heading">
            <h3>Past plays together</h3>
            <span className="hone-draft-facts">Manual review only</span>
          </div>
          <ul className="hone-draft-units">
            {draft.units?.map((unit) => (
              <Unit
                key={JSON.stringify([unit.slots, unit.key])}
                unit={unit}
                team={team}
                names={names}
              />
            ))}
            {proposed && (
              <Unit unit={proposed} team={team} names={names} swap={swap} />
            )}
            {related?.map((unit) => (
              <Unit
                key={JSON.stringify(["formed", unit.slots, unit.key])}
                unit={unit}
                team={team}
                names={names}
                swap={swap}
              />
            ))}
          </ul>
        </section>
      )}
      {team && draft.matchup && (
        <Matchup
          team={team}
          matchup={draft.matchup}
          opponent={game ? String(game.opponent ?? "").trim() : opponent}
        />
      )}
      {team && <LinePractice team={team} draft={draft} />}
    </>
  );
}

function LinePractice({ team, draft }: { team: string; draft: DraftInsights }) {
  const drills = lineDrills(draft);
  if (!drills.length) return null;
  return (
    <section className="hone-draft-section">
      <h3>Practice together</h3>
      <ul className="hone-draft-units">
        {drills.map(({ i, count, detail, title, cue }) => (
          <li key={`${i}.${detail}`}>
            <div>{cue}</div>
            <HoneLink
              staff
              className="button button--secondary"
              team={team}
              section={i}
              detail={detail}
            >
              {title}, {counted(count, "skater")}
            </HoneLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Names = ReadonlyMap<string, string>;

function Sighting({
  team,
  connected,
  names,
}: {
  team: string;
  connected: NonNullable<DraftLine["connected"]>;
  names?: Names;
}) {
  const { source, at, slots } = connected;
  const scrimmage = source.startsWith("scrimmage-");
  return (
    <HoneLink
      staff
      className="button button--secondary"
      team={team}
      section={scrimmage ? "scrimmages" : "replays"}
      game={scrimmage ? source.slice("scrimmage-".length) : source}
      replay={String(at)}
    >
      Replay {filmClock(at)}, {groupLabel(slots, names)}
    </HoneLink>
  );
}

const outcomes: Partial<Record<Metric, string>> = {
  retrieval: "Completed first passes",
  support: "Clear outlets before the pass",
  press1: "Controlled exits",
  press2: "Controlled exits",
  finish: topics.finish.name,
};

function Unit({
  unit,
  team,
  names,
  swap,
}: {
  unit: UnitReview;
  team: string;
  names?: Names;
  swap?: DraftInsights["alternative"];
}) {
  const { key, slots, hits, seen, example, contrast } = unit;
  const first = slots[0];
  if (!first || !outcomes[key]) return null;
  // Proposed slots describe the destination. Read each occupant from the
  // current roster before the swap, including the skaters who stay put.
  const before = swap
    ? slots.map((s) =>
        s === swap.from ? swap.to : s === swap.to ? swap.from : s,
      )
    : slots;
  return (
    <li>
      <p>
        {swap && "After swap, "}
        {slotTitle(first)}, {groupLabel(before, names)}
      </p>
      <div>
        <h4>{outcomes[key]}</h4>
        <p>
          <strong>
            {hits} of {seen}
          </strong>{" "}
          {unitOf(key, seen)}
        </p>
        <Sample games={unit.games} />
      </div>
      {(example || contrast) && (
        <div className="hone-draft-examples">
          {[example, contrast].map((play) =>
            play ? (
              <HoneLink
                key={play.clip}
                staff
                className="button button--secondary"
                team={team}
                section="example"
                game={play.clip}
                detail={key}
              >
                {play === example ? "Example" : "Contrast"} {filmClock(play.at)}
              </HoneLink>
            ) : null,
          )}
        </div>
      )}
    </li>
  );
}

function Sample({ games }: { games: number }) {
  return <p className="hone-draft-facts">{counted(games, "game")}</p>;
}

const forecheck = { one: "One forechecker", two: "Two forecheckers" };

function Matchup({
  team,
  matchup,
  opponent,
}: {
  team: string;
  matchup: NonNullable<DraftInsights["matchup"]>;
  opponent?: string;
}) {
  const { pressure, games, attempts, matched, reviewedOnly, examples } =
    matchup;
  return (
    <section className="hone-draft-section">
      <div className="hone-draft-heading">
        <h3>{opponent ? `Pressure from ${opponent}` : "Opponent matchup"}</h3>
        {(opponent || reviewedOnly) && (
          <span className="hone-draft-facts">
            {reviewedOnly ? "Scouting only" : "Opponent matchup"}
          </span>
        )}
      </div>
      <div>
        <p>
          {forecheck[pressure]}
          {matched === undefined ? ", " : ` on ${matched} of `}
          {counted(attempts, "exit")}
        </p>
        <Sample games={games} />
      </div>
      {examples?.map((e) => (
        <HoneLink
          key={e.watch}
          staff
          className="button button--secondary"
          team={team}
          section="example"
          game={e.watch}
          detail={e.key}
        >
          {forecheck[e.pressure]}, {dayLabel(e.startsAt, Date.now() / 1000)},{" "}
          {filmClock(e.at)}
        </HoneLink>
      ))}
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
}: Omit<Props, "onOffer"> & { draft: DraftInsights }) {
  const [confirm, ask] = useState(false);
  const exchange = useId();
  const { alternative: pair, comparison, tradeoffs } = draft;
  if (!pair) return null;
  const names = playerNames(game);
  const from = names.get(pair.from),
    to = names.get(pair.to);
  if (!from || !to) return null;
  return (
    <section className="hone-draft-section" data-rated>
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
            {comparison.gains.length > 0 && (
              <KeyValue label="Gain">{comparison.gains.join(", ")}</KeyValue>
            )}
            {comparison.costs.length > 0 && (
              <KeyValue label="Cost">{comparison.costs.join(", ")}</KeyValue>
            )}
            {comparison.caution && (
              <KeyValue label="Caution">{comparison.caution}</KeyValue>
            )}
          </>
        )}
      </DescriptionList>
      {!comparison &&
        tradeoffs.slice(1).map((line) => <p key={line}>{line}</p>)}
      <div className="hone-draft-take">
        <Button
          aria-describedby={exchange}
          disabled={disabled}
          onClick={() => ask(true)}
        >
          Swap players
        </Button>
        <RateFrom guild={game.guildId} team={game.teamId} staff>
          {(data) => {
            // The server rates what it suggests now for the next game.
            const key = lineupKey(game.id, draft);
            const current =
              data.next?.id === game.id &&
              data.draft &&
              key === lineupKey(game.id, data.draft);
            return <Rated kind="lineup" subject={current ? key : undefined} />;
          }}
        </RateFrom>
      </div>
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
