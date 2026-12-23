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
  UserRound,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useRef } from "react";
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
import { PageSheet } from "../page-actions";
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
  // Credits are a Captain's or an Alternate's: only their teams say what they have.
  const seats = today?.teams.filter(({ coaching }) => coaching !== false) ?? [];
  const listed = useCreditTeams({ surface: "gameday", guild }, seats, true);
  const open = listed.find((item) => item.team.id === team?.id) ?? listed[0];
  const paying = open?.team ?? (team?.coaching !== false ? team : undefined);
  // The way to the credits stands among the rows: they are all drawn at once.
  const known = useCreditsKnown(
    { surface: "gameday", guild },
    list.isLoading ? undefined : seats,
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
  else if (inner === "extra-usage" && paying)
    body = (
      <Credits
        key={paying.id}
        surface="gameday"
        guild={guild}
        team={paying.id}
        teams={[paying]}
        beside
      />
    );
  const shown = body ? inner : undefined;
  // Back to the list: the focus is on the row the person left it by.
  const rows = useRef<HTMLDivElement>(null);
  const left = useRef<Inner>(undefined);
  useEffect(() => {
    if (shown || !known || !left.current) return;
    rows.current
      ?.querySelector<HTMLElement>(`a[href*="tab=${left.current}"]`)
      ?.focus();
    left.current = undefined;
  }, [shown, known]);
  return (
    <>
      <Home />
      <Task
        title={shown ? TITLES[shown] : "Settings"}
        paint="steel"
        className="stride-settings__sheet"
        // In the address, so its sheet has the Share link it covers in the header.
        sheet={PageSheet}
        // Back, Escape and Close lead where the person came from.
        onClose={() =>
          router.history.canGoBack()
            ? router.history.back()
            : void navigate({ to: "/apps/gameday", search: own, replace: true })
        }
      >
        <link rel="stylesheet" href={look} precedence="player" />
        <div ref={rows} className="stride-settings" data-volume="calm">
          {shown && (
            <Button
              className="stride-settings__back"
              onClick={() => {
                left.current = shown;
                void navigate({
                  to: ".",
                  search: {
                    ...search,
                    tab: undefined,
                    preference: undefined,
                    trip: undefined,
                  },
                  replace: true,
                });
              }}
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
                {moduleOn(scope, "team") && (
                  <ListRow
                    name="Reminders and sub requests"
                    lead={<UserRound size={21} aria-hidden />}
                    open={
                      <a
                        href={appHref(
                          `/apps/player/settings?guild=${encodeURIComponent(guild)}`,
                        )}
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
