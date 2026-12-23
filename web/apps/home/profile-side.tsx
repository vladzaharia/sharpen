import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useContext } from "react";
import { Failure, toast } from "../../../packages/ui/src";
import { MY_PROFILE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { ApiError, profileQuery } from "../../client";
import { type FormLayer, ProfileFormStyles } from "../../profile-form";
import type { SideProps } from "../../shell/area";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import staffCss from "../../staff-profile.css?url";
import { EditProfile } from "../../staff-profile-edit";
import { ViewerScope } from "../../workspace";
import { ProfileSheet } from "../player/profile-sheet";
import { HomeSideContext, useHomeSide } from "./sides";

/** The profile beside Home, for the server Home has chosen. */
export function ProfileSide({ onClose }: SideProps) {
  const { guild } = useHomeSide();
  // Another server's is another task: nothing typed or read crosses over.
  return <ServerProfile key={guild} onClose={onClose} />;
}

function ServerProfile({ onClose }: { onClose: () => void }) {
  const host = useContext(HomeSideContext);
  const { guild } = host;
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
      <Task
        title={host.title}
        paint="steel"
        fact={host.fact}
        leaving={host.leaving}
        onClose={onClose}
      >
        {own.isError || own.isPaused ? (
          <Failure
            error={own.error ?? new Error("Profile unavailable offline.")}
            retry={() => void own.refetch()}
          />
        ) : (
          <span className="sr-only" role="status">
            Loading
          </span>
        )}
      </Task>
    );
  return (
    <ViewerScope guild={guild} viewer={viewer}>
      {moduleOn(viewer, "team") ? (
        <ProfileSheet onClose={onClose} host={host} />
      ) : (
        <>
          <ProfileFormStyles />
          <Styles href={staffCss} />
          <EditProfile
            data={viewer}
            self
            sheet={false}
            layer={EditLayer}
            teamOn={false}
            sharpening={moduleOn(viewer, "sharpening")}
            onClose={onClose}
            onSaved={(message) => {
              toast(message);
              host.saved();
              onClose();
            }}
          />
        </>
      )}
    </ViewerScope>
  );
}

/** Without the team module, the existing editor stands in the side itself. */
const EditLayer: FormLayer = ({
  title: _,
  children,
  ...task
}: {
  title: string;
  onClose: () => void;
  busy: boolean;
  footer: ReactNode;
  children: ReactNode;
}) => {
  const { fact, leaving } = useHomeSide();
  return (
    <Task
      {...task}
      title={MY_PROFILE}
      paint="steel"
      fact={fact}
      leaving={leaving}
    >
      {children}
    </Task>
  );
};
