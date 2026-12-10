import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type ComponentType, type ReactNode, useEffect, useRef } from "react";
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

/** Like `gated`, for a page a manager without a Sharpener role opens too: the gate is the Sharpener's. */
export const operatorGated = (Page: ComponentType) => {
  const Gated = gated(Page);
  return function OperatorGatedPage() {
    const { operator } = useWorkspace();
    return operator ? <Gated /> : <Page />;
  };
};

/** Leaves once; the pending location re-renders this, and a bare Navigate would fire again. */
function Leave({ to }: { to: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const left = useRef(false);
  useEffect(() => {
    if (left.current) return;
    left.current = true;
    void navigate({ to, search: scopedSearch(search, guild), replace: true });
  }, [guild, navigate, search, to]);
  return <Pending page />;
}

/** `/`: Sharpening's Overview while it is on, else the first module that is on, else Settings. */
export function Home({ Overview }: { Overview: ComponentType }) {
  const { guild } = useWorkspace();
  const settings = useQuery({ ...settingsQuery(guild), retry: false });
  if (settings.isPending) return <Pending page />;
  if (!settings.data || moduleOn(settings.data, "sharpening"))
    return <Overview />;
  const home = MODULES.map(({ id }) =>
    moduleOn(settings.data, id) ? MODULE_HOME[id] : undefined,
  ).find(Boolean);
  return <Leave to={home ?? "/settings"} />;
}
