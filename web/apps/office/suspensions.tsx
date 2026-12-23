import { Link, useSearch } from "@tanstack/react-router";
import { Ban } from "lucide-react";
import { Empty, Failure, Pending } from "../../../packages/ui/src";
import { gamesLeft } from "../../../src/copy";
import { Place } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./discipline.css?url";
import { useSuspended } from "./suspended-data";

/** Who is sitting out, whichever team they play for. A row opens their record. */
export function SuspensionsPage() {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useSuspended(scope.guild, scope.manager);
  const rows = query.data;
  return (
    <Place
      id="office-suspensions"
      title="Suspended"
      paint="snow"
      low
      sign={<Ban />}
      fact={rows?.length || undefined}
    >
      <Styles href={css} />
      {!rows ? (
        query.isError ? (
          <Failure error={query.error} retry={() => void query.refetch()} />
        ) : (
          <Pending />
        )
      ) : rows.length === 0 ? (
        <Empty>Nobody is suspended</Empty>
      ) : (
        <ul className="office-discipline__rows" aria-label="Suspended">
          {rows.map((row) => (
            <li key={row.personId}>
              <Link
                className="office-discipline__press"
                to="/teams/$teamId"
                params={{ teamId: row.teamId }}
                search={{
                  ...scopedSearch(search, scope.guild),
                  part: "discipline",
                  player: row.personId,
                }}
              >
                <span className="office-discipline__who">
                  <b>{row.name}</b>
                  <small>{row.team}</small>
                </span>
                <span className="office-discipline__end office-discipline__danger">
                  {gamesLeft(row.openEnded ? null : row.remaining)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Place>
  );
}
