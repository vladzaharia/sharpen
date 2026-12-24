import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  ArrowLeft,
  Ban,
  Car,
  Coins,
  Flag,
  KeyRound,
  UserRound,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect } from "react";
import { Failure, ListRow, RowList } from "../../../packages/ui/src";
import { BLOCKED_PEOPLE, MY_PROFILE } from "../../../src/copy";
import { REPORT_ABUSE } from "../../../src/core/app-head";
import { moduleOn } from "../../../src/core/module-registry";
import { ApiError, appHref, embedded, framed } from "../../client";
import { accountHref, appWindow } from "../../hosts";
import { playerPaths } from "../../routes";
import { needsSignal } from "../../shell/account/phone";
import { SideLink, type SideProps, useSide } from "../../shell/area";
import { Task } from "../../shell/side";
import { Button, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import { PlanPreferences } from "../device/app-preferences";
import { usePhone } from "../device/context";
import device from "../device/device.css?url";
import {
  Credits,
  useCreditsKnown,
  useCreditsShown,
  useCreditTeams,
} from "../hone/credits";
import { runKey, storedRun } from "../run";
import { AccountSettings } from "../shell";
import { meQuery, type PlayerMe, type Read } from "./api";
import { HomePage } from "./next";
import { Preferences } from "./preferences";
import styles from "./settings.css?url";
import { clubSearch } from "./shared";
import { useReturnFocus } from "./side-return";
import { fromSettings, useSidePage } from "./sides";

const MySignInMethods = lazy(() =>
  import("../home/sign-in").then((module) => ({
    default: module.MySignInMethods,
  })),
);

const TITLES = {
  credits: "Credits",
  trips: "Trips and alarms",
  account: "Sign-in and account",
} as const;
type Inner = keyof typeof TITLES;

/** The rows that lead further. */
function More({ me }: { me?: Read<PlayerMe> }) {
  const { guild } = useWorkspace();
  const phone = usePhone();
  const [credits] = useCreditTeams(
    { surface: "player", personId: me?.personId ?? undefined, guild },
    me?.personId ? me.teams : [],
  );
  return (
    <RowList label="More" cells={{ lead: true, last: true }}>
      {me?.personId && (
        <ListRow
          name={MY_PROFILE}
          lead={<UserRound size={21} aria-hidden />}
          open={<Link to={playerPaths.me} search={clubSearch(guild)} replace />}
        />
      )}
      {phone && me && (
        <ListRow
          name={TITLES.trips}
          lead={<Car size={21} aria-hidden />}
          open={<SideLink side="settings/trips" replace />}
        />
      )}
      {credits && (
        <ListRow
          name="Credits"
          lead={<Coins size={21} aria-hidden />}
          meta={credits.left !== undefined && `${credits.left} left`}
          open={<SideLink side={`credits/${credits.team.id}`} replace />}
        />
      )}
      {me && (
        <ListRow
          name={BLOCKED_PEOPLE}
          lead={<Ban size={21} aria-hidden />}
          open={<SideLink side="blocked" replace />}
        />
      )}
      <ListRow
        name="Report"
        lead={<Flag size={21} aria-hidden />}
        open={<a href={appHref(REPORT_ABUSE)} />}
      />
      {!embedded && !framed && (
        <ListRow
          name={TITLES.account}
          lead={<KeyRound size={21} aria-hidden />}
          open={
            // An installed app links a sign-in only from this address.
            appWindow() ? (
              <SideLink side="account" replace />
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

/** Their own credits, at the team in the address or the one they looked at last. */
function TeamCredits({ me, rest }: { me: Read<PlayerMe>; rest: string }) {
  const { guild } = useWorkspace();
  const side = useSide();
  const known = (id: unknown) => me.teams.find((club) => club.id === id)?.id;
  const team =
    known(rest) ??
    storedRun(
      runKey("player", `duties-${me.personId}`, guild),
      known,
      me.timeZone,
      me.serverClock,
    ) ??
    me.teams[0]?.id;
  const scope = {
    surface: "player" as const,
    personId: me.personId ?? undefined,
    guild,
  };
  const shown = useCreditsShown(
    scope,
    me.teams.find((club) => club.id === team),
  );
  // With nothing to see here, the settings are where they stand.
  useEffect(() => {
    if (shown === false) side.replace("settings");
  }, [shown, side.replace]);
  if (!team || shown === false) return null;
  return (
    <Credits
      {...scope}
      beside
      team={team}
      teams={me.teams}
      select={(id) => side.replace(`credits/${id}`)}
    />
  );
}

/** The old address: the same settings, beside the first page. While a sign-in is being linked
 * the person stands here, and the frame draws the account over the first page. */
export function SettingsPage() {
  const linking = useRouterState({ select: (s) => s.location.state.linking });
  return linking ? <HomePage /> : <Elsewhere />;
}

function Elsewhere() {
  return useSidePage(fromSettings);
}

/** Settings open beside the page the person is on. */
export function SettingsSide({ name, rest, onClose }: SideProps) {
  const scope = useWorkspace();
  const { guild } = scope;
  const side = useSide();
  const phone = usePhone();
  const teamOn = moduleOn(scope, "team");
  const read = useQuery({
    ...meQuery(guild),
    enabled: teamOn,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  const me = read.data;
  // The Credits row stands among the others: all are drawn once its balances answered.
  const known = useCreditsKnown(
    { surface: "player", personId: me?.personId ?? undefined, guild },
    me && (me.personId ? me.teams : []),
  );
  useReturnFocus();
  // Positions and the number moved to the profile; their old addresses still arrive.
  const moved = !name.startsWith("credits") && /^(positions|phone)$/.test(rest);
  useEffect(() => {
    if (moved) side.replace("profile");
  }, [moved, side.replace]);
  const inner: Inner | undefined =
    name === "credits"
      ? "credits"
      : name === "account"
        ? "account"
        : rest.split("/")[0] === "trips"
          ? "trips"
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
  else if (inner === "credits" && me)
    body =
      me.personId && me.teams.length ? (
        <TeamCredits me={me} rest={rest} />
      ) : (
        <>
          <h2>{me.personId ? "No team yet" : "No profile yet"}</h2>
          <Link
            to={playerPaths.me}
            search={clubSearch(guild)}
            className="button button--primary stride-settings__wide"
          >
            Open my profile
          </Link>
        </>
      );
  // Trips without a phone show the settings themselves.
  const shown = inner === "trips" && !phone ? undefined : inner;
  if (!body)
    body = !teamOn ? (
      <More />
    ) : (read.isPending && !read.isPaused) || (me && !known) ? (
      // Credits are tall: their sheet stands at full height before they arrive.
      <div
        className={inner === "credits" ? "stride-settings__hold" : undefined}
      >
        <Pending />
      </div>
    ) : !me ? (
      <Failure
        error={
          read.error instanceof ApiError &&
          ![401, 403].includes(read.error.status)
            ? new ApiError("Settings not loaded.", read.error.status)
            : (read.error ?? new Error("Settings unavailable offline."))
        }
        retry={() => void read.refetch()}
      />
    ) : me.personId ? (
      <Preferences
        key={`${guild}:${me.personId}`}
        data={me}
        more={<More me={me} />}
      />
    ) : (
      <>
        <h2>No profile yet</h2>
        <Link
          to={playerPaths.me}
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
    <Task
      title={shown ? TITLES[shown] : "Settings"}
      paint="steel"
      className="stride-settings__sheet"
      onClose={onClose}
    >
      <link rel="stylesheet" href={styles} precedence="player" />
      <div className="stride-settings" data-volume="calm">
        {shown && teamOn && (
          <Button
            className="stride-settings__back"
            onClick={() => side.replace("settings")}
          >
            <ArrowLeft aria-hidden />
            Settings
          </Button>
        )}
        {shown !== "credits" && body}
      </div>
      {shown === "credits" && body}
    </Task>
  );
}
