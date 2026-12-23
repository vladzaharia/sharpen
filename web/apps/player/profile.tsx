import { useParams, useSearch } from "@tanstack/react-router";
import { lazy } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import type { Search } from "../../router";
import { useWorkspace } from "../../workspace";
import { PlayerPage } from "./app";
import { PersonPage } from "./person";
import { SeasonPage } from "./season";
import { useSidePage } from "./sides";

const PersonalProfile = lazy(async () => ({
  default: (await import("../../people")).PlayerProfile,
}));

export function ProfilePage() {
  const teamOn = moduleOn(useWorkspace(), "team");
  const { personId } = useParams({ strict: false }) as { personId?: string };
  const { view } = useSearch({ strict: false }) as Search;
  if (view === "profile" && !personId) return <OldAddress />;
  if (!teamOn)
    return (
      <PlayerPage title={MY_PROFILE} kind="own" className="app-content">
        <PersonalProfile selfOnly memberApp />
      </PlayerPage>
    );
  return personId ? <PersonPage id={personId} /> : <SeasonPage />;
}

/** `?view=profile` was My profile's address: it opens beside the first page now. */
function OldAddress() {
  return useSidePage(({ view, ...search }) => ({ ...search, side: "profile" }));
}
