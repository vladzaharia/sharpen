import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";
import { Failure } from "../../../packages/ui/src";
import { REPORT_LABEL, RULEBOOK, SUB_REQUESTS } from "../../../src/copy";
import { REPORT_ABUSE } from "../../../src/core/app-head";
import { moduleOn } from "../../../src/core/module-registry";
import { appHref, embedded, isRefusal } from "../../client";
import { appWindow } from "../../hosts";
import { homeAccountHref } from "../../own-profile";
import type { Search } from "../../router";
import { BlockedPeople, useBlockedCount } from "../../shell/account/block";
import { needsSignal } from "../../shell/account/phone";
import type { SideProps } from "../../shell/area";
import { useLinking } from "../../shell/linking";
import { Pending, Sheet } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { usePhone } from "../device/context";
import { tripsSide } from "../device/preference";
import { Credits, useCreditsKnown, useCreditTeams } from "../hone/credits";
import { PrivacyRow, usePrivacyKnown } from "../hone/privacy-ways";
import { meQuery } from "../player/api";
import { levelName, Reminders, SubRequests } from "../player/preferences";
import { AccountBody, TripsBody } from "../player/settings-bodies";
import { isPanel } from "../player/settings-names";
import {
  PanelBody,
  SettingsGroup,
  SettingsList,
  SettingsPanel,
  SettingsRow,
  useBackToSettings,
} from "../player/settings-panel";
import { RulebookLink } from "../rulebook-link";
import { useToday } from "./data";
import { Home } from "./home";
import { useTeam } from "./team";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The account was opened from Settings, so it leads back there. */
    fromSettings?: true;
  }
}

/** Settings, and each thing it lists in a panel of its own, beside the page the person is on. */
export function SettingsSide({ name: asked, rest, onClose }: SideProps) {
  const scope = useWorkspace();
  const { guild } = scope;
  const search = useSearch({ strict: false });
  const phone = usePhone();
  const list = useToday(guild);
  const today = list.error ? undefined : list.data;
  const { team } = useTeam(today?.teams, guild, today?.timeZone);
  // A server without a rulebook has nothing to open here.
  const book = today?.rules === false ? undefined : team;
  const trips = !!(phone?.native && today?.canPlanTrips);
  const inTeam = moduleOn(scope, "team");
  // Reminders and sub requests are the person's own, the same as in Stride.
  const read = useQuery({ ...meQuery(guild), enabled: inTeam });
  const mine = read.data?.personId && read.data.prefs ? read.data : undefined;
  // Unread, their rows still lead to the panels, which say so and try again.
  const unread = inTeam && !read.data;
  const blocked = useBlockedCount(guild);
  // Credits are a Captain's or an Alternate's: only their teams say what they have.
  const seats = today?.teams.filter(({ coaching }) => coaching !== false) ?? [];
  const listed = useCreditTeams({ surface: "gameday", guild }, seats, true);
  const named = rest || team?.id;
  const open = listed.find((item) => item.team.id === named) ?? listed[0];
  const paying =
    seats.find(({ id }) => id === rest) ??
    open?.team ??
    (team?.coaching !== false ? team : undefined);
  // The rows are all drawn at once, when what they say is known.
  const known = useCreditsKnown(
    { surface: "gameday", guild },
    list.isLoading ? undefined : seats,
  );
  const settled = !(read.isPending && !read.isPaused && inTeam);
  const own = /^(sub-requests|reminders)$/.test(asked);
  // What this person or this phone has nothing of leads to the list.
  const none =
    (asked === "trips" && !trips && !list.isLoading) ||
    (asked === "credits" && known && !paying) ||
    (asked === "blocked" && !inTeam) ||
    (own && !!read.data && !mine);
  const name = isPanel(asked) && !none ? asked : "settings";
  const privacyKnown = usePrivacyKnown(guild, true, name === "settings");
  const onBack = useBackToSettings(name);
  const key = `${guild}:${mine?.personId}`;
  return (
    <SettingsPanel
      name={name}
      onBack={onBack}
      onClose={onClose}
      tall={!own}
      // Settings are not a thing to share, though they stand in the address.
      sheet={Sheet}
      fact={name === "blocked" ? blocked : undefined}
    >
      <PanelBody holds={own && !mine ? name : undefined}>
        {name === "blocked" ? (
          <BlockedPeople key={guild} guild={guild} />
        ) : name === "trips" ? (
          trips && phone ? (
            <TripsBody phone={phone} player={false} />
          ) : (
            <Pending />
          )
        ) : name === "credits" ? (
          paying ? (
            <Credits
              key={paying.id}
              surface="gameday"
              guild={guild}
              team={paying.id}
              teams={[paying]}
              beside
            />
          ) : (
            <Pending />
          )
        ) : name === "sub-requests" && mine ? (
          <SubRequests key={key} data={mine} />
        ) : name === "reminders" && mine ? (
          <Reminders key={key} data={mine} />
        ) : own && settled && !read.data ? (
          <Failure
            error={isRefusal(read.error) ? read.error : undefined}
            what={isRefusal(read.error) ? undefined : "settings"}
            retry={() => void read.refetch()}
          />
        ) : !known || !settled || !privacyKnown || own ? (
          <Pending />
        ) : (
          <SettingsList>
            {(mine || inTeam) && (
              <SettingsGroup label="Messages and people">
                {(mine || unread) && (
                  <>
                    <SettingsRow
                      panel="sub-requests"
                      value={
                        mine?.prefs && SUB_REQUESTS[mine.prefs.subRequests]
                      }
                    />
                    <SettingsRow
                      panel="reminders"
                      value={mine?.prefs && levelName(mine.prefs.reminders)}
                    />
                  </>
                )}
              </SettingsGroup>
            )}
            {(trips || book || open) && (
              <SettingsGroup label="Team">
                {trips && <SettingsRow panel="trips" />}
                {open && (
                  <SettingsRow
                    panel="credits"
                    value={open.left !== undefined && `${open.left} left`}
                  />
                )}
                {book && (
                  <SettingsRow
                    name={RULEBOOK}
                    sign="rulebook"
                    open={<RulebookLink team={book.id} />}
                  />
                )}
              </SettingsGroup>
            )}
            <SettingsGroup label="Account">
              {inTeam && (
                <SettingsRow
                  panel="blocked"
                  value={blocked ? String(blocked) : undefined}
                />
              )}
              <PrivacyRow guild={guild} staff />
              <SettingsRow
                name={REPORT_LABEL}
                sign="complaints"
                open={<a href={appHref(REPORT_ABUSE)} />}
              />
              {!embedded && (
                <SettingsRow
                  panel="account"
                  open={
                    // An installed app links a sign-in only from this address.
                    appWindow() ? (
                      <Link
                        to="/apps/gameday/team/$view"
                        params={{ view: "settings" }}
                        search={{
                          ...scopedSearch(search, guild, { team: team?.id }),
                          side: undefined,
                          tab: "account",
                        }}
                        state={{ fromSettings: true }}
                        replace
                      />
                    ) : (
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
        )}
      </PanelBody>
    </SettingsPanel>
  );
}

/** Where the other old addresses of the settings lead: the panel, over the first page. */
export const fromRallySettings = ({
  tab,
  preference,
  trip,
  ...search
}: Search): Search => ({
  ...search,
  side:
    preference || tab === "trips"
      ? tripsSide(preference, trip)
      : tab === "extra-usage"
        ? "credits"
        : "settings",
});

/** An old address of a panel: the panel opens over Rally's first page in one step. */
export function ToSide({ to }: { to: (search: Search) => Search }) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  // Read once: on the way there the address already changes.
  const [there] = useState(() => to(search));
  useLayoutEffect(() => {
    void navigate({
      to: "/apps/gameday",
      search: there,
      state: true,
      replace: true,
    });
  }, [navigate, there]);
  return <Home />;
}

/** The old address of the settings. Sign-in and account stays at it: a sign-in is linked from
 * here, also in an installed app, where the view is not in the address. */
export function Settings() {
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ strict: false });
  const state = useRouterState({ select: (s) => s.location.state });
  const linking = useLinking("/apps/gameday/team/settings");
  if (search.tab !== "account" && !linking)
    return linking === false ? <ToSide to={fromRallySettings} /> : null;
  const own = scopedSearch(search, guild, { team: search.team });
  return (
    <>
      <Home />
      <SettingsPanel
        name="account"
        tall
        sheet={Sheet}
        onBack={
          state.fromSettings &&
          (() =>
            void navigate({
              to: "/apps/gameday",
              search: { ...own, side: "settings" },
              replace: true,
            }))
        }
        // Back, Escape and Close lead where the person came from. Linking takes
        // the arrow away, so then they lead to the list of settings.
        onClose={() =>
          !linking && router.history.canGoBack()
            ? router.history.back()
            : void navigate({
                to: "/apps/gameday",
                search: linking ? { ...own, side: "settings" } : own,
                replace: true,
              })
        }
      >
        <PanelBody>
          <AccountBody />
        </PanelBody>
      </SettingsPanel>
    </>
  );
}
