import { Check, X } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import {
  Crest,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../packages/ui/src";
import { move } from "../../../packages/ui/src/motion";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { wearOf } from "../../../packages/ui/src/wear";
import { NO_REPLY, positionsSaid } from "../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { calendarDay } from "../../apps/calendar/dates";
import { ComingRow } from "../../apps/calendar/pane";
import { Cone } from "../../apps/calendar/signs";
import { AheadList, AheadRow } from "../../apps/player/ahead-row";
import type { PlayerGameRow, PlayerProfile, Read } from "../../apps/player/api";
import { isPractice, opponentOf } from "../../apps/player/next/words";
import {
  ANSWER_WORDS,
  dateShort,
  opponentTeam,
  useNow,
  WaitlistLine,
} from "../../apps/player/shared";
import { lineWords } from "./card";
import { useSeasonLinks } from "./links";
import type { SeasonGame } from "./log";

export const togetherWords = (kind: string) =>
  kind === "practice" ? "Next practice together" : "Next game together";

export function positionWords({
  kind,
  positions,
}: Pick<PlayerProfile, "kind" | "positions">) {
  if (kind === "goalie") return "Goalie";
  return positionsSaid(positions);
}

/** The next game with my answer, or with theirs when it is one we share. */
export function NextRow({
  name,
  game,
  answer,
  mine,
  serverClock,
}: {
  name: string;
  game: PlayerGameRow;
  answer?: keyof typeof ANSWER_WORDS | null;
  mine: boolean;
  serverClock: Read<object>["serverClock"];
}) {
  const { Game } = useSeasonLinks();
  const now = useNow(serverClock);
  const zone = game.timeZone ?? DEFAULT_TIMEZONE;
  if (!mine) {
    // With somebody else it reads as the calendar's short rows do.
    const practice = isPractice(game);
    return (
      <Group name={name}>
        <RowList label={name} cells={{ lead: true, fact: true }}>
          <ComingRow
            item={game.id}
            look={{
              paint: "steel",
              name: practice ? `${game.teamName} practice` : opponentOf(game),
              versus: !practice,
              sign: practice ? (
                <Cone />
              ) : (
                <Crest team={opponentTeam(game)} size={32} decorative />
              ),
              states: [
                {
                  sign:
                    answer === "out" ? (
                      <X aria-hidden />
                    ) : (
                      <Check aria-hidden />
                    ),
                  text: answer ? ANSWER_WORDS[answer] : NO_REPLY,
                },
              ],
            }}
            startsAt={game.startsAt}
            zone={zone}
            on={calendarDay(now, zone)}
            open={<Game origin="profile" gameId={game.id} />}
          />
        </RowList>
      </Group>
    );
  }
  return (
    <Group name={name}>
      <AheadList label={name}>
        <AheadRow
          item={game.id}
          now={now}
          startsAt={game.startsAt}
          timeZone={zone}
          title={
            isPractice(game)
              ? `${game.teamName} practice`
              : `vs ${opponentOf(game)}`
          }
          marker={isPractice(game) ? null : opponentTeam(game)}
          place={game.place}
          line={
            mine && game.reconfirm ? (
              "Confirm again"
            ) : mine && game.waitlist ? (
              <WaitlistLine row={game} />
            ) : answer ? (
              ANSWER_WORDS[answer]
            ) : (
              NO_REPLY
            )
          }
          open={<Game origin="profile" gameId={game.id} />}
        />
      </AheadList>
    </Group>
  );
}

export function LastGames({
  games,
  clubs,
}: {
  games: SeasonGame[];
  /** Named on each game when they are over several teams. */
  clubs: { id: string; name: string }[];
}) {
  const { Game } = useSeasonLinks();
  if (!games.length) return null;
  return (
    <Group name="Last games">
      <div className="stride-season__quiet">
        <RowList label="Last games" cells={{ lead: true, fact: true }}>
          {games.toReversed().map((game) => (
            <ListRow
              key={game.id}
              lead={<Crest team={game.opponent} size={32} decorative />}
              open={<Game origin="profile" gameId={game.id} />}
              name={game.opponent.name}
              meta={[
                dateShort(game.startsAt, game.zone),
                clubs.find(({ id }) => id === game.teamId)?.name,
              ]
                .filter(Boolean)
                .join(", ")}
              fact={lineWords(game)}
            />
          ))}
        </RowList>
      </div>
    </Group>
  );
}

/** The others of the team, one tap away. */
export function Crew({
  mates,
  current,
  link,
}: {
  mates: {
    personId: string;
    name: string;
    numeral: string;
    /** The C or the A on the plate. */
    letter?: "C" | "A";
  }[];
  current: string;
  link: (
    personId: string,
    rest: { children: ReactNode; "aria-current"?: "page" },
  ) => ReactElement;
}) {
  const row = useRef<HTMLUListElement>(null);
  // Only the row moves, never the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another player or a longer row moves the middle.
  useLayoutEffect(() => {
    const list = row.current;
    const on = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !on) return;
    const centre = () => {
      list.scrollLeft = on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2;
    };
    centre();
    // At the side the row has no width until what holds it is shown.
    const sized = new ResizeObserver(centre);
    sized.observe(list);
    return () => sized.disconnect();
  }, [current, mates.length]);
  if (mates.length < 2) return null;
  return (
    <ul ref={row} className="stride-person__crew" aria-label="Teammates">
      {mates.map(({ personId, name, numeral, letter }) => (
        <li key={personId} data-wear={wearOf(personId)}>
          {link(personId, {
            "aria-current": personId === current ? "page" : undefined,
            children: (
              <>
                <Plate number={numeral || null} letter={letter} size={36} />
                <span>
                  {sweaterNameAmong(
                    name,
                    mates.map((one) => one.name),
                  )}
                </span>
              </>
            ),
          })}
        </li>
      ))}
    </ul>
  );
}

/** Another player: their sweater comes up from the boards. */
export function useArrival(card: RefObject<HTMLElement | null>, who: string) {
  const seen = useRef(who);
  useEffect(() => {
    if (seen.current === who) return;
    seen.current = who;
    const sweater = card.current?.querySelector<HTMLElement>(
      ".stride-season__card-sweater",
    );
    if (sweater)
      move(sweater, [{ translate: "0 0", opacity: 1 }], {
        from: { translate: "0 60px", opacity: 0 },
        ms: 440,
      });
  }, [card, who]);
}
