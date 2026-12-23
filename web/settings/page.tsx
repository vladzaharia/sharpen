import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useEffect } from "react";
import {
  SERVER_PAUSED,
  SETTING_GROUP_NAMES,
  UNKNOWN_CHANNEL,
} from "../../src/copy";
import { moduleOn } from "../../src/core/module-registry";
import {
  SECTION_REGISTRY,
  type SectionField,
  type SectionId,
  viewableFields,
} from "../../src/core/sections";
import { MessagesPage } from "../apps/office/messages";
import { RolesPage } from "../apps/office/roles";
import { RulebooksPage } from "../apps/office/rulebooks";
import { workspaceKey } from "../client";
import { QueryContent, SettingsReadContent } from "../dashboard";
import { useTourPlan } from "../tour/context";
import { Button, Empty, Notice } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { ownOf, type PageData } from "./data";
import { LeagueOffNotice, ServicePanel } from "./extras";
import { LeagueSourceList, leagueSourcesQuery } from "./league-source";
import {
  type Entry,
  SettingsIndex,
  SettingsRail,
  settingsMenu,
} from "./navigation";
import { type GroupView, SettingsForm } from "./panel";

/** Keep old posting channel and time links useful for a sharpener without
 * manager access. Their only editable setting belongs to Session posts. */
function OpenPosts() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({
      to: "/settings/$section",
      params: { section: "sharpening" },
      search: scopedSearch(search, guild, { part: "posts" }),
      replace: true,
    });
  }, [guild, search, navigate]);
  return null;
}

export function SettingsOverview() {
  return (
    <SettingsReadContent>
      {(data) => <SettingsPage read={data} />}
    </SettingsReadContent>
  );
}

export function SettingsSection() {
  const { section } = useParams({ strict: false }) as { section?: string };
  return (
    <SettingsReadContent>
      {(data) => <SettingsPage read={data} id={section} />}
    </SettingsReadContent>
  );
}

function useSettingsTours(data: PageData, section?: string, part?: string) {
  const admin =
    data.scope === "manager" &&
    data.access.administrator &&
    data.access.manager &&
    !data.paused;
  useTourPlan(
    "officeAccess",
    !admin
      ? { steps: [] }
      : {
          subject: data.enabledModules.join("/") || "none",
          steps: [
            ...(data.actor.canSwitchModules ? ["settings-modules"] : []),
            "office-server-roles",
            "office-server-channels",
          ],
        },
  );

  const ice = ownOf(data)["ice-times"];
  const area = typeof ice?.area === "string" && ice.area;
  const choices =
    Array.isArray(ice?.followChoices) && ice.followChoices.length > 0;
  const following = Array.isArray(ice?.follow) && ice.follow.length > 0;
  const rinks = [
    "office-ice-area",
    ...(area && choices ? ["office-ice-follow"] : []),
  ];
  const weekly = ["office-ice-schedule", "office-ice-destinations"];
  const index =
    area && following
      ? ["office-ice-posts", ...weekly]
      : ["office-ice-rinks", ...rinks];
  const steps =
    section !== "ice-times"
      ? index
      : part === "posts"
        ? area
          ? weekly
          : ["office-choose-area", "office-ice-area"]
        : [
            ...rinks,
            ...(area && following ? ["office-week-link", ...weekly] : []),
          ];
  useTourPlan(
    "officeIce",
    admin && moduleOn(data, "stick-puck")
      ? { steps, subject: `${area || "none"}:${following}` }
      : { steps: [] },
  );
}

function SettingsPage({ read, id }: { read: PageData; id?: string }) {
  const who = useWorkspace();
  const search = useSearch({ strict: false });
  const client = useQueryClient();
  const refresh = () =>
    void client.invalidateQueries({ queryKey: workspaceKey(who.guild) });
  const access = {
    ...read.access,
    administrator:
      who.administrator && who.manager && read.access.administrator,
    sharpener: who.operator && read.access.sharpener,
    organizer: who.scheduler && read.access.organizer,
  };
  // A saved-on but unavailable module keeps its switch. Its pages stay out of
  // both menus and its controls cannot submit drafts from an earlier read.
  const data = {
    ...read,
    access,
    enabledModules: read.enabledModules.filter((module) =>
      who.enabledModules.includes(module),
    ),
  };
  useSettingsTours(data, id, search.part);
  if (
    read.scope === "manager"
      ? !who.manager || !read.access.manager
      : !who.operator || !read.access.sharpener
  ) {
    return (
      <Empty action={<Button onClick={refresh}>Refresh</Button>}>
        Settings access changed
      </Empty>
    );
  }
  const manager =
    read.scope === "manager"
      ? { ...read, access, roles: read.roles ?? [] }
      : undefined;
  const groups = settingsMenu(data);
  const notice = data.paused && (
    <div className="settings-pause">
      <Notice tone="warning">{SERVER_PAUSED}</Notice>
      <Button onClick={refresh}>Refresh</Button>
    </div>
  );
  if (!id && manager)
    return <SettingsIndex data={manager} groups={groups} notice={notice} />;
  if (
    data.scope === "posts" &&
    moduleOn(data, "sharpening") &&
    (!id ||
      id === "time" ||
      id === "channels" ||
      (id === "sharpening" && search.part !== "posts"))
  )
    return <OpenPosts />;
  const entries = groups
    .flatMap((group) => group.entries)
    .filter((item) => item.section === id);
  const active =
    entries.find((entry) => entry.part === search.part) ?? entries[0];
  if (!active)
    return (
      <Empty
        action={
          manager && (
            <Link
              to="/settings"
              search={scopedSearch(search, who.guild)}
              className="button"
            >
              Settings
            </Link>
          )
        }
      >
        This settings page is unavailable
      </Empty>
    );
  if (
    active.section === "teams" &&
    active.part === "messages" &&
    data.scope === "manager" &&
    data.messageDefaults
  )
    return (
      <MessagesPage
        data={{ ...data, messageDefaults: data.messageDefaults }}
        notice={notice}
      />
    );
  if (active.section === "roles")
    return (
      <RolesPage
        key={`${who.guild}/${access.administrator}`}
        data={data}
        notice={notice}
      />
    );
  if (active.section === "teams" && active.part === "rulebooks")
    return (
      <RulebooksPage
        key={`${who.guild}/${data.scope}/${access.administrator}`}
        notice={notice}
        administrator={access.administrator}
        paused={!!data.paused}
      />
    );
  return (
    <div className="settings-layout">
      {manager && (
        <SettingsRail groups={groups} active={active} data={manager} />
      )}
      <div className="settings-main">
        {notice}
        <SectionContent
          key={[
            who.guild,
            data.scope,
            active.section,
            active.part,
            data.enabledModules.join(","),
            access.administrator,
            access.sharpener,
          ].join("/")}
          data={data}
          active={active}
        />
      </div>
    </div>
  );
}

function SectionContent({ data, active }: { data: PageData; active: Entry }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { section, part, label } = active;
  const ice = section === "ice-times";
  const league = section === "teams" && part === "league";
  const sources = useQuery({
    ...leagueSourcesQuery(guild),
    enabled: league,
  });
  const visible = viewableFields(data.access, data)
    .filter((item) => item.section === section || data.scope === "posts")
    .map(({ field }) => field);
  const group = (
    fields: SectionField[],
    title?: string,
    part?: GroupView["part"],
  ): GroupView => ({ fields, title, part });
  const byId = (...ids: string[]) =>
    ids.flatMap((id) => visible.filter((field) => field.id === id));
  const groups = (): GroupView[] => {
    switch (section) {
      case "roles":
      case "channels":
        return [...new Set(visible.map((field) => field.group))].map((id) =>
          group(
            visible.filter((field) => field.group === id),
            id === "channels"
              ? "Server"
              : id === "team-channels"
                ? "Teams"
                : SETTING_GROUP_NAMES[id],
            id === "channels" && !data.access.administrator
              ? "restricted"
              : undefined,
          ),
        );
      case "teams":
        if (league)
          return sources.data?.scoped && !sources.isError
            ? [group(byId("fetchScope"))]
            : [];
        if (part === "messages") return [group(byId("messages"))];
        return [
          group(byId("maxSkaters", "maxGoalies", "autoRollover", "dutiesOn")),
        ];
      case "sharpening":
        if (part === "posts")
          return [
            group(byId("announcementDaysBefore")),
            group(byId("announcementChannelId", "timeZone")),
          ];
        return [group(visible.filter((field) => field.group === part))];
      case "ice-times":
        if (part === "rinks")
          return [
            group(byId("area"), undefined, "area"),
            group(byId("follow"), undefined, "rinks"),
          ];
        return [
          group(byId("postDay", "postHour"), undefined, "schedule"),
          group(
            byId("channelId", "dropInChannelId"),
            "Channels",
            "destinations",
          ),
          group(byId("groups")),
        ];
      default:
        return [group(visible)];
    }
  };
  const iceLink = (to: "posts" | "rinks") => (
    <div className="actions">
      <Link
        to="/settings/$section"
        params={{ section: "ice-times" }}
        search={scopedSearch(search, guild, { part: to })}
        className="button"
        data-tour={
          to === "rinks"
            ? "office-choose-area"
            : ice
              ? "office-week-link"
              : undefined
        }
      >
        {to === "rinks" ? "Choose area" : "Weekly posts"}
      </Link>
    </div>
  );
  return (
    <>
      <SettingsForm
        data={data}
        section={SECTION_REGISTRY[section]}
        title={label}
        withPool={
          part === "equipment" &&
          data.scope === "manager" &&
          !data.equipment.exclusive
        }
        groups={groups()}
        before={
          ice &&
          part === "posts" &&
          !ownOf(data)[section]?.area &&
          iceLink("rinks")
        }
      />
      {league && (
        <>
          <LeagueOffNotice />
          <QueryContent query={sources}>
            {(items) => (
              <LeagueSourceList
                key={String(data.paused)}
                data={items}
                paused={data.paused}
              />
            )}
          </QueryContent>
        </>
      )}
      {part === "messages" &&
        data.scope === "manager" &&
        !data.messageDefaults && (
          <Empty>Message defaults are unavailable</Empty>
        )}
      {section === "sharpening" && part === "posts" && (
        <ServicePanel key={String(data.paused)} data={data} />
      )}
      {section === "channels" &&
        data.access.administrator &&
        moduleOn(data, "stick-puck") &&
        iceLink("posts")}
      {ice && part === "rinks" && iceLink("posts")}
      {ice && part === "posts" && <Receives data={data} id={section} />}
    </>
  );
}

/** What a section's store says people receive, with Discord mentions as names. */
function Receives({ data, id }: { data: PageData; id: SectionId }) {
  const lines = ownOf(data)[id]?.receives;
  if (!Array.isArray(lines) || !lines.length) return null;
  const named = (line: string) =>
    line.replace(/<#(\d+)>/g, (_, channel: string) => {
      const found = data.channels.find((item) => item.id === channel);
      return found ? `#${found.name}` : UNKNOWN_CHANNEL;
    });
  return (
    <div className="settings-receipts">
      {lines.map((line) => (
        <p key={String(line)}>{named(String(line))}</p>
      ))}
    </div>
  );
}
