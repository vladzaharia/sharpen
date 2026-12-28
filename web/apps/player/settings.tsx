import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useEffect } from "react";
import { Failure } from "../../../packages/ui/src";
import { REPORT_LABEL, SUB_REQUESTS } from "../../../src/copy";
import { REPORT_ABUSE } from "../../../src/core/app-head";
import { moduleOn } from "../../../src/core/module-registry";
import { appHref, embedded, framed, isRefusal } from "../../client";
import { appWindow } from "../../hosts";
import { homeAccountHref } from "../../own-profile";
import { playerPaths } from "../../routes";
import { BlockedPeople, useBlockedCount } from "../../shell/account/block";
import { needsSignal } from "../../shell/account/phone";
import { SideLink, type SideProps, useSide } from "../../shell/area";
import { useLinking } from "../../shell/linking";
import { Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import { usePhone } from "../device/context";
import {
  Credits,
  useCreditsKnown,
  useCreditsPaint,
  useCreditsShown,
  useCreditTeams,
} from "../hone/credits";
import { PrivacyText } from "../hone/privacy-text";
import { PrivacyRow, usePrivacyKnown } from "../hone/privacy-ways";
import { runKey, storedRun } from "../run";
import { meQuery, type PlayerMe, type Read } from "./api";
import { HomePage } from "./next";
import { Duties, levelName, Reminders, SubRequests } from "./preferences";
import { AccountBody, TripsBody } from "./settings-bodies";
import { isPanel, PANELS, type PanelName } from "./settings-names";
import {
  PanelBody,
  SettingsGroup,
  SettingsList,
  SettingsPanel,
  SettingsRow,
  useBackToSettings,
} from "./settings-panel";
import { clubSearch } from "./shared";
import { fromSettings, useSidePage } from "./sides";

/** What Settings lists. Each row says what its panel is set to. */
function Rows({ me }: { me: Read<PlayerMe> }) {
  const { guild } = useWorkspace();
  const phone = usePhone();
  const [credits] = useCreditTeams(
    { surface: "player", personId: me.personId ?? undefined, guild },
    me.personId ? me.teams : [],
  );
  const blocked = useBlockedCount(guild);
  const duties = me.dutyOptIns.reduce((sum, row) => sum + row.duties.length, 0);
  const mine = !!me.personId;
  return (
    <SettingsList>
      {mine && (me.prefs || me.teams.length > 0) && (
        <SettingsGroup label="Team">
          {me.prefs && (
            <>
              <SettingsRow
                panel="sub-requests"
                value={SUB_REQUESTS[me.prefs.subRequests]}
              />
              <SettingsRow
                panel="reminders"
                value={levelName(me.prefs.reminders)}
              />
            </>
          )}
          {me.teams.length > 0 && (
            <SettingsRow
              panel="duties"
              value={duties ? `${duties} on` : "Off"}
            />
          )}
        </SettingsGroup>
      )}
      {(phone || credits) && (
        <SettingsGroup label="Trips and credits">
          {phone && <SettingsRow panel="trips" />}
          {credits && (
            <SettingsRow
              panel="credits"
              value={credits.left !== undefined && `${credits.left} left`}
              open={<SideLink side={`credits/${credits.team.id}`} />}
            />
          )}
        </SettingsGroup>
      )}
      <SettingsGroup label="Account">
        <SettingsRow
          panel="blocked"
          value={blocked ? String(blocked) : undefined}
        />
        <PrivacyRow guild={guild} staff={false} beside />
        <SettingsRow
          name={REPORT_LABEL}
          sign="complaints"
          open={<a href={appHref(REPORT_ABUSE)} />}
        />
        {!embedded && !framed && (
          <SettingsRow
            panel="account"
            open={
              // An installed app links a sign-in only from this address.
              appWindow() ? undefined : (
                // biome-ignore lint/a11y/useAnchorContent: the row gives the link its name.
                <a
                  href={homeAccountHref(guild)}
                  onClick={needsSignal("Account needs a signal")}
                />
              )
            }
          />
        )}
      </SettingsGroup>
    </SettingsList>
  );
}

function Nobody({ me }: { me: Read<PlayerMe> }) {
  const { guild } = useWorkspace();
  return (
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
}

/** The team whose credits are shown: the one in the address, or else the one of their duties. */
function creditsTeam(
  me: Read<PlayerMe>,
  rest: string,
  guild: string,
): string | undefined {
  const known = (id: unknown) => me.teams.find((club) => club.id === id)?.id;
  return (
    known(rest) ??
    storedRun(
      runKey("player", `duties-${me.personId}`, guild),
      known,
      me.timeZone,
      me.serverClock,
    ) ??
    me.teams[0]?.id
  );
}

/** Their own credits, at the team in the address or the one they looked at last. */
function TeamCredits({ me, rest }: { me: Read<PlayerMe>; rest: string }) {
  const { guild } = useWorkspace();
  const side = useSide();
  const team = creditsTeam(me, rest, guild);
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
  const linking = useLinking(playerPaths.settings);
  if (linking === undefined) return null;
  return linking ? <HomePage /> : <Elsewhere />;
}

function Elsewhere() {
  return useSidePage(fromSettings);
}

/** The things of a player's own that need the read of them. */
function Mine({
  name,
  me,
  rest,
}: {
  name: string;
  me: Read<PlayerMe>;
  rest: string;
}) {
  const { guild } = useWorkspace();
  const key = `${guild}:${me.personId}`;
  if (name === "settings") return <Rows me={me} />;
  if (!me.personId) return <Nobody me={me} />;
  if (name === "sub-requests") return <SubRequests key={key} data={me} />;
  if (name === "reminders") return <Reminders key={key} data={me} />;
  if (!me.teams.length) return <Nobody me={me} />;
  return name === "duties" ? (
    <Duties key={key} data={me} asked={rest} />
  ) : (
    <TeamCredits me={me} rest={rest} />
  );
}

/** Settings, and each thing it lists in a panel of its own, beside the page the person is on.
 * One component for all, so a step from one to another stays in the open side. */
export function SettingsSide({ name: asked, rest, onClose }: SideProps) {
  const scope = useWorkspace();
  const { guild } = scope;
  const phone = usePhone();
  const read = useQuery({
    ...meQuery(guild),
    enabled: moduleOn(scope, "team"),
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  const me = read.data;
  // What this person or this phone has nothing of leads to the list.
  const none =
    (asked === "trips" && !phone) ||
    (/^(sub-requests|reminders)$/.test(asked) && !!me?.personId && !me.prefs);
  const name = isPanel(asked) && !none ? asked : "settings";
  const privacyKnown = usePrivacyKnown(guild, false, name === "settings");
  // The Credits row stands among the others: all are drawn once its balances answered.
  const known = useCreditsKnown(
    { surface: "player", personId: me?.personId ?? undefined, guild },
    me && (me.personId ? me.teams : []),
  );
  const onBack = useBackToSettings(name);
  const credits = name === "credits";
  const waits =
    (read.isPending && !read.isPaused) ||
    (!!me && !known && (credits || name === "settings")) ||
    !privacyKnown;
  // Credits have a frame of their own once they are read.
  const Body = credits && me && !waits ? Fragment : PanelBody;
  const paying = credits && me ? creditsTeam(me, rest, guild) : undefined;
  const own = useCreditsPaint(me?.teams.find((club) => club.id === paying));
  // The ground of Credits before the team is read, so that nothing changes colour once it is.
  const paint = credits ? (own ?? "steel") : undefined;
  return (
    <SettingsPanel name={name} onBack={onBack} onClose={onClose} paint={paint}>
      <Body>
        {name === "trips" && phone ? (
          <TripsBody phone={phone} player />
        ) : name === "account" ? (
          <AccountBody />
        ) : name === "hone-privacy" ? (
          <PrivacyText guild={guild} staff={false} csrf={me?.csrf} />
        ) : name === "blocked" ? (
          <BlockedPeople key={guild} guild={guild} />
        ) : waits ? (
          // Credits are tall: their sheet stands at full height before they arrive.
          <div className={credits ? "stride-settings__hold" : undefined}>
            <Pending />
          </div>
        ) : me ? (
          <Mine name={name} me={me} rest={rest} />
        ) : (
          <Failure
            error={isRefusal(read.error) ? read.error : undefined}
            what={
              isRefusal(read.error)
                ? undefined
                : PANELS[name].title.replace(/^(?!Discord)./, (first) =>
                    first.toLowerCase(),
                  )
            }
            retry={() => void read.refetch()}
          />
        )}
      </Body>
    </SettingsPanel>
  );
}
