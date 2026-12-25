import { Link, useSearch } from "@tanstack/react-router";
import { Power } from "lucide-react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { personalHref } from "../../../own-profile";
import { playerPaths } from "../../../routes";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { Bare, BenchState } from "./state";

/** Grind while sharpening is off. A manager can turn it on from here; anybody else goes to their profile. */
export function SharpeningOff() {
  const { guild, manager, server } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <BenchState
      name={server?.name ?? "Sharpening"}
      paint="steel"
      sign={<Power aria-hidden />}
    >
      <Bare lines={["Sharpening", "is off"]} skate="off">
        <div className="grind-bench__pairof">
          {manager ? (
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
          ) : (
            <a
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
              href={personalHref(
                guild,
                `${playerPaths.me}?${new URLSearchParams({ guild })}`,
              )}
            >
              My profile
            </a>
          )}
        </div>
      </Bare>
    </BenchState>
  );
}
