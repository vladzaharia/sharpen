import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Failure } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { MY_APPS, MY_PROFILE } from "../../../src/copy";
import { ApiError, profileQuery } from "../../client";
import { useArrival } from "../../shell/place";
import { useTop } from "../../shell/stage";
import { scopedSearch, ViewerScope } from "../../workspace";
import { MeField } from "../player/me-field";
import { MyProfile } from "../player/profile-sheet";

/** My profile in Home's frame, for the server Home has chosen. */
export function HomeProfile({
  guild,
  saved,
}: {
  guild: string;
  saved(): void;
}) {
  const root = useArrival("me", MY_PROFILE);
  const [paint, setPaint] = useState<Paint>();
  useTop(paint ?? null);
  return (
    <div ref={root} className="home-me" data-painted={paint && ""}>
      <MeField
        paint={paint}
        head={
          <h1 tabIndex={-1}>
            <Link
              to="/apps"
              search={(now) => scopedSearch(now, guild, { from: "app" })}
              aria-label={`Back to ${MY_APPS}`}
            >
              <ArrowLeft aria-hidden />
            </Link>
            {MY_PROFILE}
          </h1>
        }
      >
        {/* Another server's is another task: nothing typed or read crosses over. */}
        <ServerProfile
          key={guild}
          guild={guild}
          saved={saved}
          onPaint={setPaint}
        />
      </MeField>
    </div>
  );
}

function ServerProfile({
  guild,
  saved,
  onPaint,
}: {
  guild: string;
  saved(): void;
  onPaint(paint?: Paint): void;
}) {
  const own = useQuery({
    ...profileQuery(guild),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const refused =
    own.error instanceof ApiError && own.error.status < 500
      ? own.error
      : undefined;
  const viewer = refused ? undefined : own.data;
  // Who is asking is checked before anything kept is shown.
  if (!viewer || (own.isFetching && !own.isFetchedAfterMount)) {
    const failed = own.isError || own.isPaused;
    return (
      <div className="stride-season__hero stride-me__hero" aria-busy={!failed}>
        {failed ? (
          <Failure
            error={own.error ?? new Error("Profile unavailable offline.")}
            retry={() => void own.refetch()}
          />
        ) : (
          <span className="sr-only" role="status">
            Loading
          </span>
        )}
      </div>
    );
  }
  return (
    <ViewerScope guild={guild} viewer={viewer}>
      <MyProfile saved={saved} onPaint={onPaint} />
    </ViewerScope>
  );
}
