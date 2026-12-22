import { Link, useSearch } from "@tanstack/react-router";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { appHref } from "../../../client";
import { playerPaths } from "../../../routes";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { Bare, BenchState } from "./state";

/** Grind while sharpening is off. A manager can turn it on from here. */
export function SharpeningOff() {
  const { guild, manager, server } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <BenchState name={server?.name ?? "Sharpening"} paint="steel">
      <Bare lines={["Sharpening", "is off"]} skate="off">
        {manager && (
          <Link
            className={buttonClass({
              variant: "primary",
              size: "big",
              wide: true,
            })}
            to="/settings"
            search={scopedSearch(search, guild)}
          >
            Open settings
          </Link>
        )}
        <a
          className={buttonClass({ variant: "quiet", size: "big", wide: true })}
          href={appHref(
            `${playerPaths.profile}?${new URLSearchParams({ guild })}`,
          )}
        >
          My profile
        </a>
      </Bare>
    </BenchState>
  );
}
