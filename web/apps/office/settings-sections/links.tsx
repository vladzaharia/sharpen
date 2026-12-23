import { Link, useSearch } from "@tanstack/react-router";
import { CalendarPlus, ChevronRight, MapPin } from "lucide-react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { hourName, WEEKDAY_NAMES } from "../../../../src/copy";
import { ownOf, type PageData } from "../../../settings/data";
import { Styles } from "../../../shell/styles";
import { scopedSearch, useWorkspace } from "../../../workspace";
import css from "./extra.css?inline";
import { rinkCount } from "./reads";

/** What the other ice page holds now, in a few words. */
function held(data: PageData, to: "posts" | "rinks") {
  const own = ownOf(data)["ice-times"] ?? {};
  if (to === "posts") {
    const day = WEEKDAY_NAMES[Number(own.postDay)];
    return day && own.area
      ? `${day}, ${hourName(Number(own.postHour))}`
      : undefined;
  }
  const area = String(own.area ?? "");
  if (!area) return;
  const count = rinkCount(
    (own.followChoices ?? []) as { value: string; parent?: string }[],
    (own.follow ?? []) as string[],
  );
  return `${area[0]?.toUpperCase()}${area.slice(1)}, ${count} ${count === 1 ? "rink" : "rinks"}`;
}

/** The way to the ice page that belongs with this one. */
export function IceLink({
  data,
  to,
  week,
}: {
  data: PageData;
  to: "posts" | "rinks";
  /** The tour's way from the rinks to the post. */
  week?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const Sign = to === "posts" ? CalendarPlus : MapPin;
  const value = held(data, to);
  return (
    <div className="office-extra__links">
      <Styles href={css} />
      <Link
        to="/settings/$section"
        params={{ section: "ice-times" }}
        search={scopedSearch(search, guild, { part: to })}
        data-tour={week ? "office-week-link" : undefined}
      >
        <Sign aria-hidden />
        <strong>{to === "posts" ? "Weekly posts" : "Area and rinks"}</strong>
        {value && <span>{value}</span>}
        <ChevronRight aria-hidden />
      </Link>
    </div>
  );
}

/** Nothing goes out without an area: the state, and the way to set one. */
export function NoArea() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <div className="office-extra__noarea">
      <Styles href={css} />
      <MapPin aria-hidden />
      <strong>Nothing is posted without an area</strong>
      <Link
        to="/settings/$section"
        params={{ section: "ice-times" }}
        search={scopedSearch(search, guild, { part: "rinks" })}
        className={buttonClass({ variant: "primary" })}
        data-tour="office-choose-area"
      >
        Choose area
      </Link>
    </div>
  );
}
