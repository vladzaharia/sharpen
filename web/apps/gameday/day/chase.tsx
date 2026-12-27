import { Link } from "@tanstack/react-router";
import {
  Bell,
  Check,
  ClipboardCheck,
  Clock3,
  CornerDownRight,
  Ellipsis,
  Megaphone,
  Rows3,
  X,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  Board,
  type BoardPlace,
  Button,
  Facts,
  Foot,
  Menu,
  MenuItem,
  MenuLink,
  Plate,
  Poster,
  Sweater,
} from "../../../../packages/ui/src";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import {
  ALERT_NOT_SAVED,
  CHANGED_SHOWING_LATEST,
  DUTY_NO_ONE_IN,
  DUTY_OPEN,
  DUTY_TOLD,
  dutyQuestion,
  NO_REPLY,
} from "../../../../src/copy";
import { noReplyCount } from "../../../../src/core/answers";
import { dutySign } from "../../../duty-sign";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { clock, plural } from "../../../team/format";
import { toast } from "../../../ui";
import { dutyName } from "../duties";
import { useListSend } from "../game-actions";
import { afterNudge, nudgeAim, type Unanswered } from "../jobs";
import { nudgeSent, nudgeWords } from "../nudge-words";
import { type Day, type JobOf, type Look, useDay, useNight } from "./context";
import { FewBoard } from "./few";
import {
  CallAction,
  GameFacts,
  gameLine,
  LaterAction,
  ourDeepPaint,
  ourPaint,
  TABS,
  TabAction,
  TheirCrest,
  useGameLink,
  useReplyTour,
} from "./parts";
import { Tonight } from "./tonight";
import {
  against,
  dayInWords,
  dayWord,
  firstName,
  lastName,
  leftWords,
  markLetter,
  teamPaint,
} from "./words";

/** The button says how many get a message. The answer says who did not. */
export function useNudge(game: string) {
  const { guild, zone } = useDay();
  const send = useListSend(guild);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    /** One player by name, or everybody who has not said. */
    async nudge(personId?: string) {
      setBusy(true);
      try {
        const result = await send({
          action: "game-nudge",
          gameId: game,
          ...(personId ? { personId } : {}),
        });
        const sent = nudgeSent(result);
        toast(nudgeWords(result, zone), sent ? "success" : "neutral");
        return sent;
      } catch (error) {
        toast((error as Error).message, "error");
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}

type Reply = JobOf<"reply">;
type Person = Reply["game"]["people"][number];
/** What is known about somebody who has not said: when he last played, when he was asked. */
function replyFacts(game: Reply["game"], person: Person | undefined, day: Day) {
  const { now, zone } = day;
  const on = (at: number) =>
    now - at < 6 * 86_400
      ? dayInWords(at, now, zone)
      : dayWord(at, now, zone).replace(/^To/, "to");
  const at = person?.played.lastIndexOf(true) ?? -1;
  const played = game.recentGames[at];
  const asked = person?.nudgedAt;
  const sameDay = asked && /^To/.test(dayWord(asked, now, zone));
  const known = [
    ...(played ? [{ icon: ClipboardCheck, text: `Played ${on(played)}` }] : []),
    ...(asked
      ? [
          {
            icon: Bell,
            text: `Asked ${sameDay ? clock(asked, zone) : on(asked)}`,
          },
        ]
      : []),
  ];
  return known.length > 1
    ? known
    : [
        ...known,
        {
          icon: Clock3,
          text: `In ${leftWords(game.startsAt - now, now, zone)}`,
        },
      ];
}
const alone = ({ people, count }: Reply) =>
  count === 1 && people.length === 1 ? people[0] : undefined;
export function replyLook(job: Reply, { home }: Day): Look {
  const one = alone(job);
  return {
    paint: ourPaint(home),
    shut: {
      sign: one ? (
        <Plate name={one.name} number={one.number} size={32} />
      ) : (
        <Bell aria-hidden />
      ),
      name: one ? firstName(one.name) : "Replies",
      fact: one ? NO_REPLY : noReplyCount(job.count),
    },
    opened: gameLine(job.game, home),
  };
}
/** Who has not said. One player stands there in person, several stand on a board. */
export function ReplyBody({ job, turn }: { job: Reply; turn: Turn }) {
  const day = useDay();
  const { online, home, now } = day;
  const { mark } = useNight();
  const { game, people, count } = job;
  const { nudge, busy } = useNudge(game.id);
  const open = useGameLink(game);
  useReplyTour(game, online, now);
  const one = alone(job);
  const [picked, setPicked] = useState<Unanswered>();
  /** Mark in or Mark out was pressed with nobody chosen: the next press on a player answers it. */
  const [asked, setAsked] = useState<"in" | "out">();
  const board = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (asked) board.current?.querySelector("button")?.focus();
  }, [asked]);
  const answer = (status: "in" | "out") =>
    chosen
      ? mark(chosen.id, status)
      : setAsked(asked === status ? undefined : status);
  const { target, gone } = nudgeAim(people, count, picked);
  /** Who can still be called or marked. */
  const chosen = gone ? undefined : target;
  // A pick that is gone keeps the board up, so that another can be made.
  const alone1 = picked ? undefined : one;
  const asks = asked && !alone1 ? `Who is ${asked}?` : NO_REPLY;
  return (
    <>
      <div className="rally-day__first" data-tour="gd-who">
        <div data-tour="gd-reply-counts">
          <Poster
            lede={asks}
            lines={[alone1 ? firstName(alone1.name) : plural(count, "player")]}
          />
        </div>
      </div>
      {!alone1 && <GameFacts game={game} />}
      {alone1 ? (
        <div className="rally-day__beside">
          <Facts
            items={replyFacts(
              game,
              game.people.find(({ id }) => id === alone1.id),
              day,
            )}
          />
          <Sweater
            side="back"
            number={alone1.number}
            name={alone1.name}
            letter={markLetter(
              game.people.find(({ id }) => id === alone1.id)?.mark,
            )}
            colors={home.team.jerseyColors?.home}
          />
        </div>
      ) : (
        <div
          ref={board}
          className="rally-day__pick"
          data-asked={asked || undefined}
        >
          <FewBoard
            label={asks}
            places={people.map(({ id, name, number }) => ({
              id,
              name: sweaterNameAmong(
                name,
                people.map((one) => one.name),
              ),
              number,
              letter: markLetter(
                game.people.find((person) => person.id === id)?.mark,
              ),
              pressed: id === picked?.id,
            }))}
            onPress={(id) => {
              if (asked) {
                mark(id, asked);
                return setAsked(undefined);
              }
              setPicked(
                id === picked?.id
                  ? undefined
                  : people.find((person) => person.id === id),
              );
            }}
          />
        </div>
      )}
      <Foot className="rally-day__foot rally-day__foot--ways">
        <Button
          data-tour="gd-no-reply"
          variant="primary"
          size="big"
          wide
          disabled={!online || busy || gone}
          onClick={() =>
            void nudge(target?.id).then((sent) => {
              if (!sent) return;
              if (afterNudge(target, count) === "later") turn.later?.();
              else setPicked(undefined);
            })
          }
        >
          <Bell aria-hidden />
          {target
            ? `Nudge ${firstName(target.name)}`
            : `Nudge ${plural(count, "player")}`}
        </Button>
        <Actions>
          {chosen && (
            <CallAction
              key={chosen.id}
              person={chosen.id}
              name={alone1 ? undefined : chosen.name}
            />
          )}
          <Action
            sign={<Check aria-hidden />}
            disabled={gone}
            aria-pressed={alone1 || chosen ? undefined : asked === "in"}
            onClick={() => answer("in")}
          >
            Mark in
          </Action>
          <Action
            sign={<X aria-hidden />}
            disabled={gone}
            aria-pressed={alone1 || chosen ? undefined : asked === "out"}
            onClick={() => answer("out")}
          >
            Mark out
          </Action>
          <span className="rally-day__spare">
            <TabAction game={game} tab="lineup" />
            <LaterAction {...turn} />
          </span>
          <DetailsPlace />
          <span className="rally-day__more">
            <Menu
              label="More"
              trigger={<Action sign={<Ellipsis aria-hidden />}>More</Action>}
            >
              <MenuLink render={<Link {...open("lineup")} />}>
                <Rows3 aria-hidden />
                {game.lineupEnabled === false ? "Replies" : TABS.lineup.words}
              </MenuLink>
              {turn.later && (
                <MenuItem onClick={turn.later}>
                  <CornerDownRight aria-hidden />
                  Later
                </MenuItem>
              )}
            </Menu>
          </span>
        </Actions>
      </Foot>
      <Tonight of={job.id} first="contact" person={chosen?.id} />
    </>
  );
}

type Duty = JobOf<"duty">;
export const dutyLook = ({ game, duty }: Duty, { home }: Day): Look => ({
  paint: ourDeepPaint(home),
  shut: {
    sign: dutySign(duty),
    name: dutyQuestion(duty),
    fact: DUTY_OPEN,
  },
  opened: gameLine(game, home),
});
export function DutyBoard({ duty, big }: { duty: string; big?: boolean }) {
  const { now } = useDay();
  const { game, duties } = useNight();
  const held = duties.duties?.find((one) => one.duty === duty);
  const people = new Map(game.people.map((person) => [person.id, person]));
  const locked = !held?.mayEdit || now >= game.startsAt;
  if (!duties.eligible.length) return <p>{DUTY_NO_ONE_IN}</p>;
  const label = `Give ${dutyName(duty).toLowerCase()} to`;
  const places = duties.eligible.map(
    ({ personId, name }): BoardPlace => ({
      id: personId,
      name: sweaterNameAmong(
        name,
        duties.eligible.map((one) => one.name),
      ),
      number: people.get(personId)?.number,
      letter: markLetter(people.get(personId)?.mark),
      pressed: held?.holder === personId || undefined,
      blocked: locked ? "locked" : undefined,
    }),
  );
  const give = (person: string) =>
    !locked && held.holder !== person && void duties.send(held, person);
  return (
    <>
      {big ? (
        <FewBoard label={label} places={places} onPress={give} />
      ) : (
        <Board label={label} lines={[{ places }]} onPress={give} />
      )}
      {!locked && <p>{DUTY_TOLD}</p>}
    </>
  );
}
/** A press on a player gives it to him. */
export function DutyBody({ job, turn }: { job: Duty; turn: Turn }) {
  const { duties, game } = useNight();
  const held = duties.duties?.find(({ duty }) => duty === job.duty);
  const name = dutyName(job.duty);
  return (
    <>
      <div className="rally-day__first">
        <Poster
          lede={dutyQuestion(job.duty).split(" ").slice(0, 2).join(" ")}
          lines={[dutyQuestion(job.duty).split(" ").slice(2).join(" ")]}
        />
      </div>
      <GameFacts game={game} />
      <div className="rally-day__board">
        <DutyBoard duty={job.duty} big />
      </div>
      <Foot className="rally-day__foot">
        <Actions>
          <Action
            sign={<X aria-hidden />}
            disabled={!held || held.pending}
            onClick={() => {
              if (!held) return;
              void duties.skip(held, true).then((outcome) => {
                if (outcome === "refused") return;
                if (outcome === "moved")
                  return toast(CHANGED_SHOWING_LATEST, "neutral");
                toast(
                  outcome === "queued" ? ALERT_NOT_SAVED : `${name} skipped`,
                  "neutral",
                  { undo: () => void duties.skip(held, false) },
                );
              });
            }}
          >
            Skip {name.toLowerCase()}
          </Action>
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} first="duties" />
    </>
  );
}

type Watch = JobOf<"watch">;
const watchAsk = ({ number, name }: Watch["player"]) =>
  `Watch ${number ?? lastName(name)}`;
export const watchLook = ({ game, player }: Watch, { home }: Day): Look => ({
  paint: teamPaint(game.opponentColor as string | null),
  shut: {
    sign: <TheirCrest game={game} />,
    name: watchAsk(player),
    fact: plural(player.goals, "goal"),
  },
  opened: gameLine(game, home, {
    sign: <TheirCrest game={game} />,
    name: against(game),
  }),
});
/** The opponent's best scorer. */
export function WatchBody({ job, turn }: { job: Watch; turn: Turn }) {
  const { online } = useDay();
  const { announce } = useNight();
  const { game, player } = job;
  const paint = teamPaint(game.opponentColor as string | null);
  /** The next two after him, each by what he does more of. */
  const others = game.watch
    .filter(({ name }) => name !== player.name)
    .slice(0, 2)
    .map((one) => {
      const did =
        one.assists > one.goals
          ? plural(one.assists, "assist")
          : plural(one.goals, "goal");
      return one.number
        ? { sign: <Plate number={one.number} size={28} />, text: did }
        : { text: `${lastName(one.name)}, ${did}` };
    });
  return (
    <>
      <div className="rally-day__first">
        <Poster
          cap={0.17}
          lines={
            watchAsk(player).length > 11
              ? ["Watch", lastName(player.name)]
              : [watchAsk(player)]
          }
        />
      </div>
      <GameFacts game={game} />
      <div className="rally-day__beside rally-day__star">
        <div>
          <p className="rally-day__climb">{plural(player.goals, "goal")}</p>
          <p className="rally-day__climb">{plural(player.games, "game")}</p>
          <Facts items={others} />
        </div>
        <Sweater
          side="back"
          number={player.number}
          name={player.name}
          colors={
            typeof paint === "object"
              ? { primary: "#ffffff", secondary: paint.team }
              : undefined
          }
        />
      </div>
      <Foot className="rally-day__foot">
        <Button
          variant="primary"
          size="big"
          wide
          disabled={!online}
          onClick={() =>
            announce({
              action: "announcement-add",
              gameId: game.id,
              team: game.teamId,
              audience: "team",
              text: `Watch ${player.name}: ${plural(player.goals, "goal")} in ${plural(player.games, "game")}`,
            })
          }
        >
          <Megaphone aria-hidden />
          Announce
        </Button>
        <Actions>
          <TabAction game={game} tab="lineup" words="Our lines" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} first="watch" />
    </>
  );
}
