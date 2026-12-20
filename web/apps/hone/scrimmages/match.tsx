import { Link, useSearch } from "@tanstack/react-router";
import { REVIEW_ROSTER_MATCH } from "../../../../src/copy";
import { playerPaths } from "../../../routes";
import { scopedSearch } from "../../../workspace";

export function ReviewMatch({ guild }: { guild: string }) {
  const scope = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      to={playerPaths.profile}
      search={scopedSearch(scope, guild)}
    >
      {REVIEW_ROSTER_MATCH}
    </Link>
  );
}
