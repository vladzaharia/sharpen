import {
  APP_PLAYER,
  GOALIE_WAITLIST,
  NO_GOALIE,
  ordinal,
  POSITION_NAMES,
  RANK_NAMES,
  SCRATCH,
  SUB,
  WAITLIST,
} from "../../src/copy";
import type { readGame } from "../../src/team/games";
import { isSkaterSlot } from "../../src/team/lineup-slots";
import {
  CapacityTicks,
  HeadcountBar,
  JerseyDisc,
  type RinkSlot,
  rinkLines,
  rinkPositionForSlot,
  TacticalRink,
} from "../brand";
import { ListRow, RowList } from "../list";
import { Badge, Button, Empty, Panel, StatusBadge } from "../ui";
import { Segmented } from "./segmented";

type Read = ReturnType<typeof readGame>;
export type RosterRow = Read["roster"][number];
export type Lineup = NonNullable<Read["lineup"]>;
type Counts = Read["counts"];

const GROUPS = [
  ["in", "In"],
  ["waiting", WAITLIST],
  ["waiting-goalie", GOALIE_WAITLIST],
  ["maybe", "Maybe"],
  ["out", "Out"],
  ["none", "No reply"],
] as const;

/** Places are numbered per seat: skaters and goalies each have a first in line. */
const goalieWaiter = (row: RosterRow) => row.position === "G";

/** People grouped by answer in the order the totals appear. A group nobody is in is left out. */
export function answerGroups(roster: readonly RosterRow[]) {
  return GROUPS.flatMap(([answer, label]) => {
    const rows = roster.filter((row) =>
      answer === "waiting"
        ? row.answer === "waiting" && !goalieWaiter(row)
        : answer === "waiting-goalie"
          ? row.answer === "waiting" && goalieWaiter(row)
          : row.answer === answer,
    );
    // A waitlist reads in the order people are waiting.
    if (answer.startsWith("waiting"))
      rows.sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
    return rows.length > 0 ? [{ answer, label, rows }] : [];
  });
}

/** In, Waitlist and No reply match Game Day. Maybe and Out come from the rows.
 * Reconfirming a moved game keeps the seat, with no standing answer. */
export function headcountOf(
  roster: readonly RosterRow[],
  counts: Pick<Counts, "in" | "noReply" | "waitlist">,
) {
  const count = (answer: RosterRow["answer"]) =>
    roster.filter((row) => row.answer === answer).length;
  return {
    in: counts.in,
    waitlist: counts.waitlist.skaters + counts.waitlist.goalies,
    maybe: count("maybe"),
    out: count("out"),
    noReply: counts.noReply,
  };
}

const roleOf = (row: RosterRow) =>
  [
    row.position ? POSITION_NAMES[row.position] : null,
    row.mark ? RANK_NAMES[row.mark] : null,
    row.kind === "sub" ? SUB : row.kind === "guest" ? "Guest" : null,
  ]
    .filter(Boolean)
    .join(" · ");

function PersonRow({ row }: { row: RosterRow }) {
  return (
    <ListRow
      className="game-person"
      name={row.name}
      meta={roleOf(row)}
      lead={<JerseyDisc number={row.number} size={32} />}
      badge={
        row.suspended ? (
          <StatusBadge status="suspended" />
        ) : row.answer === "waiting" && row.place !== null ? (
          <Badge>{ordinal(row.place)}</Badge>
        ) : null
      }
    />
  );
}

/** The headcount against the seats, then everyone by answer. */
export function WhosIn({
  roster,
  counts,
  open,
}: {
  roster: readonly RosterRow[];
  counts: Counts;
  /** The game can still be played: a missing goalie matters. */
  open: boolean;
}) {
  const groups = answerGroups(roster);
  return (
    <Panel
      title="Who's in"
      className="game-roster"
      actions={
        open && roster.length > 0 && !counts.hasGoalie ? (
          <StatusBadge status="low">{NO_GOALIE}</StatusBadge>
        ) : undefined
      }
    >
      {roster.length === 0 ? (
        <Empty>Nobody on the roster.</Empty>
      ) : (
        <>
          <HeadcountBar counts={headcountOf(roster, counts)} roll />
          {(counts.skaters.max !== null || counts.goalies.max !== null) && (
            <div className="game-capacity">
              {counts.skaters.max !== null ? (
                <CapacityTicks
                  label="Skaters"
                  filled={counts.skaters.in}
                  capacity={counts.skaters.max}
                />
              ) : null}
              {counts.goalies.max !== null ? (
                <CapacityTicks
                  label="Goalies"
                  filled={counts.goalies.in}
                  capacity={counts.goalies.max}
                />
              ) : null}
            </div>
          )}
          {groups.map((group) => (
            <section className="game-group" key={group.answer}>
              <h3>
                {group.label} <span className="muted">{group.rows.length}</span>
              </h3>
              <RowList label={group.label} cells={{ lead: true, badge: true }}>
                {group.rows.map((row) => (
                  <PersonRow key={row.personId} row={row} />
                ))}
              </RowList>
            </section>
          ))}
        </>
      )}
    </Panel>
  );
}

export type LineupGroup = {
  key: string;
  title: string;
  /** A line or pair is a fixed row of places, a gap shown where a place is open. */
  places: { slot: string; role: string | null; personId: string | null }[];
};

const SEATS: Record<string, readonly [string, string | null][]> = {
  line: [
    ["W1", POSITION_NAMES.W],
    ["C", POSITION_NAMES.C],
    ["W2", POSITION_NAMES.W],
  ],
  pair: [
    ["L", POSITION_NAMES.D],
    ["R", POSITION_NAMES.D],
  ],
};

/** The published lineup by line, pair, goalies and the rest. */
export function lineupGroups(lineup: Lineup): LineupGroup[] {
  const groups: LineupGroup[] = [];
  const rest = (key: string, title: string, kind: string) => {
    const slots = lineup.lines
      .filter((line) => line.kind === kind)
      .flatMap((line) => line.slots);
    if (slots.length)
      groups.push({
        key,
        title,
        places: slots.map((slot) => ({
          slot: slot.slot,
          role: slot.label,
          personId: slot.personId,
        })),
      });
  };
  for (const line of lineup.lines) {
    if (line.slots.some((s) => isSkaterSlot(s.slot))) {
      groups.push({
        key: `line${line.number}`,
        title: `Line ${line.number}`,
        places: line.slots.map((s) => ({
          slot: s.slot,
          role: "",
          personId: s.personId,
        })),
      });
      continue;
    }
    const seats = SEATS[line.kind];
    if (!seats) continue;
    groups.push({
      key: `${line.kind}${line.number}`,
      title: `${line.kind === "line" ? "Line" : "Pair"} ${line.number}`,
      places: seats.map(([suffix, role]) => {
        const slot = line.slots.find((item) => item.slot.endsWith(suffix));
        return {
          slot:
            slot?.slot ??
            `${line.kind === "line" ? "L" : "P"}${line.number}${suffix}`,
          role,
          personId: slot?.personId ?? null,
        };
      }),
    });
  }
  rest("goal", "Goalies", "goal");
  rest("spare", "Spares", "spare");
  rest("unplaced", "Not placed", "unplaced");
  rest("scratch", SCRATCH, "scratch");
  return groups;
}

/** The lineup the players were told. */
export function LineupSheet({
  lineup,
  roster,
  selection,
}: {
  lineup: Lineup;
  roster: readonly RosterRow[];
  selection?: { line?: string; choose: (line?: string) => void };
}) {
  const choice = selection?.line;
  const people = new Map(roster.map((row) => [row.personId, row]));
  const groups = lineupGroups(lineup);
  const places = groups.flatMap((group) => group.places);
  const { line, options, positions } = rinkLines(
    places.map((place) => place.slot),
    choice && choice !== "all" ? Number(choice) : undefined,
  );
  // Players who have left the team are still in the published lineup.
  const personAt = (id: string | null) =>
    id ? (people.get(id) ?? { name: APP_PLAYER, number: "" }) : null;
  const slots = places.some((place) => isSkaterSlot(place.slot))
    ? []
    : places.flatMap((place): RinkSlot[] => {
        const position = positions.get(place.slot);
        if (!position) return [];
        const player = personAt(place.personId);
        return [
          { position, name: player?.name ?? null, number: player?.number },
        ];
      });
  const full = choice === "all" || slots.length === 0;
  return (
    <Panel title="Lineup" className="game-lineup">
      {slots.length > 0 && (
        <Segmented label="Show line" hideLabel fill>
          {options.length ? (
            options.map(({ number, label }) => (
              <Button
                key={number}
                aria-pressed={!full && line === number}
                onClick={() => {
                  if (full || line !== number)
                    selection?.choose(String(number));
                }}
              >
                {label}
              </Button>
            ))
          ) : (
            <Button aria-pressed={!full} onClick={() => selection?.choose()}>
              Goalie
            </Button>
          )}
          <Button aria-pressed={full} onClick={() => selection?.choose("all")}>
            Full lineup
          </Button>
        </Segmented>
      )}
      {!full && <TacticalRink slots={slots} />}
      {groups.length === 0 && <Empty>No lineup yet.</Empty>}
      {groups.map((group) => (
        <section
          className="game-line"
          key={group.key}
          hidden={
            !full &&
            group.places.some((place) => rinkPositionForSlot(place.slot))
          }
        >
          <h3>{group.title}</h3>
          <ul>
            {group.places.map((place) => {
              const person = personAt(place.personId);
              return (
                <li
                  key={place.slot}
                  className={person ? "game-seat" : "game-seat game-seat--open"}
                >
                  <JerseyDisc
                    number={person?.number}
                    size={32}
                    variant={person ? "default" : "gap"}
                  />
                  <span className="game-person__name">
                    {person ? (
                      <strong>{person.name}</strong>
                    ) : (
                      <span className="muted">Open</span>
                    )}
                    {place.role && place.role !== group.title && (
                      <span className="muted">{place.role}</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Panel>
  );
}

export function LineupEmpty() {
  return (
    <Panel title="Lineup" className="game-lineup-empty">
      <Empty>No lineup yet.</Empty>
    </Panel>
  );
}
