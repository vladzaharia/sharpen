import { useNavigate, useSearch } from "@tanstack/react-router";
import { scopedSearch } from "../../workspace";
import { type Home, useGameRead } from "./data";
import { FailedGate } from "./day/gate";
import { GameNight } from "./day/night";
import { gameLink } from "./game-links";
import { OpenGame } from "./gameday";
import { privateGameUnavailable } from "./ops";
import { defaultStep } from "./steps";

type Today = NonNullable<Home["today"]>;

/** The game of today. Home is polled once, and direct links, saves, offline
 * replay and the Captain's actions all use the same game revision. */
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
  const navigate = useNavigate();
  const gameRead = useGameRead(guild, today.id, false, true);
  const game = gameRead.data;
  if (gameRead.error && (!game || privateGameUnavailable(gameRead.error)))
    return (
      <FailedGate
        error={gameRead.error}
        online={online}
        retry={() => void gameRead.refetch()}
      />
    );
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
      renderHome={(props) => {
        const step = defaultStep(props.game, props.time.nowMs);
        return (
          <GameNight
            home={home}
            game={{
              ...props.game,
              standing: today.standing,
              wrapUp: today.wrapUp,
            }}
            step={step}
            props={{
              ...props,
              step,
              onStep: (tab) =>
                void navigate(gameLink(search, guild, props.game, tab, false)),
            }}
          />
        );
      }}
    />
  );
}
