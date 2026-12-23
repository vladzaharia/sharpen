import { Link, useSearch } from "@tanstack/react-router";
import { Clock3, LayoutList, RefreshCw, UserRoundX, Users } from "lucide-react";
import {
  Actions,
  Facts,
  Foot,
  Net,
  Plate,
  Poster,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { findWho, NO_GOALIE, SUB_ASK_GONE } from "../../../../src/copy";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { PlaceSign } from "../../../shell/sign";
import { scopedSearch } from "../../../workspace";
import { goneGoalie, skatersIn } from "../jobs";
import { type Day, type JobOf, type Look, useDay, useNight } from "./context";
import {
  CallAction,
  gameLine,
  IceWords,
  LaterAction,
  TabAction,
  TroubleLine,
  useGameLink,
} from "./parts";
import { Tonight } from "./tonight";
import { leftWords, outWords, skaterWords } from "./words";

const MASK = <PlaceSign sign="glyph:goalie-mask" name={NO_GOALIE} />;
type Job = JobOf<"goalie">;

export function goalieLook({ game }: Job, { home, night }: Day): Look {
  const ask = night?.ask;
  return {
    paint: "trouble",
    shut: {
      sign: MASK,
      name: ask?.winner ? `${ask.winner} accepted` : NO_GOALIE,
      fact: !ask || ask.closed ? undefined : `${leftWords(ask.left)} to ask`,
    },
    opened: gameLine(game, home),
  };
}

const SHOWN = 3;
/** The net without a goalie, the time left to ask, and the one press that finds one. */
export function GoalieBody({ job, turn }: { job: Job; turn: Turn }) {
  const { now, guild, online } = useDay();
  const { ask, findGoalie } = useNight();
  const { game, trouble } = job;
  const open = useGameLink(game);
  const search = useSearch({ strict: false });
  const skaters = skatersIn(game);
  const people = new Map(game.people.map((person) => [person.id, person]));
  const gone = goneGoalie(game);
  const numbers = (ask.can ?? []).filter(({ number }) => number);
  const count = ask.can?.length ?? 0;
  const known = count > 0 && numbers.length === count && count <= SHOWN;
  const review = (
    <Link
      className={buttonClass({ variant: "primary", size: "big", wide: true })}
      {...open("lineup")}
    >
      {game.lineupEnabled === false ? "Replies" : "Review lineup"}
    </Link>
  );
  return (
    <>
      <TroubleLine game={game} trouble={trouble} />
      <div className="rally-day__first rally-day__first--net">
        <Poster
          cap={0.112}
          lines={ask.winner ? [ask.winner, "said yes"] : [NO_GOALIE]}
        />
      </div>
      <Net ice={<IceWords game={game} />}>
        {ask.closed ? (
          <p>
            <b>{leftWords(game.startsAt - now)}</b>to puck drop
          </p>
        ) : (
          <p>
            <b>{leftWords(ask.left)}</b>left to ask
          </p>
        )}
      </Net>
      <Facts
        items={[
          ...(skaters
            ? [{ icon: Users, text: skaterWords(skaters) }]
            : [{ icon: Users, text: `${game.standing.in} in` }]),
          ...(trouble.short && trouble.out.length
            ? [{ icon: UserRoundX, text: outWords(trouble.out) }]
            : []),
          ...(ask.winner
            ? [{ icon: LayoutList, text: "Goal still open" }]
            : ask.closed
              ? [{ icon: Clock3, text: SUB_ASK_GONE }]
              : ask.asking
                ? [{ icon: RefreshCw, text: ask.asking }]
                : [
                    known
                      ? {
                          sign: (
                            <span className="rally-day__cans">
                              {numbers.map(({ personId, number }) => (
                                <Plate
                                  key={personId}
                                  number={number}
                                  size={30}
                                />
                              ))}
                            </span>
                          ),
                          text: "Can play",
                        }
                      : {
                          sign: MASK,
                          // The count holds its place while the list loads, so the actions stay put.
                          text: ask.can ? (
                            `${count} can play`
                          ) : (
                            <span style={{ visibility: "hidden" }}>
                              0 can play
                            </span>
                          ),
                        },
                  ]),
        ]}
      />
      <Foot className="rally-day__foot">
        {ask.winner || ask.closed ? (
          review
        ) : (
          <Link
            className={buttonClass({
              variant: "primary",
              size: "big",
              wide: true,
            })}
            to="/apps/gameday/team/$view"
            params={{ view: "find-sub" }}
            search={scopedSearch(search, guild, {
              team: game.teamId,
              game: game.id,
              kind: "goalie",
            })}
            aria-haspopup="dialog"
            aria-disabled={!online || undefined}
            onClick={(event) => {
              if (
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                event.shiftKey ||
                event.button !== 0
              )
                return;
              event.preventDefault();
              if (!online) return;
              findGoalie();
            }}
          >
            {ask.asking ? "View ask" : findWho("goalie", null)}
          </Link>
        )}
        <Actions>
          {!ask.winner && !ask.closed && <TabAction game={game} tab="lineup" />}
          <TabAction game={game} tab="roll" />
          {gone ? (
            <CallAction
              person={gone}
              name={people.get(gone)?.name}
              otherwise={<LaterAction {...turn} />}
            />
          ) : (
            <LaterAction {...turn} />
          )}
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}
