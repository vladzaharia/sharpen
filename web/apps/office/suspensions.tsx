import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DataTable, Plate } from "../../../packages/ui/src";
import { gamesLeft, MANAGERS_ONLY, SUSPENSIONS } from "../../../src/copy";
import { RosterStyles } from "../../office-roster";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { TeamDiscipline } from "./discipline";
import css from "./discipline.css?url";
import { NameCell, PersonCellStyles, TeamCell } from "./parts/person-cells";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { useSuspended } from "./suspended-data";
import { teamQuery } from "./team-data";

/** One player's record beside the list, from the team they sit out for. */
function Record({
  teamId,
  teamName,
  onClose,
}: {
  teamId: string;
  teamName: string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const team = useQuery(teamQuery(guild, teamId));
  return (
    <TeamDiscipline
      teamId={teamId}
      teamName={teamName}
      members={team.data?.members.filter((member) => !member.inactive) ?? []}
      onClose={onClose}
    />
  );
}

/** Who is sitting out, whichever team they play for. A row opens their record. */
export function SuspensionsPage() {
  const scope = useWorkspace();
  const query = useSuspended(scope.guild, scope.manager);
  const rows = query.data;
  const detail = usePageDetail("player");
  // A record stays open when a change takes its player off the list.
  const [held, setHeld] = useState<NonNullable<typeof rows>[number]>();
  const shown =
    rows?.find((one) => one.personId === detail.value) ??
    (held && held.personId === detail.value ? held : undefined);
  const open = (personId: string) => {
    setHeld(rows?.find((one) => one.personId === personId));
    detail.open(personId);
  };
  return (
    <Place
      id="office-suspensions"
      title={SUSPENSIONS}
      paint="snow"
      low
      sign={<Sign of="suspensions" />}
      fact={rows?.length || undefined}
      wide
    >
      <Styles href={css} />
      <RosterStyles />
      <PersonCellStyles />
      {!scope.manager ? (
        <EmptyPage sign={<Sign of="suspensions" />}>{MANAGERS_ONLY}</EmptyPage>
      ) : !rows ? (
        query.isError ? (
          <FailedRead
            what="suspensions"
            error={query.error}
            retry={() => void query.refetch()}
          />
        ) : (
          <LoadingRows what="suspensions" />
        )
      ) : rows.length === 0 ? (
        <EmptyPage sign={<Sign of="suspensions" />}>
          Nobody is suspended
        </EmptyPage>
      ) : (
        <DataTable
          label={SUSPENSIONS}
          columns={[
            { key: "player", label: "Player" },
            { key: "team", label: "Team" },
            { key: "kind", label: "Suspension", extra: true },
            { key: "left", label: "Left", num: true },
          ]}
          rows={rows.map((row) => ({
            id: row.personId,
            name: row.name,
            cells: [
              <span key="player" className="office-person__who">
                <Plate number={row.number} size={32} label={row.number} />
                <NameCell name={row.name} onOpen={() => open(row.personId)} />
              </span>,
              <TeamCell
                key="team"
                teams={[
                  {
                    id: row.teamId,
                    name: row.team,
                    logo_emoji_id: row.logoEmojiId,
                  },
                ]}
              />,
              row.kind ?? "",
              <span key="left" className="office-discipline__danger">
                {gamesLeft(row.openEnded ? null : row.remaining)}
              </span>,
            ],
          }))}
          onOpen={(id) => open(String(id))}
        />
      )}
      {scope.manager && shown && (
        <Record
          key={shown.personId}
          teamId={shown.teamId}
          teamName={shown.team}
          onClose={detail.close}
        />
      )}
    </Place>
  );
}
