import {
  Bell,
  Check,
  CircleQuestionMark,
  Clock3,
  Crosshair,
  Megaphone,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Board,
  Button,
  Facts,
  Foot,
  Plate,
  Poster,
  Sweater,
} from "../../../../packages/ui/src";
import { DUTY_NO_ONE_IN, DUTY_OPEN } from "../../../../src/copy";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { plural } from "../../../team/format";
import { toast } from "../../../ui";
import { dutyName } from "../duties";
import { useListSend } from "../game-actions";
import { nudgeSent, nudgeWords } from "../nudge-words";
import { type Day, type JobOf, type Look, useDay, useNight } from "./context";
import { dutySign } from "./glyphs";
import {
  CallAction,
  gameLine,
  LaterAction,
  ourDeepPaint,
  ourPaint,
  TabAction,
  TheirCrest,
} from "./parts";
import { Tonight } from "./tonight";
import { against, firstName, lastName, leftWords, teamPaint } from "./words";

/** The button says how many get a message. The answer says who did not. */
export function useNudge(game: string) {
  const { guild, zone } = useDay();
  const send = useListSend(guild);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    async nudge() {
      setBusy(true);
      try {
        const result = await send({ action: "game-nudge", gameId: game });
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
const alone = ({ people, count }: Reply) =>
  count === 1 && people.length === 1 ? people[0] : undefined;
export function replyLook(job: Reply, { home }: Day): Look {
  const one = alone(job);
  return {
    paint: ourPaint(home),
    shut: {
      sign: one ? (
        <Plate number={one.number} size={32} />
      ) : (
        <Bell aria-hidden />
      ),
      name: one ? `${firstName(one.name)}, in or out?` : "In or out?",
      fact: one ? "No reply" : `${job.count} no reply`,
    },
    opened: gameLine(job.game, home),
  };
}
/** Who has not said. One player stands there in person, several stand on a board. */
export function ReplyBody({ job, turn }: { job: Reply; turn: Turn }) {
  const { now, online, home } = useDay();
  const { mark } = useNight();
  const { game, people, count } = job;
  const { nudge, busy } = useNudge(game.id);
  const one = alone(job);
  const [picked, setPicked] = useState<string>();
  const chosen = one ?? people.find(({ id }) => id === picked);
  return (
    <>
      <div className="rally-next__first">
        {one ? (
          <Poster lede="In or out," lines={[`${firstName(one.name)}?`]} />
        ) : (
          <Poster lede="No reply" lines={[plural(count, "player")]} />
        )}
      </div>
      {one ? (
        <div className="rally-next__beside">
          <Facts
            items={[
              { icon: CircleQuestionMark, text: "No reply" },
              {
                icon: Clock3,
                text: `Puck drop in ${leftWords(game.startsAt - now)}`,
              },
            ]}
          />
          <Sweater
            side="back"
            number={one.number}
            name={firstName(one.name)}
            colors={home.team.jerseyColors?.home}
          />
        </div>
      ) : (
        <Board
          size="big"
          label="No reply"
          lines={[
            {
              places: people.map(({ id, name, number }) => ({
                id,
                name: firstName(name),
                number,
                pressed: id === picked,
              })),
            },
          ]}
          onPress={(id) => setPicked(id === picked ? undefined : id)}
        />
      )}
      <Foot className="rally-next__foot">
        <Button
          data-tour="gd-no-reply"
          variant="primary"
          size="big"
          wide
          disabled={!online || busy}
          onClick={() => void nudge().then((sent) => sent && turn.later?.())}
        >
          <Bell aria-hidden />
          Nudge {one ? firstName(one.name) : count}
        </Button>
        <Actions>
          {chosen && (
            <CallAction
              key={chosen.id}
              person={chosen.id}
              name={one ? undefined : chosen.name}
            />
          )}
          <Action
            sign={<Check aria-hidden />}
            disabled={!chosen}
            onClick={() => chosen && mark(chosen.id, "in")}
          >
            Mark in
          </Action>
          <Action
            sign={<X aria-hidden />}
            disabled={!chosen}
            onClick={() => chosen && mark(chosen.id, "out")}
          >
            Mark out
          </Action>
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} person={chosen?.id} />
    </>
  );
}

type Duty = JobOf<"duty">;
const dutyAsk = (duty: string) => `${dutyName(duty).toLowerCase()}?`;
export const dutyLook = ({ game, duty }: Duty, { home }: Day): Look => ({
  paint: ourDeepPaint(home),
  shut: {
    sign: dutySign(duty),
    name: `Who has ${dutyAsk(duty)}`,
    fact: DUTY_OPEN,
  },
  opened: gameLine(game, home),
});
export function DutyBoard({ duty, big }: { duty: string; big?: boolean }) {
  const { game, duties } = useNight();
  const held = duties.duties?.find((one) => one.duty === duty);
  const numbers = new Map(game.people.map(({ id, number }) => [id, number]));
  if (!duties.eligible.length) return <p>{DUTY_NO_ONE_IN}</p>;
  return (
    <Board
      size={big ? "big" : undefined}
      label={`Give ${dutyName(duty).toLowerCase()} to`}
      lines={[
        {
          places: duties.eligible.map(({ personId, name }) => ({
            id: personId,
            name: firstName(name),
            number: numbers.get(personId),
            pressed: held?.holder === personId,
          })),
        },
      ]}
      onPress={(person) =>
        held && held.holder !== person && void duties.send(held, person)
      }
    />
  );
}
/** A press on a player gives it to him. */
export function DutyBody({ job, turn }: { job: Duty; turn: Turn }) {
  return (
    <>
      <div className="rally-next__first">
        <Poster lede="Who has" lines={[dutyAsk(job.duty)]} />
      </div>
      <Foot className="rally-next__foot rally-next__foot--board">
        <DutyBoard duty={job.duty} big />
        <Actions>
          <TabAction game={job.game} tab="lineup" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}

type Watch = JobOf<"watch">;
export const watchLook = ({ game, player }: Watch, { home }: Day): Look => ({
  paint: teamPaint(game.opponentColor as string | null),
  shut: {
    sign: <TheirCrest game={game} />,
    name: `Watch ${lastName(player.name)}`,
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
  return (
    <>
      <div className="rally-next__first">
        <Poster cap={0.17} lines={["Watch", lastName(player.name)]} />
      </div>
      <div className="rally-next__beside rally-next__star">
        <div>
          <p className="rally-next__climb">{plural(player.goals, "goal")}</p>
          <p className="rally-next__climb">{plural(player.games, "game")}</p>
          <Facts
            items={game.watch.slice(1, 3).map(({ name, goals }) => ({
              icon: Crosshair,
              text: `${lastName(name)}, ${plural(goals, "goal")}`,
            }))}
          />
        </div>
        <Sweater
          side="back"
          name={lastName(player.name)}
          colors={
            typeof paint === "object"
              ? { primary: paint.team, secondary: "#ffffff" }
              : undefined
          }
        />
      </div>
      <Foot className="rally-next__foot">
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
          Tell the team
        </Button>
        <Actions>
          <TabAction game={game} tab="lineup" words="Our lines" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}
