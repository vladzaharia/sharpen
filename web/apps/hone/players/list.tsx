import {
  ChevronRight,
  ClipboardList,
  Layers,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import {
  Button,
  Chips,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import {
  GROUP_PLAN,
  LEADERS_GOALIES,
  LEADERS_SKATERS,
} from "../../../../src/copy";
import { topics } from "../../../../src/team/coaching/topics";
import { plural } from "../../../team/format";
import { clubDay } from "../club-zone";
import type { HubData, Visit } from "../data";
import { dateVisit } from "../date/model";
import { DrillStill, FilmStill, momentStills, useStills } from "../film";
import { Marks } from "../one/marks";
import { Row, Rows, Verdict } from "../one/row";
import { answerWords } from "../replay/answer-words";
import { counter, observationTime } from "../review/model";
import { drillFor } from "../training-choice";
import {
  linkable,
  newClips,
  type PlayerClip,
  type PlayerRow,
  type Role,
  sentClips,
} from "./model";

/** So many stand in a list before it asks for the rest. */
const FEW = 4;

export type SideProps = {
  data: HubData;
  /** Every player, or those of one date. */
  rows: PlayerRow[];
  game?: string;
  busy?: boolean;
  go: (visit: Visit) => void;
};

export const playerVisit = ({ id }: Pick<PlayerRow, "id">, game?: string) =>
  game
    ? dateVisit({ kind: "player", id }, game)
    : ({ page: "players", player: id } satisfies Visit);

export const clipVisit = (clip: PlayerClip): Visit => ({
  ...dateVisit({ kind: "player", id: clip.player.id }, clip.row.id, {
    detail: clip.habit,
  }),
  watch: clip.id,
});

/** The players, each with what needs work first. It stands on the field of the
 * page it is a side of. */
export function PlayersList({ data, rows, game, busy, go }: SideProps) {
  const me = data.practice.self?.id;
  const [role, choose] = useState<Role>();
  const of = (one: Role) => rows.filter((p) => p.roles.includes(one));
  const skaters = of("skater");
  const goalies = of("goalie");
  const both = skaters.length > 0 && goalies.length > 0;
  return (
    <>
      {both && (
        <Chips
          single
          label="Show"
          options={[
            { value: "all", label: "All", count: rows.length },
            {
              value: "skater",
              label: LEADERS_SKATERS,
              count: skaters.length,
            },
            {
              value: "goalie",
              label: LEADERS_GOALIES,
              count: goalies.length,
            },
          ]}
          value={[role ?? "all"]}
          onChange={([next]) =>
            choose(next === "skater" || next === "goalie" ? next : undefined)
          }
        />
      )}
      <ul className="hone-players__list" aria-label="Players">
        {(both && role ? of(role) : rows).map((p) => {
          const film = !!p.habit || p.games > 0 || p.shifts > 0;
          const link = !film && !!linkable(data, p);
          return (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy || (!film && !link)}
                data-none={film || link ? undefined : ""}
                onClick={() => go(playerVisit(p, link ? undefined : game))}
              >
                <Plate number={p.number ?? null} name={p.name} size={40} />
                <span className="hone-players__who">
                  <b>{p.id === me ? "You" : p.name}</b>
                  <small>
                    {p.habit
                      ? topics[p.habit.key].name
                      : p.shifts
                        ? plural(p.shifts, "shift")
                        : film
                          ? plural(p.games, "game")
                          : link
                            ? "Link player"
                            : "No clips"}
                    {p.color && `, ${p.color}`}
                  </small>
                </span>
                {p.habit && <Marks hits={p.habit.hits} seen={p.habit.seen} />}
                {link && <ChevronRight aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const words = (clip: PlayerClip) => answerWords(clip.moment, false).film;
const whose = ({ player, row }: PlayerClip) =>
  `${player.name}, ${clubDay(row.at)}`;

export function Still({
  clip,
}: {
  clip: Pick<PlayerClip, "item" | "film" | "moment">;
}) {
  const { near, pictures } = useStills(momentStills(clip.item));
  return (
    <span ref={near} className="hone-date__still">
      <FilmStill
        film={{ id: clip.film }}
        at={clip.moment.decision}
        picture={pictures.decision ?? pictures.before}
        follows
      />
    </span>
  );
}

/** Beside the players: their newest plays, what was sent and the drills that
 * more than one of them needs. */
export function PlayersAside({ data, rows, game, busy, go }: SideProps) {
  const [first, ...more] = newClips(data, rows, game);
  const sent = sentClips(data, rows, game);
  const shared = together(rows);
  const [every, showEvery] = useState(false);
  return (
    <>
      {first && (
        <section className="hone-players__new">
          <h2 className="hone-date__h">New</h2>
          <button
            type="button"
            className="hone-players__clip"
            disabled={busy}
            onClick={() => go(clipVisit(first))}
          >
            <Still clip={first} />
            <b>{words(first)}</b>
            <small>{whose(first)}</small>
          </button>
          {more.length > 0 && (
            <Rows label="New">
              {more.slice(0, FEW - 1).map((clip) => (
                <Row
                  key={clip.player.id}
                  item={clip.player.id}
                  still={<Still clip={clip} />}
                  tab={observationTime(clip.item.at)}
                  name={words(clip)}
                  fact={whose(clip)}
                  end={<Verdict habit={clip.habit} clip={clip.item} />}
                  onOpen={() => go(clipVisit(clip))}
                />
              ))}
            </Rows>
          )}
        </section>
      )}
      {sent.length > 0 && (
        <section>
          <h2 className="hone-date__h">Sent</h2>
          <RowList label="Sent" cells={{ lead: true, action: true }}>
            {(every ? sent : sent.slice(0, FEW)).map((clip) => (
              <ListRow
                key={`${clip.player.id}.${clip.id}`}
                item={`${clip.player.id}.${clip.id}`}
                lead={
                  <Plate
                    number={clip.player.number ?? null}
                    name={clip.player.name}
                    size={40}
                  />
                }
                name={clip.player.name}
                meta={`${topics[clip.habit].name}, ${clubDay(clip.row.at)}`}
                action={<ChevronRight aria-hidden />}
                open={
                  <button
                    type="button"
                    aria-label={`${clip.player.name}, ${words(clip)}`}
                    disabled={busy}
                    onClick={() => go(clipVisit(clip))}
                  />
                }
              />
            ))}
          </RowList>
          {!every && sent.length > FEW && (
            <Button variant="quiet" onClick={() => showEvery(true)}>
              Show all {sent.length}
            </Button>
          )}
        </section>
      )}
      <section>
        <h2 className="hone-date__h">
          {shared.length ? "Work on it together" : "Drills"}
        </h2>
        {shared.length > 0 && (
          <Rows label="Work on it together">
            {shared.map(({ drill, who }) => (
              <Row
                key={`${drill.i}-${drill.detail}`}
                item={`${drill.i}-${drill.detail}`}
                still={<DrillStill drill={drill.x} cut />}
                tab={`${drill.x.minutes} min`}
                name={drill.x.title}
                fact={who.map((p) => p.name).join(", ")}
                onOpen={() => go({ page: drill.i, detail: drill.detail })}
              />
            ))}
          </Rows>
        )}
        <Ways
          ways={[
            {
              label: GROUP_PLAN,
              sign: ClipboardList,
              go: () => go({ page: "plan" }),
            },
            {
              label: "All drills",
              sign: Layers,
              go: () => go({ page: "library" }),
            },
          ]}
        />
      </section>
    </>
  );
}

export type Way = {
  label: string;
  fact?: string;
  sign: LucideIcon;
  go: () => void;
};

export function Ways({ ways }: { ways: Way[] }) {
  if (!ways.length) return null;
  return (
    <div className="hone-date__ways">
      <RowList label="More" cells={{ lead: true, action: true }}>
        {ways.map(({ label, fact, sign: Sign, go }) => (
          <ListRow
            key={label}
            item={label}
            name={label}
            meta={fact}
            lead={<Sign aria-hidden />}
            action={<ChevronRight aria-hidden />}
            open={<button type="button" aria-label={label} onClick={go} />}
          />
        ))}
      </RowList>
    </div>
  );
}

type Shared = {
  drill: NonNullable<ReturnType<typeof drillFor>>;
  who: PlayerRow[];
};

/** The drills that are the first drill of two or more of them. */
export function together(rows: PlayerRow[]): Shared[] {
  const drills = new Map<string, Shared>();
  for (const row of rows) {
    if (!row.habit) continue;
    const goalie = counter(row.habit.key, { kind: "player", id: row.id });
    const drill = drillFor(row.habit.key, !!goalie);
    if (!drill) continue;
    const key = `${drill.i}-${drill.detail}`;
    const one = drills.get(key) ?? { drill, who: [] };
    one.who.push(row);
    drills.set(key, one);
  }
  return [...drills.values()]
    .filter((one) => one.who.length > 1)
    .toSorted((a, b) => b.who.length - a.who.length)
    .slice(0, FEW - 1);
}
