import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useRef } from "react";
import { SUSPENDED } from "../../../src/copy";
import { plural } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { AppPage } from "../shell";
import { hasNeeds, NeedRows } from "./alerts";
import { type Home, useGameRead } from "./data";
import { DutiesPanel } from "./duties";
import type { ScreenProps } from "./frame";
import { ListNudge } from "./game-actions";
import { GameChanges } from "./game-changes";
import { OpenGame } from "./gameday";
import { Hero } from "./hero";
import { ListFailure, Page } from "./home";
import { arrival, type Game } from "./ops";
import { Jersey } from "./parts";
import { RollCall } from "./roll-call";
import { defaultStep, type GameStep, Steps } from "./steps";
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
  if (
    gameRead.error &&
    (!game ||
      ("status" in gameRead.error &&
        [401, 403, 404].includes(Number(gameRead.error.status))))
  ) {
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
  const open = (tab: GameStep) => ({
    to: "/apps/gameday/$gameId" as const,
    params: { gameId: game.id },
    search: scopedSearch(search, guild, { tab }),
  });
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
      <Hero game={game} />
      <div className="app-content gd-work">
        <GameChanges props={screen} />
        <div className="gd-frame" data-aside="">
          <div className="gd-main">
            {roll ? (
              <RollCall {...screen} />
            ) : (
              <>
                <div className="gd-day-open" data-tour="gd-who">
                  <h2>
                    {step === "after"
                      ? game.result?.result || "Game over"
                      : `${plural(standing.in, "player")} in`}
                  </h2>
                  <Link className="button button--primary" {...open(step)}>
                    {step === "after" ? "Open wrap-up" : "Open lineup"}{" "}
                    <ArrowRight aria-hidden size={18} />
                  </Link>
                </div>
                <Steps home step={step} onStep={screen.onStep} game={game} />
                {details}
              </>
            )}
          </div>
          <aside className="gd-aside">
            {game.roster && <RinkPanel props={screen} />}
            {roll && (
              <>
                <Steps home step={step} onStep={screen.onStep} game={game} />
                {details}
              </>
            )}
          </aside>
        </div>
      </div>
    </AppPage>
  );
}
