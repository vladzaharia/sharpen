import {
  APP_PLAYER,
  GOALIE_WAITLIST,
  NO_GOALIE,
  ordinal,
  POSITION_NAMES,
  SCRATCH,
  SUB,
  WAITLIST,
} from "../../src/copy";
import type { readGame } from "../../src/team/games";
import { CapacityTicks, HeadcountBar, IceSheet, JerseyDisc } from "../brand";
import { Badge, badgeTone, Empty, Panel, StatusBadge } from "../ui";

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

/** People grouped by answer in the order the bar reads. A group nobody is in is left out. */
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

/** The bar's counts: In, Waitlist and No reply are the read's own counts (what Game Day's Home shows); Maybe and Out come from the rows. A player waiting to reconfirm a moved game has no standing answer, so reads as No reply here and as In on the seat line. */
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
    row.kind === "sub" ? SUB : row.kind === "guest" ? "Guest" : null,
  ]
    .filter(Boolean)
    .join(" · ");

function PersonRow({ row }: { row: RosterRow }) {
  const role = roleOf(row);
  return (
    <li className="game-person">
      {row.number ? (
        <JerseyDisc number={row.number} size={32} />
      ) : (
        <span className="game-person__blank" aria-hidden />
      )}
      <span className="game-person__name">
        <strong>{row.name}</strong>
        {role && <span className="muted">{role}</span>}
      </span>
      {row.suspended && <StatusBadge status="suspended" />}
      {row.answer === "waiting" && row.place !== null && (
        <Badge>{ordinal(row.place)}</Badge>
      )}
    </li>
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
          <Badge tone={badgeTone("low")}>{NO_GOALIE}</Badge>
        ) : undefined
      }
    >
      {roster.length === 0 ? (
        <Empty>Nobody on the roster.</Empty>
      ) : (
        <>
          <HeadcountBar counts={headcountOf(roster, counts)} />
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
              <ul>
                {group.rows.map((row) => (
                  <PersonRow key={row.personId} row={row} />
                ))}
              </ul>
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
    const seats = SEATS[line.kind];
    if (!seats) continue;
    groups.push({
      key: `${line.kind}${line.number}`,
      title: `${line.kind === "line" ? "Line" : "Pair"} ${line.number}`,
      places: seats.map(([suffix, role]) => {
        const slot = line.slots.find((item) => item.slot.endsWith(suffix));
        return {
          slot: `${line.kind}${line.number}${suffix}`,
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
}: {
  lineup: Lineup;
  roster: readonly RosterRow[];
}) {
  const people = new Map(roster.map((row) => [row.personId, row]));
  const groups = lineupGroups(lineup);
  return (
    <IceSheet className="game-lineup">
      <h2>Lineup</h2>
      {groups.map((group) => (
        <section className="game-line" key={group.key}>
          <h3>{group.title}</h3>
          <ul>
            {group.places.map((place) => {
              // A place with someone in it who is no longer on the roster is still filled.
              const person = place.personId
                ? (people.get(place.personId) ?? {
                    name: APP_PLAYER,
                    number: "",
                  })
                : null;
              return (
                <li
                  key={place.slot}
                  className={person ? "game-seat" : "game-seat game-seat--open"}
                >
                  {person ? (
                    <>
                      {person.number ? (
                        <JerseyDisc number={person.number} size={32} />
                      ) : (
                        <span className="game-person__blank" aria-hidden />
                      )}
                      <span className="game-person__name">
                        <strong>{person.name}</strong>
                        {place.role && (
                          <span className="muted">{place.role}</span>
                        )}
                      </span>
                    </>
                  ) : (
                    <>
                      <JerseyDisc number="" size={32} variant="gap" />
                      <span className="game-person__name">
                        <span className="muted">Open</span>
                        {place.role && (
                          <span className="muted">{place.role}</span>
                        )}
                      </span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </IceSheet>
  );
}

export function LineupEmpty() {
  return (
    <Panel title="Lineup" className="game-roster">
      <Empty>No lineup yet.</Empty>
    </Panel>
  );
}
