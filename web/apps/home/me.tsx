import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { MY_APPS, MY_PROFILE } from "../../../src/copy";
import { ApiError, profileQuery } from "../../client";
import { useArrival } from "../../shell/place";
import { useTop } from "../../shell/stage";
import { scopedSearch, ViewerScope } from "../../workspace";
import { MeField } from "../player/me-field";
import { Unread } from "../player/me-unread";
import { MyProfile } from "../player/profile-sheet";

/** My profile in Home's frame, for the server Home has chosen. */
export function HomeProfile({
  guild,
  saved,
  onUnread,
}: {
  guild: string;
  saved(): void;
  /** It could not be read: it needs no room beside it, and says itself that there is no signal. */
  onUnread(unread: boolean): void;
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
          onUnread={onUnread}
        />
      </MeField>
    </div>
  );
}

function ServerProfile({
  guild,
  saved,
  onPaint,
  onUnread,
}: {
  guild: string;
  saved(): void;
  onPaint(paint?: Paint): void;
  onUnread(unread: boolean): void;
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
  if (!viewer || (own.isFetching && !own.isFetchedAfterMount))
    return <Unread read={own} onPaint={onPaint} onUnread={onUnread} />;
  return (
    <ViewerScope guild={guild} viewer={viewer}>
      <MyProfile saved={saved} onPaint={onPaint} onUnread={onUnread} />
    </ViewerScope>
  );
}
