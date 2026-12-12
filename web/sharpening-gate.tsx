import { Link, useSearch } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { SHARPENING_OFF } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { Empty } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

/** Sharpening's pages answer "Sharpening is off" while it is off; managers get Open settings. */
export function SharpeningGate({ children }: { children: ReactNode }) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  if (moduleOn(scope, "sharpening")) return <>{children}</>;
  return (
    <Empty
      action={
        scope.manager && (
          <Link
            className="button"
            to="/settings"
            search={scopedSearch(search, scope.guild)}
          >
            Open settings
          </Link>
        )
      }
    >
      {SHARPENING_OFF}
    </Empty>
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
