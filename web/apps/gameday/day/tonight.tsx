import { Link, useSearch } from "@tanstack/react-router";
import {
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  MapPin,
  Rows3,
  Shirt,
  StickyNote,
  Trophy,
  UserPlus,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  Actions,
  Failure,
  Group,
  ListRow,
  Plate,
  type PlateState,
  RowList,
} from "../../../../packages/ui/src";
import {
  DUTIES_HEADING,
  DUTY_OPEN,
  DUTY_SAVING,
  SUB_LIST,
  SUSPENDED,
  WATCH_HEADING,
  watchLine,
} from "../../../../src/copy";
import { ApiError } from "../../../client";
import { Touches } from "../../../shell/side";
import { clock, plural } from "../../../team/format";
import { Button, InFlight } from "../../../ui";
import { scopedSearch } from "../../../workspace";
import { RallyActions } from "../../device/phone";
import { NeedRows } from "../alerts";
import { readFailure } from "../data";
import { dutyName } from "../duties";
import { useTeamEvents } from "../events";
import { GameExtras } from "../game-extras";
import { rallyPlaceLink } from "../game-links";
import { goneGoalie } from "../jobs";
import { effectiveAnswers } from "../lineup-model";
import type { Game } from "../ops";
import { arrival } from "../ops";
import { PhoneRow } from "../phone";
import { useNudge } from "./chase";
import { useDay, useNight } from "./context";
import { dutySign } from "./glyphs";
import { LinePicker } from "./line";
import { DirectionsAction, jerseyWords, useGameLink } from "./parts";
import { Said, SaidActions } from "./said";
import { firstName, titleOf } from "./words";

const ROW = { lead: true, last: true };
const FACT = { lead: true, fact: true };

/** Everything the game of today touches, beside the open job. */
export function Tonight({ of, person }: { of: string; person?: string }) {
  const { zone, online, guild, home } = useDay();
  const { game, props } = useNight();
  const events = useTeamEvents({
    guild,
    team: game.teamId,
    game,
    timeZone: zone,
    serverClock: game.serverClock,
  });
  return (
    <Touches
      of={of}
      title="Tonight"
      paint="steel"
      fact={clock(game.startsAt, zone)}
    >
      <div className="rally-next__pane">
        <LinePicker />
        {person && (
          <PhoneRow
            key={person}
            guild={guild}
            csrf={home.csrf}
            team={home.team.id}
            personId={person}
          />
        )}
        {online && (
          <RallyActions game={props.game} rollCall={props.step === "roll"} />
        )}
        <GameExtras props={props} said={<Said events={events} />} />
        <Who />
        <Duties />
        <Watch />
        <TheGame>
          <SaidActions events={events} />
        </TheGame>
      </div>
    </Touches>
  );
}

type Who = Game["people"][number] & {
  meta?: string;
  fact?: ReactNode;
  state?: PlateState;
  rank: number;
};
/** Who is in, and each one who is not simply in: out first, then the ones to ask. */
function Who() {
  const { guild, online, home, zone } = useDay();
  const { game, props } = useNight();
  const search = useSearch({ strict: false });
  const { standing } = game;
  const { nudge, busy } = useNudge(game.id);
  const answers = effectiveAnswers(game, props.ops);
  const { beforeStart } = props.time;
  const silent = new Set(standing.nudge.people.map(({ id }) => id));
  const mayNudge = beforeStart && standing.nudge.count > 0;
  const goalie = goneGoalie(game);
  const rows = game.people
    .flatMap((person): Who[] => {
      const answer = answers.get(person.id);
      const said = game.answers.find(({ personId }) => personId === person.id);
      const late = said && arrival(said);
      if (person.suspended)
        return [{ ...person, meta: SUSPENDED, state: "out", rank: 4 }];
      if (answer?.status === "out")
        return [
          {
            ...person,
            meta: person.id === goalie ? "Goalie" : undefined,
            fact:
              said?.status === "out" && said.at
                ? `Out ${clock(said.at, zone)}`
                : "Out",
            state: "out",
            rank: 0,
          },
        ];
      if (answer?.status === "maybe")
        return [{ ...person, meta: "Maybe", rank: 3 }];
      if (answer?.status === "in")
        return late ? [{ ...person, fact: late, state: "late", rank: 2 }] : [];
      return silent.has(person.id)
        ? [{ ...person, meta: "No reply", rank: 1 }]
        : [];
    })
    .sort((a, b) => a.rank - b.rank);
  const button = (words: string) => (
    <Button
      data-tour={props.step === "roll" ? undefined : "gd-no-reply"}
      disabled={!online || busy}
      onClick={() => void nudge()}
    >
      {words}
    </Button>
  );
  const one =
    standing.nudge.count === 1 && rows.find(({ id }) => silent.has(id));
  const total = Math.max(
    standing.in,
    game.people.filter(({ id, suspended }) => !suspended && id !== goalie)
      .length,
  );
  const toList = scopedSearch(search, guild, { team: home.team.id });
  return (
    <Group
      name="Who’s in"
      fact={
        <span data-tour="gd-reply-counts">
          {total > standing.in ? `${standing.in} of ${total}` : standing.in}
        </span>
      }
      data-tour="gd-who"
    >
      {total > 0 && (
        <div className="rally-next__ticks" aria-hidden="true">
          {Array.from({ length: total }, (_, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a tick is only its place
            <i key={at} data-on={at < standing.in || undefined} />
          ))}
        </div>
      )}
      <ul className="gd-need-rows">
        <NeedRows game={game} guild={guild} online={online} />
      </ul>
      <RowList label="Who’s in" cells={{ lead: true, action: true }}>
        {rows.map(({ id, name, number, meta, fact, state, suspended }) => (
          <ListRow
            key={id}
            lead={<Plate number={number} state={state} />}
            name={name}
            meta={meta}
            action={
              one && one.id === id && mayNudge ? (
                button("Nudge")
              ) : fact ? (
                <span className="rally-next__small">{fact}</span>
              ) : undefined
            }
            open={
              suspended ? (
                <Link
                  to="/apps/gameday/team/$view"
                  params={{ view: "discipline" }}
                  search={toList}
                />
              ) : undefined
            }
          />
        ))}
        <ListRow
          lead={<UserPlus aria-hidden />}
          name={SUB_LIST}
          action={<ChevronRight aria-hidden />}
          open={
            <Link
              to="/apps/gameday/team/$view"
              params={{ view: "subs" }}
              search={toList}
            />
          }
        />
      </RowList>
      {mayNudge &&
        !one &&
        button(`Nudge ${plural(standing.nudge.count, "player")}`)}
    </Group>
  );
}

function Duties() {
  const { online } = useDay();
  const { duties: held, props, give } = useNight();
  const { read, duties, nameOf } = held;
  if (read.error instanceof ApiError && read.error.status === 403) return null;
  if ((read.error || read.isPaused) && !read.data)
    return (
      <Group name={DUTIES_HEADING}>
        <Failure
          error={readFailure(read.error, online)}
          retry={() => void read.refetch()}
        />
      </Group>
    );
  if (!duties?.length) return null;
  const given = duties.filter(({ holder }) => holder).length;
  return (
    <Group name={DUTIES_HEADING} fact={`${given} of ${duties.length}`}>
      <RowList label={DUTIES_HEADING} cells={FACT}>
        {duties.map(({ duty, holder, mayEdit, pending }) => (
          <ListRow
            key={duty}
            lead={dutySign(duty)}
            name={dutyName(duty)}
            fact={
              pending ? (
                <InFlight>{DUTY_SAVING}</InFlight>
              ) : holder ? (
                firstName(nameOf(holder))
              ) : (
                DUTY_OPEN
              )
            }
            open={
              mayEdit && props.time.beforeStart ? (
                <button type="button" onClick={() => give(duty)} />
              ) : undefined
            }
          />
        ))}
      </RowList>
    </Group>
  );
}

function Watch() {
  const { game, props } = useNight();
  if (!props.time.beforeStart || !game.watch.length) return null;
  return (
    <Group name={WATCH_HEADING}>
      <RowList label={WATCH_HEADING} cells={{}}>
        {game.watch.map((player) => (
          <ListRow
            key={player.name}
            name={player.name}
            meta={watchLine(player)}
          />
        ))}
      </RowList>
    </Group>
  );
}

/** Where and when, the pages of the game, and what changes the game itself. */
function TheGame({ children }: { children: ReactNode }) {
  const { guild, zone, home } = useDay();
  const { game, acts, roll } = useNight();
  const open = useGameLink(game);
  const jersey = jerseyWords(game);
  const rink = [game.rink, game.lockerRoom ?? game.room?.label]
    .filter(Boolean)
    .join(", ");
  const guide = rallyPlaceLink(
    guild,
    home.team.id,
    { id: game.id, rink: String(game.rink ?? "") },
    "hero",
    rink,
  );
  const note = typeof game.note === "string" ? game.note.trim() : "";
  return (
    <Group name={titleOf(game)}>
      <RowList label={titleOf(game)} cells={FACT}>
        {rink && <ListRow lead={<MapPin aria-hidden />} name={guide ?? rink} />}
        <ListRow
          lead={<Clock3 aria-hidden />}
          name="Puck drop"
          fact={clock(game.startsAt, zone)}
        />
        {jersey && (
          <ListRow lead={<Shirt aria-hidden />} name="Jersey" fact={jersey} />
        )}
        {note && <ListRow lead={<StickyNote aria-hidden />} name={note} />}
      </RowList>
      <RowList label="Pages of the game" cells={ROW}>
        <ListRow
          lead={<Rows3 aria-hidden />}
          name={game.lineupEnabled === false ? "Replies" : "Lineup"}
          open={<Link {...open("lineup")} />}
        />
        <ListRow
          lead={<ClipboardCheck aria-hidden />}
          name="Roll call"
          meta={roll.total ? `${roll.here} of ${roll.total} here` : undefined}
          open={<Link {...open("roll")} />}
        />
        <ListRow
          lead={<Trophy aria-hidden />}
          name="Wrap-up"
          open={<Link {...open("after")} />}
        />
        <ListRow
          lead={<BookOpen aria-hidden />}
          name="Game details"
          open={<Link {...open("game")} />}
        />
      </RowList>
      <Actions>
        {children}
        <DirectionsAction rink={String(game.rink ?? "")} />
      </Actions>
      <div className="rally-next__menu">{acts.menu(() => {})}</div>
    </Group>
  );
}
