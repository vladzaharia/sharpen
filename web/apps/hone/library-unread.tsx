import { Layers, ListChecks, Route, Target, Users } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Band } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import {
  COACHING,
  DRILLS,
  GAME_FILM,
  GAME_FOCUS,
  GAME_PREP,
  GOALIE_TRAINING,
  GROUP_PLAN,
  HONE_PLUS,
  LOG,
  MY_FOCUS,
  MY_PLAN,
  OPEN_ICE,
  PLAYER_COACHING,
  REVIEWED_CLIPS,
  REVIEWS,
  SCOUTING,
  SCRIMMAGES,
  SHARED_PLANS,
  SKILL_PLAN,
  TRAINING_TITLES,
} from "../../../src/copy";
import { PageBack } from "../../shell/back";
import { Failed, useFailedPaint } from "../../shell/failed";
import { useTop } from "../../shell/stage";
import type { Visit } from "./data";
import { FilmStyles } from "./film/styles";
import css from "./library.css?url";
import { PlusMark } from "./mark";
import { trainingSign } from "./on-ice";

type Head = {
  sign: ReactElement;
  name: string;
  what: string;
  /** The head's color where it is read. */
  paint: "accent" | "teal" | "black";
};

/** What each page is called and what it was reading. */
function headOf(
  { page, detail }: Visit,
  staff: boolean,
  product: string,
): Head {
  const at = (
    sign: ReactElement,
    name: string,
    what: string,
    paint: Head["paint"] = "accent",
  ): Head => ({ sign, name, what, paint });
  const plus = (name: string, what: string, paint: Head["paint"] = "teal") =>
    at(<PlusMark />, name, what, paint);
  if (typeof page === "number") return at(<Route />, DRILLS, "the drill");
  const words =
    detail === "skills"
      ? "skills"
      : detail === "library"
        ? "drills"
        : detail === "log"
          ? "your training log"
          : "sessions";
  switch (page) {
    case "onice":
      return at(<Layers />, TRAINING_TITLES.onice, words);
    case "goalies":
      return detail === "findings"
        ? plus(REVIEWS, "reviews")
        : product === HONE_PLUS
          ? at(<Layers />, TRAINING_TITLES.onice, words)
          : at(trainingSign(GOALIE_TRAINING), GOALIE_TRAINING, words);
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
        ? at(<ListChecks />, GROUP_PLAN, "the group plan")
        : at(<ListChecks />, MY_PLAN, "your plan");
    case "shared":
      return at(<Users />, SHARED_PLANS, "shared plans");
    case "away":
      return plus(
        TRAINING_TITLES.away,
        detail === "log"
          ? "your training log"
          : detail === "skills" || detail?.startsWith("skill-")
            ? "skills"
            : detail === "exercises"
              ? "exercises"
              : detail?.startsWith("routine")
                ? "routines"
                : "workouts",
      );
    case "development":
    case "path":
      return plus(SKILL_PLAN, "your skill plan", "black");
    case "coaching":
      return plus(COACHING, "coaching");
    case "focus":
      return plus(staff ? GAME_FOCUS : MY_FOCUS, "your focus");
    case "ice":
      return plus(OPEN_ICE, "open ice");
    case "scrimmages":
      return plus(SCRIMMAGES, "scrimmages");
    case "watch":
      return plus(REVIEWED_CLIPS, "clips");
    case "replays":
      return plus(GAME_FILM, "replays", "black");
    case "prep":
      return plus(
        staff ? SCOUTING : GAME_PREP,
        staff ? "scouting" : "game prep",
      );
    case "date":
    case "findings":
    case "review":
    case "team":
      return plus(REVIEWS, "reviews");
    case "players":
      return plus(PLAYER_COACHING, "player coaching");
    case "scouting":
    case "matchups":
      return plus(SCOUTING, "scouting");
    default:
      return product === HONE_PLUS
        ? plus(product, product)
        : at(<Target />, product, product);
  }
}

/** The lists of a page of training, so that another one can be chosen while one did not come. */
function listsOf(page: Visit["page"], staff: boolean, plus: boolean) {
  if (page === "away")
    return [
      { value: "workouts", label: "Workouts" },
      { value: "skills", label: "Skills" },
      { value: "exercises", label: "Exercises" },
      { value: "log", label: LOG },
    ];
  if (
    page === "onice" ||
    page === "goalies" ||
    (plus && (page === "library" || page === "log"))
  )
    return [
      { value: "sessions", label: "Sessions" },
      { value: "skills", label: "Skills" },
      { value: "library", label: "Drills" },
      ...(staff ? [] : [{ value: "log", label: LOG }]),
    ];
}

/** A page of training that could not be read keeps its own head and the way back. */
export function TrainingUnread({
  visit,
  staff,
  product,
  error,
  retry,
  back,
  choose,
}: {
  visit: Visit;
  staff: boolean;
  /** What the menu calls the whole of it. */
  product: string;
  error: unknown;
  retry: () => void;
  /** The first page has no way back. */
  back?: () => void;
  /** Opens another list of the same page. */
  choose?: (detail?: string) => void;
}) {
  const failed = useFailedPaint();
  const { what, paint, ...head } = headOf(visit, staff, product);
  // Without a signal every head is black.
  const top = failed === "black" ? failed : paint;
  useTop(top);
  const lists =
    choose && !(visit.page === "goalies" && visit.detail === "findings")
      ? listsOf(visit.page, staff, product === HONE_PLUS)
      : undefined;
  const first = lists?.[0]?.value;
  // The drills and the log have addresses of their own.
  const at = [visit.detail, visit.page].find((it) =>
    lists?.some(({ value }) => value === it),
  );
  const chosen = at ?? first;
  const tabs: ReactNode = lists && (
    <Slab
      label={head.name}
      options={lists}
      value={chosen as string}
      onChange={(next: string) => choose?.(next === first ? undefined : next)}
      views
    />
  );
  return (
    <div className="hone-root">
      <article
        className="hone-library hone-library--unread"
        data-plus={paint === "accent" ? undefined : ""}
      >
        <FilmStyles href={css} />
        {back && visit.page !== "hub" && <PageBack onBack={back} />}
        <Band paint={top} className="hone-library__top" heading="h1" {...head}>
          {tabs}
        </Band>
        <Failed under scene="unread" {...{ what, error, retry }} />
      </article>
    </div>
  );
}
