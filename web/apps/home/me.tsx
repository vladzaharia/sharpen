import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { MY_APPS, MY_PROFILE } from "../../../src/copy";
import { ApiError, profileQuery } from "../../client";
import { useArrival } from "../../shell/place";
import { useTop } from "../../shell/stage";
import { scopedSearch, ViewerScope } from "../../workspace";
import { MeField } from "../player/me-field";
import { type Sewn, type Stop, Unread } from "../player/me-unread";
import { MyProfile } from "../player/profile-sheet";
import { Cloth } from "./cloth";
import { ProfileStop } from "./stop";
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

function Head({ guild, title }: { guild: string; title: string }) {
  return (
    <h1 tabIndex={-1}>
      <Link
        to="/apps"
        search={(now) => scopedSearch(now, guild, { from: "app" })}
        aria-label={`Back to ${MY_APPS}`}
      >
        <ArrowLeft aria-hidden />
      </Link>
      {title}
    </h1>
  );
}

/** Its frame until the list of apps says who asks. */
export function HomeProfileWait({ guild }: { guild: string }) {
  return (
    <div className="home-me" aria-busy="true">
      <MeField head={<Head guild={guild} title={MY_PROFILE} />}>
        <Unread read={WAITING} sewn={SEWN} />
      </MeField>
    </div>
  );
}

/** My profile in Home's frame, for the server Home has chosen. */
export function HomeProfile({
  guild,
  guest,
  saved,
  onUnread,
}: {
  guild: string;
  /** Nobody of this server yet: the page is where they register. */
  guest: boolean;
  saved(): void;
  /** It could not be read: it needs no room beside it, and says itself that there is no signal. */
  onUnread(unread: boolean): void;
}) {
  const title = guest ? "Register" : MY_PROFILE;
  const root = useArrival("me", title);
  const [paint, setPaint] = useState<Paint>();
  const [stopped, setStopped] = useState(false);
  const stop = useCallback(
    (shown: boolean) => {
      setStopped(shown);
      onUnread(shown);
    },
    [onUnread],
  );
  useTop(paint ?? null);
  return (
    <div
      ref={root}
      className={stopped ? "home-stop" : "home-me"}
      data-painted={paint && ""}
    >
      <MeField paint={paint} head={<Head guild={guild} title={title} />}>
        {/* Another server's is another task: nothing typed or read crosses over. */}
        <ServerProfile
          key={guild}
          guild={guild}
          saved={saved}
          onPaint={setPaint}
          onStop={stop}
        />
      </MeField>
    </div>
  );
}

function ServerProfile({
  guild,
  saved,
  onPaint,
  onStop,
}: {
  guild: string;
  saved(): void;
  onPaint(paint?: Paint): void;
  onStop(shown: boolean): void;
}) {
  const sewn = useMemo<Sewn>(
    () => ({
      ...SEWN,
      failed: (stop: Stop) => <ProfileStop {...stop} onShow={onStop} />,
    }),
    [onStop],
  );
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
    return <Unread read={own} sewn={sewn} onPaint={onPaint} />;
  return (
    <ViewerScope guild={guild} viewer={viewer}>
      <MyProfile saved={saved} sewn={sewn} onPaint={onPaint} />
    </ViewerScope>
  );
}
