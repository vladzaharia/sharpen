import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { SHARPENING_OFF } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { settingsQuery } from "./client";

import { Empty, Pending } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

/** Sharpening's pages answer "Sharpening is off" while it is off; managers get Open settings. */
export function SharpeningGate({ children }: { children: ReactNode }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const settings = useQuery({ ...settingsQuery(guild), retry: false });
  if (settings.isPending) return <Pending page />;
  // Whoever may not read Settings sees the page, which the server answers itself.
  if (!settings.data || moduleOn(settings.data, "sharpening"))
    return <>{children}</>;
  return (
    <Empty
      action={
        settings.data.actor.manager && (
          <Link
            className="button"
            to="/settings"
            search={scopedSearch(search, guild)}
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
