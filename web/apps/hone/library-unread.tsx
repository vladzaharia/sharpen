import {
  Dumbbell,
  Film,
  Layers,
  Route,
  Target,
  TrafficCone,
  Users,
} from "lucide-react";
import type { ReactElement } from "react";
import { Band } from "../../../packages/ui/src";
import {
  DRILLS,
  GOALIE_TRAINING,
  SHARED_PLANS,
  TRAINING_TITLES,
} from "../../../src/copy";
import { PageBack } from "../../shell/back";
import { Failed, useFailedPaint } from "../../shell/failed";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import type { Visit } from "./data";
import css from "./library.css?url";

type Head = { sign: ReactElement; name: string; what: string };

/** What each page is called and what it was reading. */
function headOf({ page, detail }: Visit, staff: boolean, product: string) {
  const at = (sign: ReactElement, name: string, what: string): Head => ({
    sign,
    name,
    what,
  });
  if (typeof page === "number") return at(<Route />, DRILLS, "the drill");
  switch (page) {
    case "onice":
    case "goalies":
      return at(
        <Layers />,
        page === "onice" ? TRAINING_TITLES.onice : GOALIE_TRAINING,
        detail === "skills"
          ? "skills"
          : detail === "library"
            ? "drills"
            : detail === "log"
              ? "your training log"
              : "sessions",
      );
    case "sessions":
      return at(
        <Layers />,
        TRAINING_TITLES.onice,
        detail === undefined ? "sessions" : "the session",
      );
    case "library":
    case "basics":
      return at(<Layers />, TRAINING_TITLES.onice, "drills");
    case "log":
      return at(<Layers />, TRAINING_TITLES.onice, "your training log");
    case "plan":
    case "skate":
      return staff
        ? at(<TrafficCone />, "Group plan", "the group plan")
        : at(<TrafficCone />, "My plan", "your plan");
    case "shared":
      return at(<Users />, SHARED_PLANS, "shared plans");
    case "away":
      return at(<Dumbbell />, TRAINING_TITLES.away, "workouts");
    case "replays":
      return at(<Film />, "Replays", "replays");
    default:
      return at(<Target />, product, product);
  }
}

/** A page of training that could not be read keeps its own head and the way back. */
export function TrainingUnread({
  visit,
  staff,
  product,
  error,
  retry,
  back,
}: {
  visit: Visit;
  staff: boolean;
  /** What the menu calls the whole of it. */
  product: string;
  error: unknown;
  retry: () => void;
  /** The first page has no way back. */
  back?: () => void;
}) {
  const paint = useFailedPaint();
  useTop(paint);
  const { what, ...head } = headOf(visit, staff, product);
  return (
    <div className="hone-root">
      <article className="hone-library hone-library--unread">
        <Styles href={css} />
        {back && visit.page !== "hub" && <PageBack onBack={back} />}
        <Band
          paint={paint}
          className="hone-library__top"
          heading="h1"
          {...head}
        />
        <Failed under scene="unread" {...{ what, error, retry }} />
      </article>
    </div>
  );
}
