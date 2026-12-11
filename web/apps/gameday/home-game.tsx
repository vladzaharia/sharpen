import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Clock } from "lucide-react";
import { useMemo, useRef } from "react";
import { RULES_TITLE, SUBS, SUSPENDED } from "../../../src/copy";
import { CapacityTicks } from "../../brand";
import { clock } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { hasNeeds, NeedRows } from "./alerts";
import type { Home } from "./data";
import { DutiesPanel } from "./duties";
import { ListNudge } from "./game-actions";
import { gameTitle } from "./gameday";
import { Facts, Hero, useNow } from "./hero";
import { effectiveLineup } from "./lineup-model";
import type { Game } from "./ops";
import { Jersey } from "./parts";
import { defaultStep, type GameStep, Steps, stepStarts } from "./steps";
import { WatchPanel } from "./watch-panel";

type Today = NonNullable<Home["today"]>;
type DayGame = Today & { timeZone: string };

const OPEN = {
  lineup: "Open lineup",
  roll: "Open roll call",
  after: "Open wrap-up",
};

const countdown = (seconds: number) => {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
};

/** What the dock says on a game day: when the next step opens, or where the game stands. */
function dockWords(game: DayGame, step: GameStep, now: number) {
  const starts = stepStarts(game);
  if (step === "lineup")
    return `Roll call opens in ${countdown(starts.roll - now / 1000)}`;
  if (step === "roll")
    return `${game.standing.in} in · ${game.standing.noReply} no reply`;
  const { result } = game;
  return result?.result
    ? `${result.result} ${result.goalsFor}–${result.goalsAgainst}`
    : "Game over";
}

/** The way into the game at the step it is on, with one line on where it stands. */
function useOpen(game: DayGame, guild: string) {
  const now = useNow();
  const step = defaultStep(game, now);
  return {
    words: dockWords(game, step, now),
    link: (
      <Link
        className="button button--primary"
        to="/apps/gameday/$gameId"
        params={{ gameId: game.id }}
        search={scopedSearch({}, guild, { tab: step })}
      >
        {OPEN[step]}
      </Link>
    ),
  };
}

/** The dock of a game day on a phone or tablet: one line, then the way into the game. */
export function HomeGameDock({
  game,
  guild,
}: {
  game: DayGame;
  guild: string;
}) {
  const open = useOpen(game, guild);
  return (
    <>
      <div
        className="gd-dock-line"
        data-line="quiet"
        data-tour-clear
        data-home
        role="status"
      >
        <Clock size={16} aria-hidden />
        <span className="gd-dock-text">{open.words}</span>
      </div>
      <div className="scan-footer">
        <div className="scan-primary">{open.link}</div>
      </div>
    </>
  );
}

/** The same line and button in the header, from desktop width. */
export function HomeGameHead({
  game,
  guild,
}: {
  game: DayGame;
  guild: string;
}) {
  const open = useOpen(game, guild);
  return (
    <div className="gd-head-open">
      <span className="gd-head-words">
        <Clock size={16} aria-hidden />
        {open.words}
      </span>
      {open.link}
    </div>
  );
}

const TITLES: [RegExp, (n: string) => string][] = [
  [/^Goalie$/, () => "In goal"],
  [/^Line (\d+)$/, (n) => `L${n}`],
  [/^Pair (\d+)$/, (n) => `D${n}`],
];
const rowLabel = (title: string) => {
  for (const [pattern, words] of TITLES) {
    const found = pattern.exec(title);
    if (found) return words(found[1] ?? "");
  }
  return null;
};

/** The lineup as it stands, to read: lines and pairs with their players, and who is out. */
function LineupPanel({ game }: { game: DayGame }) {
  const view = game as unknown as Game;
  const people = useMemo(
    () => new Map(game.people.map((person) => [person.id, person])),
    [game.people],
  );
  const groups = useMemo(() => effectiveLineup(view, []).groups, [view]);
  const shown = groups.flatMap((group) => {
    const label = rowLabel(group.title);
    return label ? [{ ...group, label }] : [];
  });
  const skaters = shown.filter(({ title }) => !/^Goalie/.test(title));
  const places = skaters.flatMap(({ rows }) => rows);
  const out = game.answers.flatMap((answer) => {
    const person = people.get(answer.personId);
    return answer.status === "out" && person ? [person] : [];
  });
  return (
    <section
      className="player-panel gd-panel gd-lineup"
      aria-label="Lineup"
      data-tour="gd-who"
    >
      <header className="gd-panel-head">
        <CapacityTicks
          label="Skaters"
          filled={places.filter((row) => row.personId).length}
          capacity={places.length}
        />
      </header>
      <ul className="gd-lines">
        {shown.map((group) => (
          <li key={group.title} className="gd-line" data-kind={group.label[0]}>
            <span className="gd-line-label">{group.label}</span>
            {group.rows.map((row, at) => {
              const person = row.personId ? people.get(row.personId) : null;
              return (
                <span
                  key={row.slot}
                  className="gd-cell"
                  data-pair={
                    group.label[0] === "D" ? (at === 0 ? "l" : "r") : undefined
                  }
                >
                  <Jersey number={person?.number} size={24} />
                  <span className={person ? undefined : "gd-open"}>
                    {person?.name ?? "Open"}
                  </span>
                </span>
              );
            })}
          </li>
        ))}
        {out.length > 0 && (
          <li className="gd-line gd-line--out">
            <span className="gd-line-label">Out</span>
            {out.map((person) => (
              <span key={person.id} className="gd-cell">
                <Jersey number={person.number} size={24} />
                <span>{person.name}</span>
              </span>
            ))}
          </li>
        )}
      </ul>
    </section>
  );
}

/** Who the Captain still has to chase: maybes, players who have not replied, and who is running late. */
function NeedsPanel({
  game,
  guild,
  online,
}: {
  game: DayGame;
  guild: string;
  online: boolean;
}) {
  const people = new Map(game.people.map((person) => [person.id, person]));
  const maybe = game.answers.flatMap((answer) => {
    const person = people.get(answer.personId);
    return answer.status === "maybe" && person ? [person] : [];
  });
  const late = game.answers.flatMap((answer) => {
    const person = people.get(answer.personId);
    return answer.runningLateAt && person
      ? [{ person, at: answer.runningLateAt }]
      : [];
  });
  const { nudge } = game.standing;
  // Once an alert has been here, the panel stays while it is answered, so the page never jumps.
  const alerted = useRef(false);
  if (hasNeeds(game)) alerted.current = true;
  const suspended = game.people.filter((person) => person.suspended);
  if (
    !maybe.length &&
    !nudge.count &&
    !late.length &&
    !suspended.length &&
    !alerted.current
  )
    return null;
  return (
    <section
      className="player-panel gd-panel gd-needs"
      aria-labelledby="needs-you"
    >
      <header className="gd-panel-head">
        <h3 id="needs-you">Needs you</h3>
      </header>
      <ul className="gd-need-rows">
        <NeedRows game={game} guild={guild} online={online} />
        {maybe.length > 0 && (
          <li className="gd-need">
            <span className="gd-line-label">Maybe</span>
            <span className="gd-cells">
              {maybe.map((person) => (
                <span key={person.id} className="gd-cell">
                  <Jersey number={person.number} size={24} />
                  <span>{person.name}</span>
                </span>
              ))}
            </span>
          </li>
        )}
        {nudge.count > 0 && (
          <li className="gd-need">
            <span className="gd-line-label">No reply</span>
            <span className="gd-cells">
              {nudge.people.map((person) => (
                <span key={person.id} className="gd-cell">
                  <Jersey number={person.number} size={24} />
                  <span>{person.name}</span>
                </span>
              ))}
              {nudge.count > nudge.people.length && (
                <span className="gd-more">
                  +{nudge.count - nudge.people.length}
                </span>
              )}
            </span>
            <ListNudge
              gameId={game.id}
              count={nudge.count}
              guild={guild}
              timeZone={game.timeZone}
              online={online}
            />
          </li>
        )}
        {suspended.length > 0 && (
          <li className="gd-need">
            <Link
              className="gd-need-link"
              to="/apps/gameday/team/$view"
              params={{ view: "discipline" }}
              search={scopedSearch({}, guild, { team: game.teamId })}
            >
              <span className="gd-line-label">{SUSPENDED}</span>
              <span className="gd-cells">
                {suspended.map((person) => (
                  <span key={person.id} className="gd-cell">
                    <Jersey number={person.number} size={24} />
                    <span>{person.name}</span>
                  </span>
                ))}
              </span>
            </Link>
          </li>
        )}
        {late.map(({ person, at }) => (
          <li key={person.id} className="gd-need">
            <span className="gd-line-label">Running late</span>
            <span className="gd-cells">
              <span className="gd-cell">
                <Jersey number={person.number} size={24} />
                <span>{person.name}</span>
              </span>
              <span className="gd-more">{clock(at, game.timeZone)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Home on a game day: the game, its steps and lineup, who needs the Captain, and the way to Games and Players. */
export function HomeGame({
  home,
  today,
  guild,
  online,
}: {
  home: Home;
  today: Today;
  guild: string;
  online: boolean;
}) {
  const game: DayGame = { ...today, timeZone: home.timeZone };
  const now = useNow();
  const navigate = useNavigate();
  const step = defaultStep(game, now);
  const open = (next: GameStep) =>
    void navigate({
      to: "/apps/gameday/$gameId",
      params: { gameId: game.id },
      search: scopedSearch({}, guild, { tab: next }),
    });
  const views = scopedSearch({}, guild, { team: home.team.id });
  return (
    <div className="gd-day">
      <h2 className="sr-only">{gameTitle(game)}</h2>
      <div className="gd-day-hero">
        <div className="gd-hero">
          <Hero game={game} />
        </div>
        <Facts game={game} />
      </div>
      <div className="gd-day-steps">
        <Steps step={step} onStep={open} game={game} />
      </div>
      {game.roster && <LineupPanel game={game} />}
      <div className="gd-side">
        <NeedsPanel game={game} guild={guild} online={online} />
        <DutiesPanel
          guild={guild}
          team={home.team.id}
          gameId={game.id}
          count={game.standing.duties}
          people={game.people.map((person) => ({
            id: person.id,
            name: person.name,
            number: person.number,
          }))}
        />
        <WatchPanel
          players={game.watch}
          before={now / 1000 < game.startsAt && game.status === "scheduled"}
        />
      </div>
      <nav className="player-panel gd-nav" aria-label="Team">
        <Link
          className="gd-nav-row"
          to="/apps/gameday/team/$view"
          params={{ view: "games" }}
          search={views}
        >
          <strong>Games</strong>
          <ChevronRight size={18} aria-hidden />
        </Link>
        <Link
          className="gd-nav-row"
          to="/apps/gameday/team/$view"
          params={{ view: "players" }}
          search={views}
        >
          <strong>Players</strong>
          <span className="gd-count">{home.players}</span>
          <ChevronRight size={18} aria-hidden />
        </Link>
        <Link
          className="gd-nav-row"
          to="/apps/gameday/team/$view"
          params={{ view: "subs" }}
          search={views}
        >
          <strong>{SUBS}</strong>
          <span className="gd-count">{home.subs}</span>
          <ChevronRight size={18} aria-hidden />
        </Link>
        <Link
          className="gd-nav-row"
          to="/apps/gameday/team/$view"
          params={{ view: "rules" }}
          search={views}
        >
          <strong>{RULES_TITLE}</strong>
          <ChevronRight size={18} aria-hidden />
        </Link>
      </nav>
    </div>
  );
}
