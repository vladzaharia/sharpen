import { Failure } from "../../../ui";
import type { Tab } from "./model";
import { Place } from "./parts";

/** The place without what it reads: what did not come. */
export function AwayUnread({
  detail,
  back,
  error,
  retry,
}: {
  detail?: string;
  back: () => void;
  error: Error | string;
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
      field={<Failure error={error} retry={retry} />}
    />
  );
}
