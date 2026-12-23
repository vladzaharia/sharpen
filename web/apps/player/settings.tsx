import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { ArrowLeft, Ban, Car, Coins, Flag, KeyRound } from "lucide-react";
import { lazy, type ReactNode, Suspense, useCallback, useState } from "react";
import { Failure, ListRow, RowList } from "../../../packages/ui/src";
import { BLOCKED_PEOPLE } from "../../../src/copy";
import { REPORT_ABUSE } from "../../../src/core/app-head";
import { moduleOn } from "../../../src/core/module-registry";
import { ApiError, appHref, embedded } from "../../client";
import { accountHref, appWindow } from "../../hosts";
import { playerPaths } from "../../routes";
import { needsSignal } from "../../shell/account/phone";
import { Task } from "../../shell/side";
import { Button, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import { PlanPreferences } from "../device/app-preferences";
import { usePhone } from "../device/context";
import device from "../device/device.css?url";
import { ExtraUsage } from "../extra-usage";
import { AccountSettings } from "../shell";
import { meQuery, type PlayerMe, type Read } from "./api";
import { HomePage } from "./next";
import { Preferences } from "./preferences";
import styles from "./settings.css?url";
import { clubSearch } from "./shared";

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

/** The rows that lead further. */
function More({ me }: { me?: Read<PlayerMe> }) {
  const { guild } = useWorkspace();
  const phone = usePhone();
  const to = (tab: Inner) => (
    <Link
      to={playerPaths.settings}
      search={clubSearch(guild, { tab })}
      replace
    />
  );
  return (
    <RowList label="More" cells={{ lead: true, last: true }}>
      {phone && me && (
        <ListRow
          name={TITLES.trips}
          lead={<Car size={21} aria-hidden />}
          open={
            <Link
              to={playerPaths.schedule}
              search={clubSearch(guild, { preference: "trips.times" })}
            />
          }
        />
      )}
      {me?.personId && me.teams.length > 0 && (
        <ListRow
          name={TITLES["extra-usage"]}
          lead={<Coins size={21} aria-hidden />}
          open={to("extra-usage")}
        />
      )}
      {me && (
        <ListRow
          name={BLOCKED_PEOPLE}
          lead={<Ban size={21} aria-hidden />}
          open={
            <Link to={playerPaths.blocked} search={clubSearch(guild, {})} />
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
  );
}

function Credits({ me }: { me: Read<PlayerMe> }) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const team = me.teams.find((club) => club.id === search.team) ?? me.teams[0];
  if (!me.personId || !team) return null;
  return (
    <ExtraUsage
      surface="player"
      personId={me.personId}
      guild={me.guildId}
      team={team.id}
      teams={me.teams}
      select={(id) =>
        void navigate({
          to: ".",
          search: { ...search, tab: "extra-usage", team: id },
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}

/** Settings stand over Next, as every task does. */
export function SettingsPage() {
  const scope = useWorkspace();
  const { guild } = scope;
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ strict: false });
  const phone = usePhone();
  const teamOn = moduleOn(scope, "team");
  const [unsaved, setUnsaved] = useState(false);
  const onUnsaved = useCallback((is: boolean) => setUnsaved(is), []);
  const read = useQuery({
    ...meQuery(guild),
    enabled: teamOn,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  const me = read.data;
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
  let body: ReactNode;
  if (inner === "trips" && phone)
    body = (
      <div className="app-preferences">
        <link rel="stylesheet" href={device} precedence="trip" />
        <PlanPreferences phone={phone} player />
      </div>
    );
  else if (inner === "account")
    body = (
      <div className="app-preferences">
        <link rel="stylesheet" href={device} precedence="trip" />
        <AccountSettings app="player" />
        {!embedded && (
          <Suspense fallback={<Pending />}>
            <MySignInMethods />
          </Suspense>
        )}
      </div>
    );
  else if (inner === "extra-usage" && me) body = <Credits me={me} />;
  const shown = body ? inner : undefined;
  if (!body)
    body = !teamOn ? (
      <More />
    ) : read.isPending ? (
      <Pending />
    ) : !me ? (
      <Failure
        error={
          read.error instanceof ApiError &&
          ![401, 403].includes(read.error.status)
            ? new ApiError("Settings not loaded.", read.error.status)
            : read.error
        }
        retry={() => void read.refetch()}
      />
    ) : me.personId ? (
      <Preferences
        key={`${guild}:${me.personId}`}
        data={me}
        more={<More me={me} />}
        onUnsaved={onUnsaved}
      />
    ) : (
      <>
        <h2>No profile yet</h2>
        <Link
          to={playerPaths.profile}
          search={clubSearch(guild)}
          className="button button--primary stride-settings__wide"
        >
          Open my profile
        </Link>
        <div className="stride-settings__part">
          <More />
        </div>
      </>
    );
  return (
    <>
      <HomePage />
      <Task
        title={shown ? TITLES[shown] : "Settings"}
        paint="steel"
        className="stride-settings__sheet"
        unsaved={unsaved && !shown}
        // Back, Escape and Close lead where the person came from.
        onClose={() =>
          router.history.canGoBack()
            ? router.history.back()
            : void navigate({
                to: playerPaths.home,
                search: clubSearch(guild),
                replace: true,
              })
        }
      >
        <link rel="stylesheet" href={styles} precedence="player" />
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
          {body}
        </div>
      </Task>
    </>
  );
}
