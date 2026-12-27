import { Link } from "@tanstack/react-router";
import {
  Group,
  ListRow,
  Notice,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import {
  DUTY_NAMES,
  lateMinutesWords,
  RUNNING_LATE,
} from "../../../../src/copy";
import type { WhosIn } from "../../../../src/team/whos-in";
import { playerPaths } from "../../../routes";
import { Task } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { SHARED } from "../../page-actions";
import { ROW } from "../rows";
import { clubSearch, ordinal, plural } from "../shared";
import { Named } from "./named";
import { useView } from "./view";
import { benchWords, goalieWords } from "./who-words";
import { replyGroups } from "./words";

type Row = WhosIn["groups"][number]["rows"][number];
/** Groups that do not say a position by their name. */
const UNPLACED = ["Waitlist", "Maybe", "No reply", "Out"];
const factsOf = (row: Row) =>
  [
    row.sub && "Sub",
    ...(row.duties ?? []).map(
      (duty) => DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty,
    ),
    row.reconfirm && "Awaiting confirmation",
    row.late &&
      (row.lateMinutes ? lateMinutesWords(row.lateMinutes) : RUNNING_LATE),
    row.leavesEarly && "Leaves early",
  ]
    .filter(Boolean)
    .join(", ");

/** Every answer, the players by position and the rest under them. */
export function Who({ onClose }: { onClose(): void }) {
  const { data, me } = useView();
  const { guild } = useWorkspace();
  const who = data.whoIsIn;
  const { skaters, goalies } = who.header;
  const count = (name: string) =>
    replyGroups(who).find((group) => group.name === name)?.rows.length ?? 0;
  const open = (max: number | null | undefined, taken: number, what: string) =>
    max && max > taken ? plural(max - taken, `${what} spot`) : null;
  const spots = [
    open(skaters.max, skaters.in, "skater"),
    open(data.hero.counts?.goalies.max, goalies, "goalie"),
  ].filter(Boolean);
  const counts: [string, number][] = [
    ["Maybe", count("Maybe")],
    ["Out", count("Out")],
    ["No reply", count("No reply")],
  ];
  return (
    <Task {...SHARED} title="Who’s in" paint="accent" onClose={onClose}>
      <div className="stride-game-before__bench">
        <p>{benchWords({ skaters, goalies: { in: goalies } }, !who.gap)}</p>
        {skaters.max && (
          <div className="stride-after__ticks" aria-hidden="true">
            {Array.from({ length: skaters.max }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a place in a row of ticks
              <i key={index} data-on={index < skaters.in || undefined} />
            ))}
          </div>
        )}
        {spots.length > 0 && <small>{spots.join(", ")} open</small>}
      </div>
      {who.gap && (
        <Notice tone="error">{goalieWords(who.gap.maybeName)}</Notice>
      )}
      <dl className="stride-game-before__counts">
        {counts.map(([name, many]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{many}</dd>
          </div>
        ))}
      </dl>
      {replyGroups(who).map(({ name, rows }) => (
        <Group key={name} name={name} fact={rows.length}>
          <RowList label={name} cells={ROW}>
            {rows.map((row) => {
              const mine = row.personId === me?.personId;
              const facts = factsOf(row);
              return (
                <ListRow
                  key={row.personId}
                  item={row.personId}
                  lead={
                    <Plate
                      number={row.numeral}
                      name={row.name}
                      me={mine}
                      state={row.late ? "late" : undefined}
                    />
                  }
                  name={
                    <Named
                      name={mine ? "You" : row.name}
                      code={UNPLACED.includes(name) ? row.position : undefined}
                    />
                  }
                  meta={
                    row.place
                      ? [
                          `${ordinal(row.place)}${row.goalie ? " goalie" : ""}`,
                          facts,
                        ]
                          .filter(Boolean)
                          .join(", ")
                      : facts || undefined
                  }
                  open={
                    <Link
                      to={playerPaths.person}
                      params={{ personId: row.personId }}
                      search={clubSearch(guild)}
                    />
                  }
                />
              );
            })}
          </RowList>
        </Group>
      ))}
    </Task>
  );
}
