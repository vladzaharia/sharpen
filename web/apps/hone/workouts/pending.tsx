import { Failure } from "../../../ui";
import type { Tab } from "./model";
import { Place } from "./parts";

/** The place before anything of it was read: ghosts, or what did not come. */
export function AwayWait({
  detail,
  back,
  error,
  retry,
}: {
  detail?: string;
  back: () => void;
  error?: Error;
  retry: () => void;
}) {
  const tab: Tab | undefined =
    !detail || /^(goalie|skater|workouts)$/.test(detail)
      ? "sessions"
      : detail === "exercises"
        ? "library"
        : detail === "skills" || detail === "log"
          ? detail
          : undefined;
  return (
    <Place
      title="Workouts"
      {...{ tab, back }}
      waiting
      busy={false}
      browse={() => {}}
      field={
        error ? (
          <Failure error={error} retry={retry} />
        ) : (
          <div className="hone-workouts__ghost" role="status" aria-busy="true">
            <span className="sr-only">Loading…</span>
            <i />
            <i />
            <i />
          </div>
        )
      }
    >
      {!error && (
        <div className="hone-workouts__ghosts" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
    </Place>
  );
}
