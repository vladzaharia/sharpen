import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useSearch } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { SHARPENING_OFF } from "../src/copy";
import { MODULES, moduleOn } from "../src/core/module-registry";
import { settingsQuery } from "./client";
import { MODULE_HOME } from "./navigation";
import { Empty, Pending } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

/** Sharpening's pages answer "Sharpening is off" while it is off; managers get Open settings. */
export function SharpeningGate({ children }: { children: ReactNode }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const settings = useQuery({ ...settingsQuery(guild), retry: false });
  if (settings.isPending) return <Pending />;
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

/** `/`: Sharpening's Overview while it is on, else the first module that is on, else Settings. */
export function Home({ Overview }: { Overview: ComponentType }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const settings = useQuery({ ...settingsQuery(guild), retry: false });
  if (settings.isPending) return <Pending />;
  if (!settings.data || moduleOn(settings.data, "sharpening"))
    return <Overview />;
  const home = MODULES.map(({ id }) =>
    moduleOn(settings.data, id) ? MODULE_HOME[id] : undefined,
  ).find(Boolean);
  return (
    <Navigate
      to={home ?? "/settings"}
      search={scopedSearch(search, guild)}
      replace
    />
  );
}
