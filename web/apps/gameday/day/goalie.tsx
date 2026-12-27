import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Ban,
  Check,
  Clock3,
  Phone,
  RefreshCw,
  Repeat,
  Rows3,
  Send,
  UserRoundX,
  Users,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Action,
  Actions,
  Button,
  Facts,
  Foot,
  Net,
  Plate,
  Poster,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { Clock } from "../../../../packages/ui/src/segment";
import {
  ASK_STOP,
  ASKING_TWO,
  askToo,
  couldntLoad,
  findWho,
  NO_GOALIE,
  SAID_NO,
  SAID_YES,
  SOMEONE_ELSE,
  SUB_ASK_GONE,
} from "../../../../src/copy";
import { SideLink } from "../../../shell/area";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { PlaceSign } from "../../../shell/sign";
import { ConfirmDialog } from "../../../ui";
import { gameKey } from "../data";
import { skatersWords } from "../game-facts";
import { goneGoalie, skatersIn } from "../jobs";
import { useContact } from "../phone";
import { useRallyQueues } from "../queues";
import { findSubSide } from "../side-paths";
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
import {
  firstName,
  leftWords,
  namesWords,
  outWords,
  skaterWords,
} from "./words";

const MASK = <PlaceSign sign="glyph:goalie-mask" name={NO_GOALIE} />;
type Job = JobOf<"goalie">;

export function goalieLook({ game }: Job, { home, night, now }: Day): Look {
  const ask = night?.ask;
  return {
    paint: ask?.winner ? "snow" : "trouble",
    shut: {
      sign: MASK,
      name: ask?.winner ? `${firstName(ask.winner.name)} said yes` : NO_GOALIE,
      fact:
        !ask || ask.closed || ask.winner
          ? undefined
          : `${leftWords(ask.left, now, home.timeZone)} to ask`,
    },
    opened: gameLine(game, home),
  };
}

/** Calls whoever is up. Without a number the way to the ask stands here. */
function CallMain({
  person,
  name,
  otherwise,
}: {
  person: string;
  name: string;
  otherwise: ReactNode;
}) {
  const { guild, home } = useDay();
  const { contact, failed } = useContact(guild, home.team.id, person);
  if (failed || (contact && !contact.phone)) return otherwise;
  const words = (
    <>
      <Phone aria-hidden />
      {`Call ${firstName(name)}`}
    </>
  );
  return contact?.phone ? (
    <a
      className={buttonClass({ variant: "primary", size: "big", wide: true })}
      href={`tel:${contact.phone}`}
    >
      {words}
    </a>
  ) : (
    <Button variant="primary" size="big" wide disabled>
      {words}
    </Button>
  );
}

const SHOWN = 3;
/** The net without a goalie, the time left to ask, and the one press that finds one. */
export function GoalieBody({ job, turn }: { job: Job; turn: Turn }) {
  const { now, guild, online, home } = useDay();
  const { ask, findGoalie } = useNight();
  const { game, trouble } = job;
  const open = useGameLink(game);
  const skaters = skatersIn(game);
  const people = new Map(game.people.map((person) => [person.id, person]));
  const gone = goneGoalie(game);
  const count = ask.can?.length ?? 0;
  const can =
    ask.can && count > 0 && count <= SHOWN
      ? namesWords(ask.can.map(({ name }) => firstName(name)))
      : count;
  const { subs } = useRallyQueues();
  const [sure, setSure] = useState(false);
  const { live } = ask;
  const up = live?.up;
  const calls = !!useContact(guild, home.team.id, up?.personId ?? "").contact
    ?.phone;
  const too = live?.too;
  const also = live?.also;
  const adding = subs.ops.some(({ payload }) => {
    const sent = payload as { action: string; too?: true };
    return sent.action === "ask-start" && sent.too;
  });
  const waiting = subs.ops.some(({ payload }) => {
    const sent = payload as { action: string; askId?: string };
    return (
      (sent.action === "ask-stop" || sent.action === "ask-reply") &&
      sent.askId === live?.askId
    );
  });
  const said = (personId: string, reply: "accept" | "decline") => {
    if (live)
      void subs.run({
        action: "ask-reply",
        askId: live.askId,
        personId,
        reply,
      });
  };
  const client = useQueryClient();
  const { winner } = ask;
  const found = winner?.personId;
  // The game says where he can stand: read at once, not at its next turn.
  useEffect(() => {
    if (found)
      void client.invalidateQueries({ queryKey: gameKey(guild, game.id) });
  }, [found, client, guild, game.id]);
  const wait = up ? Math.max(0, up.until - ask.now) : 0;
  const review = (
    <Link
      className={buttonClass({ variant: "primary", size: "big", wide: true })}
      {...open("lineup")}
    >
      {game.lineupEnabled === false ? "Replies" : "Review lineup"}
    </Link>
  );
  const finder = (
    <SideLink
      className={buttonClass({
        variant: "primary",
        size: "big",
        wide: true,
      })}
      side={findSubSide(game.id, "goalie")}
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
    </SideLink>
  );
  return (
    <>
      <TroubleLine game={game} trouble={trouble} />
      <div className="rally-day__first rally-day__first--net">
        <Poster
          cap={0.112}
          lines={
            ask.winner
              ? [`${firstName(ask.winner.name)} said yes`]
              : [too ? "Who’s in?" : up ? `${firstName(up.name)}?` : NO_GOALIE]
          }
        />
      </div>
      <Net ice={<IceWords game={game} />}>
        {winner ? (
          <Sweater
            side="back"
            number={winner.number}
            name={winner.name}
            colors={home.team.jerseyColors?.home}
          />
        ) : ask.closed ? (
          <p>
            <b>{leftWords(game.startsAt - now, now, home.timeZone)}</b>to puck
            drop
          </p>
        ) : up ? (
          <>
            <span className="rally-day__asked">
              <Sweater side="back" number={up.number} name={up.name} />
            </span>
            {too && (
              <span className="rally-day__asked">
                <Sweater side="back" number={too.number} name={too.name} />
              </span>
            )}
            <p>
              <b>
                {wait < 3600 ? (
                  <Clock
                    running
                    time={`${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`}
                  />
                ) : (
                  leftWords(wait, now, home.timeZone)
                )}
              </b>
              to answer
            </p>
          </>
        ) : (
          <p>
            <b>{leftWords(ask.left, now, home.timeZone)}</b>left to ask
          </p>
        )}
      </Net>
      <Facts
        items={[
          ...(skaters
            ? [{ icon: Users, text: skaterWords(skaters) }]
            : [{ icon: Users, text: skatersWords(game.standing) }]),
          ...(trouble.short && trouble.out.length
            ? [{ icon: UserRoundX, text: outWords(trouble.out) }]
            : []),
          ...(ask.winner
            ? [{ icon: Rows3, text: "Not placed" }]
            : ask.closed
              ? [{ icon: Clock3, text: SUB_ASK_GONE }]
              : too
                ? [
                    {
                      icon: RefreshCw,
                      text: (
                        <button
                          type="button"
                          className="rally-day__ask"
                          disabled={!online}
                          aria-haspopup="dialog"
                          onClick={findGoalie}
                        >
                          {ASKING_TWO}
                        </button>
                      ),
                    },
                  ]
                : also
                  ? [
                      {
                        ...(also.number
                          ? { sign: <Plate number={also.number} size={30} /> }
                          : { icon: Send }),
                        text: (
                          <button
                            type="button"
                            className="rally-day__ask"
                            disabled={!online || waiting || adding}
                            onClick={() =>
                              void subs.run({
                                action: "ask-start",
                                game: game.id,
                                kind: "goalie",
                                mode: "order",
                                personIds: [also.personId],
                                too: true,
                              })
                            }
                          >
                            {askToo(firstName(also.name))}
                          </button>
                        ),
                      },
                    ]
                  : ask.asking
                    ? [
                        {
                          ...(live?.next
                            ? {
                                sign: (
                                  <Plate
                                    name={live.next.name}
                                    number={live.next.number}
                                    size={30}
                                  />
                                ),
                              }
                            : { icon: RefreshCw }),
                          text: (
                            <button
                              type="button"
                              className="rally-day__ask"
                              disabled={!online}
                              aria-haspopup="dialog"
                              onClick={findGoalie}
                            >
                              {live?.next
                                ? `Then ${firstName(live.next.name)}`
                                : ask.asking}
                            </button>
                          ),
                        },
                      ]
                    : [
                        {
                          // The fact holds its place while the list loads, so the actions stay put.
                          sign:
                            ask.can || ask.failed ? (
                              MASK
                            ) : (
                              <span className="rally-day__later">{MASK}</span>
                            ),
                          text: ask.can ? (
                            `${can} can play`
                          ) : ask.failed ? (
                            couldntLoad("subs")
                          ) : (
                            <span className="rally-day__later">0 can play</span>
                          ),
                        },
                      ]),
        ]}
      />
      <Foot className="rally-day__foot">
        {ask.winner || ask.closed ? (
          review
        ) : up ? (
          <CallMain
            key={up.personId}
            person={up.personId}
            name={up.name}
            otherwise={finder}
          />
        ) : (
          finder
        )}
        <Actions>
          {up && (
            <>
              <Action
                sign={<Check aria-hidden />}
                disabled={!online || waiting}
                onClick={() => said(up.personId, "accept")}
              >
                {SAID_YES}
              </Action>
              <Action
                sign={<X aria-hidden />}
                disabled={!online || waiting}
                onClick={() => said(up.personId, "decline")}
              >
                {SAID_NO}
              </Action>
            </>
          )}
          {/* The main button calls, so the ask needs its own way in. */}
          {also && calls && (
            <Action
              sign={<Rows3 aria-hidden />}
              disabled={!online}
              onClick={findGoalie}
            >
              View ask
            </Action>
          )}
          {live && (
            <Action
              sign={<Ban aria-hidden />}
              disabled={!online || waiting}
              onClick={() => setSure(true)}
            >
              {ASK_STOP}
            </Action>
          )}
          {!ask.winner && !ask.closed && !up && (
            <TabAction game={game} tab="lineup" />
          )}
          {!live && <TabAction game={game} tab="roll" />}
          {ask.winner && !ask.closed && (
            <Action
              sign={<Repeat aria-hidden />}
              disabled={!online}
              onClick={findGoalie}
            >
              {SOMEONE_ELSE}
            </Action>
          )}
          {winner ? (
            <CallAction
              person={winner.personId}
              name={winner.name}
              otherwise={<LaterAction {...turn} />}
            />
          ) : up ? null : gone ? (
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
      {sure && live && (
        <ConfirmDialog
          title={
            too
              ? "Stop asking both?"
              : up
                ? `Stop asking ${firstName(up.name)}?`
                : `${ASK_STOP}?`
          }
          confirm={ASK_STOP}
          cancel="Keep asking"
          tone="danger"
          onConfirm={() => {
            setSure(false);
            void subs.run({ action: "ask-stop", askId: live.askId });
          }}
          onClose={() => setSure(false)}
        />
      )}
      <Tonight of={job.id} />
    </>
  );
}
