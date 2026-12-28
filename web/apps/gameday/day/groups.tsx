import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import {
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
  DUTY_SKIPPED,
  NO_REPLY,
  SUBS,
  SUSPENDED,
  WATCH_HEADING,
} from "../../../../src/copy";
import { ApiError } from "../../../client";
import { dutySign } from "../../../duty-sign";
import { SideLink } from "../../../shell/area";
import { clock, plural } from "../../../team/format";
import { Button, InFlight } from "../../../ui";
import { scopedSearch } from "../../../workspace";
import { NeedRows } from "../alerts";
import { useRollRows } from "../attendance";
import { readFailure } from "../data";
import { dutyName } from "../duties";
import { goneGoalie } from "../jobs";
import { effectiveAnswers } from "../lineup-model";
import { MARKED } from "../marks";
import type { Game } from "../ops";
import { arrival, markWord } from "../ops";
import { PhoneRow } from "../phone";
import { useNudge } from "./chase";
import { useDay, useNight } from "./context";
import { useGameLink } from "./parts";
import { firstName } from "./words";

const FACT = { lead: true, fact: true };
const LEAD = [
  ["GP", "Games played"],
  ["G", "Goals"],
  ["A", "Assists"],
  ["PTS", "Points"],
] as const;

/** One tick for each, in order. The words beside it say how many. */
const Ticks = ({ on }: { on: readonly boolean[] }) => (
  <div className="rally-day__ticks" aria-hidden="true">
    {on.map((is, at) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a tick is only its place
      <i key={at} data-on={is || undefined} />
    ))}
  </div>
);

type Who = Game["people"][number] & {
  meta?: string;
  fact?: ReactNode;
  state?: PlateState;
  rank: number;
};
/** Who is in, and each one who is not simply in: out first, then the ones to ask. */
export function Who({ nudged }: { nudged?: boolean }) {
  const { guild, online, home, zone } = useDay();
  const { game, props } = useNight();
  const search = useSearch({ strict: false });
  const { standing } = game;
  const { nudge, busy } = useNudge(game.id);
  const answers = effectiveAnswers(game, props.ops);
  const { beforeStart } = props.time;
  const silent = new Set(standing.nudge.people.map(({ id }) => id));
  const mayNudge = !nudged && beforeStart && standing.nudge.count > 0;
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
        ? [{ ...person, meta: NO_REPLY, rank: 1 }]
        : [];
    })
    .sort((a, b) => a.rank - b.rank);
  const button = (words: string, person?: string) => (
    <Button
      data-tour={props.step === "roll" ? undefined : "gd-no-reply"}
      disabled={!online || busy}
      onClick={() => void nudge(person)}
    >
      {words}
    </Button>
  );
  const one =
    standing.nudge.count === 1 && rows.find(({ id }) => silent.has(id));
  const { skaters, skatersOf: total } = standing;
  const toList = scopedSearch(search, guild, { team: home.team.id });
  return (
    <>
      <ul className="gd-need-rows rally-day__needs">
        <NeedRows game={game} guild={guild} online={online} />
      </ul>
      <Group
        name="Who’s in"
        fact={
          <span data-tour="gd-reply-counts">
            {total > skaters
              ? `${skaters} of ${total} skaters`
              : `${skaters} ${skaters === 1 ? "skater" : "skaters"}`}
          </span>
        }
        data-tour="gd-who"
      >
        {total > 0 && (
          <Ticks on={Array.from({ length: total }, (_, at) => at < skaters)} />
        )}
        <RowList label="Who’s in" cells={{ lead: true, action: true }}>
          {rows.map(({ id, name, number, meta, fact, state, suspended }) => (
            <ListRow
              key={id}
              item={id}
              lead={<Plate name={name} number={number} state={state} />}
              name={name}
              meta={meta}
              action={
                one && one.id === id && mayNudge ? (
                  button("Nudge", id)
                ) : fact ? (
                  <span className="rally-day__small">{fact}</span>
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
            name={SUBS}
            action={<ChevronRight aria-hidden />}
            open={<SideLink side="subs" />}
          />
        </RowList>
        {mayNudge &&
          !one &&
          button(`Nudge ${plural(standing.nudge.count, "player")}`)}
      </Group>
    </>
  );
}

export function Duties() {
  const { online } = useDay();
  const { game, duties: held, props, give } = useNight();
  const { read, duties, nameOf } = held;
  if (read.error instanceof ApiError && read.error.status === 403) return null;
  if ((read.error || read.isPaused) && !read.data)
    return (
      <Group name={DUTIES_HEADING}>
        <Failure
          error={readFailure(read.error, online, "Couldn’t load duties")}
          retry={() => void read.refetch()}
        />
      </Group>
    );
  if (!duties?.length) {
    // The game already says how many it has, so their rows are held while they load.
    const count = read.data ? 0 : (game.information?.duties ?? 0);
    if (!count) return null;
    return (
      <Group name={DUTIES_HEADING} aria-busy="true">
        <RowList label={DUTIES_HEADING} cells={FACT} aria-hidden="true">
          {Array.from({ length: count }, (_, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a held place is only its place
            <ListRow key={at} lead={<span />} name={"\u00a0"} data-waiting="" />
          ))}
        </RowList>
      </Group>
    );
  }
  const needed = duties.filter(({ skipped }) => !skipped);
  const given = needed.filter(({ holder }) => holder).length;
  return (
    <Group
      name={DUTIES_HEADING}
      fact={needed.length ? `${given} of ${needed.length}` : undefined}
    >
      <RowList label={DUTIES_HEADING} cells={FACT}>
        {duties.map(({ duty, holder, mayEdit, pending, skipped }) => (
          <ListRow
            key={duty}
            item={duty}
            lead={dutySign(duty)}
            name={dutyName(duty)}
            fact={
              pending ? (
                <InFlight>{DUTY_SAVING}</InFlight>
              ) : skipped ? (
                DUTY_SKIPPED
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

/** The opponent's leaders, as the league counts them. */
export function Watch() {
  const { game, props } = useNight();
  if (!props.time.beforeStart || !game.watch.length) return null;
  return (
    <Group name={WATCH_HEADING}>
      <table className="rally-day__leaders">
        <thead>
          <tr>
            <th scope="col">Player</th>
            {LEAD.map(([short, long]) => (
              <th key={short} scope="col">
                <abbr title={long}>{short}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {game.watch.map((player) => (
            <tr key={player.name}>
              <th scope="row">
                <span>
                  {player.number && <Plate number={player.number} size={28} />}
                  {player.name}
                </span>
              </th>
              <td>{player.games}</td>
              <td>{player.goals}</td>
              <td>{player.assists}</td>
              <td>{player.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Group>
  );
}

/** How to reach the player of the open job, and whether he has been there lately. */
export function Contact({ person }: { person: string }) {
  const { guild, home } = useDay();
  const { game } = useNight();
  const who = game.people.find(({ id }) => id === person);
  if (!who) return null;
  const { played } = who;
  return (
    <>
      <Group name={firstName(who.name)}>
        <PhoneRow
          key={person}
          guild={guild}
          csrf={home.csrf}
          team={home.team.id}
          personId={person}
          mine={home.viewer?.personId === person}
        />
      </Group>
      {played.length > 0 && (
        <Group
          name={played.length > 1 ? `Last ${played.length} games` : "Last game"}
          fact={`${played.filter(Boolean).length} played`}
        >
          <Ticks on={played} />
        </Group>
      )}
    </>
  );
}

/** Everybody of the game with his mark. A press opens the roll call at him. */
export function Players() {
  const { game, props } = useNight();
  const { ids, rows, marks } = useRollRows(props);
  const open = useGameLink(game);
  if (!ids.length) return null;
  return (
    <Group name="Players" fact={ids.length}>
      <RowList label="Players" cells={{ lead: true, fact: true }}>
        {ids.map((id) => {
          const row = rows.find(({ person }) => person.id === id);
          if (!row) return null;
          const status = marks.get(id)?.status ?? null;
          return (
            <ListRow
              key={id}
              item={id}
              lead={
                <Plate
                  name={row.person.name}
                  number={row.person.number}
                  state={MARKED[status ?? "none"]}
                />
              }
              name={row.person.name}
              meta={row.position}
              fact={status ? markWord(status) : undefined}
              open={<Link {...open("roll")} hash={`roll-${id}`} />}
            />
          );
        })}
      </RowList>
    </Group>
  );
}
