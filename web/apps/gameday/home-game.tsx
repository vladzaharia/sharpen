import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { SUSPENDED } from "../../../src/copy";
import { plural } from "../../team/format";
import { Sheet } from "../../ui";
import { scopedSearch } from "../../workspace";
import { RallyActions } from "../device/phone";
import { AppPage } from "../shell";
import { hasNeeds, NeedRows } from "./alerts";
import { type Home, useGameRead } from "./data";
import { DutiesPanel } from "./duties";
import type { ScreenProps } from "./frame";
import { ListNudge, useGameActions } from "./game-actions";
import { GameChanges } from "./game-changes";
import { GameExtras } from "./game-extras";
import { GameLinks, gameLink, rallyPlaceLink } from "./game-links";
import { OpenGame } from "./gameday";
import { Hero } from "./hero";
import { ListFailure, Page } from "./home";
import { arrival, type Game, privateGameUnavailable } from "./ops";
import { Jersey } from "./parts";
import { RollCall } from "./roll-call";
import { defaultStep, type GameStep } from "./steps";
import { RinkPanel } from "./tactics";
import { WatchPanel } from "./watch-panel";

type Today = NonNullable<Home["today"]>;
type DayGame = Game & { standing: Today["standing"] };

/** Who the Captain still has to chase: maybes, players who have not replied, and who is running late. */
function NeedsPanel({
  game,
  guild,
  online,
  roll,
  beforeStart,
}: {
  roll: boolean;
  beforeStart: boolean;
  game: DayGame;
  guild: string;
  online: boolean;
}) {
  const search = useSearch({ strict: false });
  const people = new Map(game.people.map((person) => [person.id, person]));
  const maybe = game.answers.flatMap((answer) => {
    const person = people.get(answer.personId);
    return answer.status === "maybe" && person ? [person] : [];
  });
  const late = roll
    ? []
    : game.answers.flatMap((answer) => {
        const person = people.get(answer.personId);
        const timing = arrival(answer);
        return timing && person ? [{ person, timing }] : [];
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
        <h2 id="needs-you">Needs you</h2>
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
            {beforeStart && (
              <ListNudge
                replies={!roll}
                gameId={game.id}
                count={nudge.count}
                guild={guild}
                timeZone={game.timeZone}
                online={online}
              />
            )}
          </li>
        )}
        {suspended.length > 0 && (
          <li className="gd-need">
            <Link
              className="gd-need-link"
              to="/apps/gameday/team/$view"
              params={{ view: "discipline" }}
              search={scopedSearch(search, guild, { team: game.teamId })}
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
        {late.map(({ person, timing }) => (
          <li key={person.id} className="gd-need">
            <span className="gd-line-label">{timing}</span>
            <span className="gd-cells">
              <span className="gd-cell">
                <Jersey number={person.number} size={24} />
                <span>{person.name}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A current game is still Home. Poll Home once and let direct links, saves,
 * offline replay and the captain's actions use the same game revision. */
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
  const search = useSearch({ strict: false });
  const gameRead = useGameRead(guild, today.id, false, true);
  const game = gameRead.data;
  if (gameRead.error && (!game || privateGameUnavailable(gameRead.error))) {
    return (
      <Page>
        <ListFailure
          online={online}
          error={gameRead.error}
          retry={() => void gameRead.refetch()}
        />
      </Page>
    );
  }
  const current =
    game &&
    game.teamId === home.team.id &&
    game.viewer.discordId === home.viewer.discordId &&
    game.revision >= today.revision
      ? game
      : {
          ...today,
          guildId: guild,
          viewer: home.viewer,
          csrf: home.csrf,
          timeZone: home.timeZone,
          serverClock: home.serverClock,
        };
  return (
    <OpenGame
      game={current}
      guild={guild}
      online={online}
      exit={{
        to: "/apps/gameday",
        search: scopedSearch(search, guild, { team: home.team.id }),
      }}
      renderHome={(props) => <Day props={props} standing={today.standing} />}
    />
  );
}

function Day({
  props,
  standing,
}: {
  props: ScreenProps;
  standing: Today["standing"];
}) {
  const { game, guild, online } = props;
  const { nowMs: now, beforeStart } = props.time;
  const step = defaultStep(game, now);
  const roll = step === "roll";
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const gameActions = useGameActions(props);
  const [options, setOptions] = useState(false);
  const open = (tab: GameStep) => gameLink(search, guild, game, tab, false);
  const screen = {
    ...props,
    step,
    onStep: (tab: GameStep) => void navigate(open(tab)),
  };
  const details = (
    <>
      <NeedsPanel
        game={{ ...game, standing }}
        guild={guild}
        online={online}
        roll={roll}
        beforeStart={beforeStart}
      />
      <DutiesPanel
        guild={guild}
        team={game.teamId}
        gameId={game.id}
        count={standing.duties}
        beforeStart={beforeStart}
        people={game.people.map(({ id, name, number }) => ({
          id,
          name,
          number,
        }))}
      />
      <WatchPanel players={game.watch} before={beforeStart} />
    </>
  );
  return (
    <AppPage className="gd-page">
      <Hero
        game={game}
        rinkAction={rallyPlaceLink(guild, game.teamId, game, "hero")}
        replies={online && !roll && game.people.length ? standing : undefined}
      />
      <div className="app-content gd-work">
        <GameLinks props={screen} onOptions={() => setOptions(true)} />
        <GameChanges props={screen} />
        <GameExtras props={screen} />
        <div className="gd-frame" data-aside="" data-board="">
          <div className="gd-main">
            {online && <RallyActions game={game} rollCall={roll} />}
            <RinkPanel props={screen} />
          </div>
          <aside className="gd-aside">
            {roll ? (
              <RollCall {...screen} />
            ) : (
              <div className="gd-day-open" data-tour="gd-who">
                <h2 data-tour={beforeStart ? "gd-reply-counts" : undefined}>
                  {step === "after"
                    ? "Game over"
                    : `${plural(standing.in, "player")} in`}
                </h2>
                {step === "after" && (
                  <Link className="button button--primary" {...open("after")}>
                    Open wrap-up
                  </Link>
                )}
              </div>
            )}
            {details}
          </aside>
        </div>
      </div>
      {options && (
        <Sheet title="Options" onClose={() => setOptions(false)}>
          {gameActions.menu(() => setOptions(false))}
        </Sheet>
      )}
      {gameActions.layers}
    </AppPage>
  );
}
