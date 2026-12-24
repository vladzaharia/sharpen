import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Failure, toast } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { MY_APPS, MY_PROFILE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { ApiError, profileQuery } from "../../client";
import { type OwnLayer, ProfileFormStyles } from "../../profile-form";
import { useArrival } from "../../shell/place";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import staffCss from "../../staff-profile.css?url";
import { EditProfile } from "../../staff-profile-edit";
import { scopedSearch, ViewerScope } from "../../workspace";
import { MeField } from "../player/me-field";
import { Leaving } from "../player/me-groups";
import { MyProfile } from "../player/profile-sheet";

/** My profile in Home's frame, for the server Home has chosen. */
export function HomeProfile({
  guild,
  saved,
  onAlone,
}: {
  guild: string;
  saved(): void;
  /** This server has nothing to stand beside the page. */
  onAlone(guild: string): void;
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
          onAlone={onAlone}
        />
      </MeField>
    </div>
  );
}

function ServerProfile({
  guild,
  saved,
  onPaint,
  onAlone,
}: {
  guild: string;
  saved(): void;
  onPaint(paint?: Paint): void;
  onAlone(guild: string): void;
}) {
  const navigate = useNavigate();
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
  const alone = !!viewer && !moduleOn(viewer, "team");
  useEffect(() => {
    if (alone) onAlone(guild);
  }, [alone, guild, onAlone]);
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
  const home = () =>
    void navigate({
      to: "/apps",
      search: (now) => scopedSearch(now, guild, { from: "app" }),
    });
  return (
    <ViewerScope guild={guild} viewer={viewer}>
      {!alone ? (
        <MyProfile saved={saved} onPaint={onPaint} />
      ) : (
        <>
          <ProfileFormStyles />
          <Styles href={staffCss} />
          <EditProfile
            data={viewer}
            self
            sheet={false}
            layer={InPage}
            teamOn={false}
            sharpening={moduleOn(viewer, "sharpening")}
            onClose={home}
            onSaved={(message) => {
              toast(message);
              saved();
            }}
          />
        </>
      )}
    </ViewerScope>
  );
}

/** Without the team module, the existing editor stands in the page itself, and asks before what
 * was entered is left behind, as the groups do. */
const InPage: OwnLayer = ({
  children,
  footer,
  unsaved,
  busy,
}: {
  children: ReactNode;
  footer: ReactNode;
  unsaved?: boolean;
  busy: boolean;
}) => (
  <div className="home-me__form">
    {children}
    {footer}
    <Leaving unsaved={!!unsaved && !busy} />
  </div>
);
