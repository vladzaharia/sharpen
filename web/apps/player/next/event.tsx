import { CalendarX, Clock3, MapPin, Ticket, TrafficCone } from "lucide-react";
import {
  Actions,
  Choice,
  Crest,
  Facts,
  Foot,
  ListRow,
  Plate,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { meetingWords } from "../../../rinks/short";
import type { Turn } from "../../../shell/next";
import { startAndEnd } from "../../calendar/dates";
import { eventCountsWords, linkedGameWords } from "../../calendar/words";
import { GameDetailsLink } from "../game-link";
import { ROW } from "../rows";
import { ANSWER_WORDS, opponentTeam, useEventAnswerer } from "../shared";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { DirectionsAction, Face, LaterAction } from "./parts";
import { useNeedsSignal } from "./signal";
import { dayWord } from "./words";

const zoneOf = ({ event }: JobOf<"event">, { data }: Home) =>
  event.timeZone ?? data.timeZone;

export function eventLook(job: JobOf<"event">, home: Home): Look {
  const { event } = job;
  const zone = zoneOf(job, home);
  const sign = event.cancelled ? (
    <CalendarX aria-hidden />
  ) : (
    <Ticket aria-hidden />
  );
  return {
    paint: "snow",
    shut: {
      sign,
      name: `${event.title}, in or out?`,
      fact: dayWord(event.startsAt, home.now, zone),
    },
    opened: {
      sign,
      name: event.title,
      fact: <Face at={event.startsAt} zone={zone} word={event.teamName} />,
    },
  };
}

export function EventBody({ job, turn }: { job: JobOf<"event">; turn: Turn }) {
  const home = useHome();
  const { event } = job;
  const zone = zoneOf(job, home);
  const { value, counts, busy, answer } = useEventAnswerer(event, zone);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const who = eventCountsWords(counts);
  const { start, rest } = startAndEnd(event.startsAt, event.endsAt, zone);
  const game = event.game?.id === event.gameId ? event.game : null;
  // The club of the game, with its logo when the home page has read that game.
  const played = [
    home.data.hero?.game,
    ...home.data.stream.flatMap((item) => ("game" in item ? [item.game] : [])),
  ].find((row) => row && row.id === game?.id);
  const way = game && linkedGameWords(event, game);
  return (
    <>
      <Poster
        lede="In or out?"
        lines={[dayWord(event.startsAt, home.now, zone), start]}
      />
      <Facts
        items={[
          { icon: Clock3, text: `${start} ${rest}` },
          ...(event.place
            ? [{ icon: MapPin, text: meetingWords(event.place) }]
            : []),
        ]}
      />
      {event.note && <p className="stride-next__note">{event.note}</p>}
      {who && (
        <div className="stride-next__replies">
          <p>{who}</p>
          <ul>
            {event.inNumbers?.map((number, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two people can wear one number
              <li key={at}>
                <Plate number={number} size={36} label={`Number ${number}`} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Foot className="stride-next__foot stride-next__answers">
        <Choice
          answer
          label={`Your answer for ${event.title}`}
          options={(["in", "maybe", "out"] as const).map((status) => ({
            value: status,
            label: ANSWER_WORDS[status],
          }))}
          value={value}
          pending={busy ? value : null}
          blocked={noSignal}
          onChange={(status) => void answer(status)}
        />
        <Actions>
          <LaterAction {...turn} />
          <DirectionsAction rink={event.place} />
        </Actions>
      </Foot>
      {game && way && (
        <div className="stride-next__way">
          <RowList label="The game" cells={ROW}>
            <ListRow
              lead={
                game.kind === "practice" ? (
                  <TrafficCone aria-hidden />
                ) : (
                  <Crest
                    team={
                      played
                        ? opponentTeam(played)
                        : { name: game.opponent || way }
                    }
                    size={32}
                    decorative
                  />
                )
              }
              name={way}
              open={
                <GameDetailsLink origin="home" gameId={game.id}>
                  {null}
                </GameDetailsLink>
              }
            />
          </RowList>
        </div>
      )}
    </>
  );
}
