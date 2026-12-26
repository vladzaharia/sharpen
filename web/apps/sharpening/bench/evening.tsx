import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { cycles, pairs } from "../../../../src/copy";
import { hollowLabel } from "../../../../src/hollows";
import { dashboardQuery, type EventRoster } from "../../../client";
import { grindPaths } from "../../../routes";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { ringsShort } from "../jobs";
import { life } from "../stock";
import { inches } from "./art";

/** What the evening still asks for: the pairs that wait, and each ring too short for them. */
export function Evening({
  event,
  told,
}: {
  event: EventRoster;
  /** The ring whose life is already told above. */
  told?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { data } = useQuery(dashboardQuery(guild));
  const short = data
    ? ringsShort(
        event,
        data.hollows.map((ring) => ({
          id: ring.id,
          left: life(ring, data.settings).left,
        })),
        data.settings.cyclesPerBlade,
      ).filter(({ id }) => id !== told)
    : [];
  return (
    <div className="grind-bench__evening">
      <span>{pairs(event.order.length)} to go</span>
      {short.map(({ id, needed, left }) => (
        <Link
          key={id}
          to={grindPaths.hollows}
          search={{ ...scopedSearch(search, guild), side: `ring/${id}` }}
        >
          <TriangleAlert aria-hidden />
          <strong>
            <span className="sr-only">{hollowLabel(id)}, </span>
            <span aria-hidden="true">{inches(id)}</span>
          </strong>
          {cycles(needed)} needed, {left} left
        </Link>
      ))}
    </div>
  );
}
