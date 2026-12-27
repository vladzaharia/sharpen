import { Link, useLocation, useSearch } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { buttonClass } from "../packages/ui/src/buttons";
import { MY_PROFILE } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { ownProfileDoor } from "./own-profile";
import { SharpeningOff } from "./sharpening-off";
import { scopedSearch, useWorkspace } from "./workspace";

/** Sharpening's pages answer "Sharpening is off" while it is off; managers get Open settings, others their profile. */
export function SharpeningGate({ children }: { children: ReactNode }) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  if (moduleOn(scope, "sharpening")) return <>{children}</>;
  return (
    <SharpeningOff
      action={
        scope.manager ? (
          <Link
            className={buttonClass({ variant: "primary" })}
            to="/settings"
            search={scopedSearch(search, scope.guild)}
          >
            Open settings
          </Link>
        ) : (
          <Link
            className={buttonClass({ variant: "primary" })}
            {...ownProfileDoor(
              undefined,
              scope.guild,
              scopedSearch(search, scope.guild),
              pathname,
            )}
          >
            {MY_PROFILE}
          </Link>
        )
      }
    />
  );
}

export const gated = (Page: ComponentType) =>
  function GatedPage() {
    return (
      <SharpeningGate>
        <Page />
      </SharpeningGate>
    );
  };
