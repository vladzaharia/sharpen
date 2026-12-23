import { Link, useRouter } from "@tanstack/react-router";
import { buttonClass } from "../packages/ui/src/buttons";
import { APP_NAMES } from "../src/core/app-names";
import type { Search } from "./router";
import { scopedSearch } from "./scoped-search";

/** Where each app's dead ends lead: its own first page. */
const HOMES = [
  ["/apps/player", "Next"],
  ["/apps/gameday", APP_NAMES.gameday],
  ["/apps/sharpening", APP_NAMES.sharpening],
  ["/dashboard", "This week"],
] as const;

/** The one button on a page that is not there, or not this person's to open. */
export function Onward({ staff, big }: { staff?: boolean; big?: boolean }) {
  const router = useRouter({ warn: false });
  if (!router) return null;
  const { pathname, search } = router.state.location;
  const path = pathname.replace(/\/$/, "");
  const own = HOMES.find(([home]) => `${path}/`.startsWith(`${home}/`));
  const [to, label] =
    own && own[0] !== path
      ? own
      : staff && !own
        ? HOMES[3]
        : (["/apps", "My apps"] as const);
  return (
    <Link
      className={buttonClass({
        variant: "primary",
        size: big ? "big" : undefined,
      })}
      to={to}
      search={scopedSearch(search as Search, (search as Search).guild ?? "")}
    >
      {label}
    </Link>
  );
}
