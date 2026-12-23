import {
  Link,
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  Ban,
  BookOpen,
  Car,
  Coins,
  Flag,
  KeyRound,
} from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { BLOCKED_PEOPLE, RULEBOOK } from "../../../src/copy";
import { REPORT_ABUSE } from "../../../src/core/app-head";
import { moduleOn } from "../../../src/core/module-registry";
import { appHref, embedded } from "../../client";
import { accountHref, appWindow } from "../../hosts";
import { needsSignal } from "../../shell/account/phone";
import { Task } from "../../shell/side";
import { Button, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { PlanPreferences } from "../device/app-preferences";
import { usePhone } from "../device/context";
import device from "../device/device.css?url";
import { Credits, useCreditsKnown, useCreditTeams } from "../hone/credits";
import look from "../player/settings.css?url";
import { RulebookLink } from "../rulebook-link";
import { AccountSettings } from "../shell";
import { useToday } from "./data";
import { Home } from "./home";
import { useTeam } from "./team";

const MySignInMethods = lazy(() =>
  import("../home/sign-in").then((module) => ({
    default: module.MySignInMethods,
  })),
);

const TITLES = {
  trips: "Trips and alarms",
  "extra-usage": "Credits",
  account: "Sign-in and account",
} as const;
type Inner = keyof typeof TITLES;

/** Settings stand over Rally's first page, as every task does. */
export function Settings() {
  const scope = useWorkspace();
  const { guild } = scope;
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ strict: false });
  const phone = usePhone();
  const list = useToday(guild);
  const today = list.error ? undefined : list.data;
  const { team } = useTeam(today?.teams, guild, today?.timeZone);
  const trips = !!(phone?.native && today?.canPlanTrips);
  const credits = !!team && team.coaching !== false;
  const paying = credits && team ? [team] : [];
  const [open] = useCreditTeams({ surface: "gameday", guild }, paying);
  // The way to the credits stands among the rows: they are all drawn at once.
  const known = useCreditsKnown(
    { surface: "gameday", guild },
    list.isLoading ? undefined : paying,
  );
  // Linking a sign-in in an installed app takes the view out of the address.
  const linking = useRouterState({ select: (s) => s.location.state.linking });
  const inner: Inner | undefined =
    search.preference || search.tab === "trips"
      ? "trips"
      : search.tab === "extra-usage" || search.tab === "account"
        ? search.tab
        : linking
          ? "account"
          : undefined;
  const own = scopedSearch(search, guild, { team: team?.id });
  const to = (tab: Inner) => (
    <Link
      to="/apps/gameday/team/$view"
      params={{ view: "settings" }}
      search={{ ...own, tab }}
      state={true}
      replace
    />
  );
  let body: ReactNode;
  if (inner === "trips" && trips && phone)
    body = (
      <div className="app-preferences">
        <link rel="stylesheet" href={device} precedence="trip" />
        <PlanPreferences phone={phone} player={false} />
      </div>
    );
  else if (inner === "account")
    body = (
      <div className="app-preferences">
        <link rel="stylesheet" href={device} precedence="trip" />
        <AccountSettings app="gameday" />
        {!embedded && (
          <Suspense fallback={<Pending />}>
            <MySignInMethods />
          </Suspense>
        )}
      </div>
    );
  else if (inner === "extra-usage" && credits && team)
    body = (
      <Credits
        key={team.id}
        surface="gameday"
        guild={guild}
        team={team.id}
        teams={[team]}
        beside
      />
    );
  const shown = body ? inner : undefined;
  return (
    <>
      <Home />
      <Task
        title={shown ? TITLES[shown] : "Settings"}
        paint="steel"
        className="stride-settings__sheet"
        // Back, Escape and Close lead where the person came from.
        onClose={() =>
          router.history.canGoBack()
            ? router.history.back()
            : void navigate({ to: "/apps/gameday", search: own, replace: true })
        }
      >
        <link rel="stylesheet" href={look} precedence="player" />
        <div className="stride-settings" data-volume="calm">
          {shown && (
            <Button
              className="stride-settings__back"
              onClick={() =>
                void navigate({
                  to: ".",
                  search: {
                    ...search,
                    tab: undefined,
                    preference: undefined,
                    trip: undefined,
                  },
                  replace: true,
                })
              }
            >
              <ArrowLeft aria-hidden />
              Settings
            </Button>
          )}
          {body ??
            (!known ? (
              <Pending />
            ) : (
              <RowList label="Settings" cells={{ lead: true, last: true }}>
                {trips && (
                  <ListRow
                    name={TITLES.trips}
                    lead={<Car size={21} aria-hidden />}
                    open={to("trips")}
                  />
                )}
                {team && (
                  <ListRow
                    name={RULEBOOK}
                    lead={<BookOpen size={21} aria-hidden />}
                    open={<RulebookLink team={team.id} />}
                  />
                )}
                {open && (
                  <ListRow
                    name={TITLES["extra-usage"]}
                    lead={<Coins size={21} aria-hidden />}
                    meta={open.left !== undefined && `${open.left} left`}
                    open={to("extra-usage")}
                  />
                )}
                {moduleOn(scope, "team") && (
                  <ListRow
                    name={BLOCKED_PEOPLE}
                    lead={<Ban size={21} aria-hidden />}
                    open={
                      <Link
                        to="/apps/gameday/team/$view"
                        params={{ view: "blocked" }}
                        search={own}
                      />
                    }
                  />
                )}
                <ListRow
                  name="Report"
                  lead={<Flag size={21} aria-hidden />}
                  open={<a href={appHref(REPORT_ABUSE)} />}
                />
                {!embedded && (
                  <ListRow
                    name={TITLES.account}
                    lead={<KeyRound size={21} aria-hidden />}
                    open={
                      // An installed app links a sign-in only from this address.
                      appWindow() ? (
                        to("account")
                      ) : (
                        // biome-ignore lint/a11y/useAnchorContent: the row gives the link its name.
                        <a
                          href={accountHref(guild)}
                          onClick={needsSignal("Account needs a signal")}
                        />
                      )
                    }
                  />
                )}
              </RowList>
            ))}
        </div>
      </Task>
    </>
  );
}
