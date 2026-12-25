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
import { Cloth } from "./cloth";
import { Back } from "./sweater";

/** On Home the page is the back of the sweater, as My apps is. */
const SEWN = {
  cloth: (waiting?: boolean) => <Cloth waiting={waiting} />,
  back: (who?: { name?: string; number?: string }) => <Back {...who} />,
};

const WAITING = {
  error: null,
  isError: false,
  isPaused: false,
  isFetching: true,
  refetch() {},
};

function Head({ guild }: { guild: string }) {
  return (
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
  );
}

/** Its frame until the list of apps says who asks. */
export function HomeProfileWait({ guild }: { guild: string }) {
  return (
    <div className="home-me" aria-busy="true">
      <MeField head={<Head guild={guild} />}>
        <Unread read={WAITING} sewn={SEWN} />
      </MeField>
    </div>
  );
}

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
      <MeField paint={paint} head={<Head guild={guild} />}>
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
    return (
      <Unread read={own} sewn={SEWN} onPaint={onPaint} onUnread={onUnread} />
    );
  return (
    <ViewerScope guild={guild} viewer={viewer}>
      <MyProfile
        saved={saved}
        sewn={SEWN}
        onPaint={onPaint}
        onUnread={onUnread}
      />
    </ViewerScope>
  );
}
