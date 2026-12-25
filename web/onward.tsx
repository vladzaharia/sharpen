import { Link, useRouter } from "@tanstack/react-router";
import { buttonClass } from "../packages/ui/src/buttons";
import type { Search } from "./router";
import { scopedSearch } from "./scoped-search";

/** Where each app's dead ends lead: its own first page, named as its menu does. */
const HOMES = [
  ["/apps/player", "Next"],
  ["/apps/gameday", "Next"],
  ["/apps/sharpening", "Next"],
  ["/dashboard", "This week"],
] as const;

/** The one button on a page that is not there, or not this person's to open. */
export function Onward({
  staff,
  className,
}: {
  staff?: boolean;
  /** In place of the button's own look. */
  className?: string;
}) {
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
      className={className ?? buttonClass({ variant: "primary" })}
      to={to}
      search={scopedSearch(search as Search, (search as Search).guild ?? "")}
    >
      {label}
    </Link>
  );
}
