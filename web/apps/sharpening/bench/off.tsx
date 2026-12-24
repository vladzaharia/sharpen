import { Link, useSearch } from "@tanstack/react-router";
import { Power } from "lucide-react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { personalHref } from "../../../own-profile";
import { playerPaths } from "../../../routes";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { Bare, BenchState } from "./state";

/** Grind while sharpening is off. A manager can turn it on from here. */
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
          <a
            className={buttonClass({
              variant: "secondary",
              size: "big",
              wide: true,
            })}
            href={personalHref(
              guild,
              `${playerPaths.profile}?${new URLSearchParams({ guild })}`,
            )}
          >
            My profile
          </a>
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
        </div>
      </Bare>
    </BenchState>
  );
}
