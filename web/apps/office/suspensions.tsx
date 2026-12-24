import { useNavigate, useSearch } from "@tanstack/react-router";
import { DataTable, Empty, Pending, Plate } from "../../../packages/ui/src";
import { gamesLeft, MANAGERS_ONLY, SUSPENSIONS } from "../../../src/copy";
import { QueryFailure } from "../../dashboard";
import { RosterStyles } from "../../office-roster";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./discipline.css?url";
import { NameCell, PersonCellStyles, TeamCell } from "./parts/person-cells";
import { useSuspended } from "./suspended-data";

/** Who is sitting out, whichever team they play for. A row opens their record. */
export function SuspensionsPage() {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const query = useSuspended(scope.guild, scope.manager);
  const rows = query.data;
  const open = (personId: string) => {
    const row = rows?.find((one) => one.personId === personId);
    if (!row) return;
    void navigate({
      to: "/teams/$teamId",
      params: { teamId: row.teamId },
      search: {
        ...scopedSearch(search, scope.guild),
        part: "discipline",
        player: personId,
      },
    });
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
        <Empty>{MANAGERS_ONLY}</Empty>
      ) : !rows ? (
        query.isError ? (
          <QueryFailure
            error={query.error}
            retry={() => void query.refetch()}
          />
        ) : (
          <Pending />
        )
      ) : rows.length === 0 ? (
        <Empty>Nobody is suspended</Empty>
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
    </Place>
  );
}
