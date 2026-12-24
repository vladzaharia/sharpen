import { Temporal } from "@js-temporal/polyfill";
import { useState } from "react";
import {
  Button,
  Group,
  ListRow,
  RowList,
  SelectField,
  Sweater,
} from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import {
  APPEAL_RECORD,
  appealDeadlineStatus,
  appealSent,
  gamesLeft,
  inTwelveMonths,
  MAJORS,
  THREE_PENALTY_GAMES,
} from "../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { keptOf } from "../../parts/season/log";
import { Task } from "../../shell/side";
import { dateLabel } from "../../team/format";
import type { MyTeam, PlayerMe } from "./api";
import { ALL_TEAMS } from "./preferred-team";
import type { useSuspension } from "./suspension";

/** What the league and the team keep about me. */
export function RecordFacts({
  person,
  suspension,
}: {
  person: PlayerMe;
  suspension: ReturnType<typeof useSuspension>;
}) {
  const kept = keptOf(person.stats);
  const { discipline } = person;
  return (
    <div className="stride-season__stack">
      <p className="stride-season__figures">
        <span>
          <small>Penalty min</small>
          <b>{kept?.pim ?? 0}</b>
        </span>
        {discipline && (
          <span>
            <small>{inTwelveMonths(THREE_PENALTY_GAMES)}</small>
            <b>{discipline.threePenalty}</b>
          </span>
        )}
        {discipline && (
          <span>
            <small>{inTwelveMonths(MAJORS)}</small>
            <b>{discipline.majors}</b>
          </span>
        )}
      </p>
      {!!suspension.rows.length && (
        <Group name="Suspensions">
          <RowList label="Suspensions" cells={{ action: true }}>
            {suspension.rows.map((row) => (
              <ListRow
                key={row.id}
                name={gamesLeft(row.left)}
                meta={[
                  row.teamName,
                  row.appealSentOn
                    ? appealSent(
                        dateLabel(
                          row.appealSentOn,
                          Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                        ),
                      )
                    : row.appealable &&
                      row.appealDeadline &&
                      appealDeadlineStatus(row.appealDeadline, suspension.today)
                        .label,
                ]
                  .filter(Boolean)
                  .join(", ")}
                action={
                  row.appealable && !row.appealSentOn ? (
                    <Button
                      disabled={suspension.working}
                      blocked={suspension.blocked}
                      onClick={() => suspension.record(row)}
                    >
                      {APPEAL_RECORD}
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </RowList>
        </Group>
      )}
      {kept && (!!kept.of || !!kept.played || !!kept.noShows) && (
        <Group name="Replies">
          <RowList label="Replies" cells={{ fact: true }}>
            {!!kept.of && (
              <ListRow
                name="Answered"
                fact={`${kept.answered} of ${kept.of}`}
              />
            )}
            {(!!kept.played || !!kept.noShows) && (
              <ListRow
                name="No-shows"
                fact={`${kept.noShows} of ${kept.played}`}
              />
            )}
          </RowList>
        </Group>
      )}
    </div>
  );
}

export function RecordTask({
  onClose,
  ...record
}: Parameters<typeof RecordFacts>[0] & { onClose: () => void }) {
  return (
    <Task title="Discipline" paint="steel" onClose={onClose}>
      <RecordFacts {...record} />
    </Task>
  );
}

type Kit = Pick<MyTeam, "id" | "name"> & Partial<MyTeam>;

/** Which season, and in which sweater. */
export function PickTask({
  teams,
  team,
  seasons = [],
  season,
  onPick,
  onClose,
}: {
  teams: Kit[];
  team?: string;
  seasons?: { id: string; name: string }[];
  season?: string;
  onPick: (picked: { team?: string; season?: string }) => void;
  onClose: () => void;
}) {
  const [shown, show] = useState(season ?? seasons[0]?.id ?? "");
  const pick = (id: string) => {
    show(id);
    onPick({ team, season: id === seasons[0]?.id ? undefined : id });
  };
  const options = seasons.map(({ id, name }) => ({ value: id, label: name }));
  const several = teams.length > 1;
  const cloth = (kit?: Kit) => (
    <Sweater number={kit?.numeral ?? ""} colors={kit?.jerseyColors?.home} />
  );
  return (
    <Task
      title={
        several && seasons.length > 1
          ? "Team and season"
          : several
            ? "Team"
            : "Season"
      }
      onClose={onClose}
    >
      <div className="stride-season__stack">
        {seasons.length > 3 ? (
          <SelectField
            label="Season"
            options={options}
            value={shown}
            onValueChange={(next) => next && pick(next)}
          />
        ) : (
          seasons.length > 1 && (
            <Slab
              label="Season"
              options={options}
              value={shown}
              onChange={pick}
            />
          )
        )}
        {several && (
          <fieldset className="stride-season__closet" aria-label="Team">
            <button
              type="button"
              aria-pressed={!team}
              onClick={() => onPick({ season })}
            >
              <span data-both>
                {cloth(teams[0])}
                {cloth(teams[1])}
              </span>
              {ALL_TEAMS.name}
            </button>
            {teams.map((kit) => (
              <button
                key={kit.id}
                type="button"
                aria-pressed={kit.id === team}
                onClick={() => onPick({ team: kit.id, season })}
              >
                {cloth(kit)}
                {kit.name}
              </button>
            ))}
          </fieldset>
        )}
      </div>
    </Task>
  );
}
