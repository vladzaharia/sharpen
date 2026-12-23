import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Empty } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { SETTING_GROUP_NAMES, UNKNOWN_CHANNEL } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import {
  SECTION_REGISTRY,
  type SectionField,
  type SectionId,
  viewableFields,
} from "../../../src/core/sections";
import { QueryContent } from "../../dashboard";
import { ownOf, type PageData } from "../../settings/data";
import { ServicePanel } from "../../settings/extras";
import { scopedSearch, useWorkspace } from "../../workspace";
import { SettingsForm } from "./form";
import type { GroupView } from "./form-rows";
import type { Entry } from "./settings-index";
import { LeagueComes, LeagueList } from "./settings-sections/league";
import { leagueSourcesQuery } from "./settings-sections/league-data";
import { RosterPicture } from "./settings-sections/team-defaults";

/** The fields of one section in their groups, with what stands around its form. */
export function SectionContent({
  data,
  active,
}: {
  data: PageData;
  active: Entry;
}) {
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
    <p className="office-form__on">
      <Link
        to="/settings/$section"
        params={{ section: "ice-times" }}
        search={scopedSearch(search, guild, { part: to })}
        className={buttonClass({})}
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
    </p>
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
        beside={
          section === "teams" && part !== "messages"
            ? (drafted) =>
                league ? (
                  <div className="league__beside">
                    <QueryContent query={sources}>
                      {(items) => (
                        <LeagueList
                          key={String(data.paused)}
                          data={items}
                          paused={data.paused}
                        />
                      )}
                    </QueryContent>
                    {drafted("fetchScope") !== undefined && (
                      <LeagueComes level={String(drafted("fetchScope"))} />
                    )}
                  </div>
                ) : (
                  <RosterPicture
                    skaters={Number(drafted("maxSkaters"))}
                    goalies={Number(drafted("maxGoalies"))}
                  />
                )
            : undefined
        }
      />
      {part === "messages" &&
        data.scope === "manager" &&
        !data.messageDefaults && (
          <Empty>Message defaults are unavailable</Empty>
        )}
      {section === "sharpening" && part === "posts" && (
        <div className="settings-main">
          <ServicePanel key={String(data.paused)} data={data} />
        </div>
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
    <div className="office-receipts">
      {lines.map((line) => (
        <p key={String(line)}>{named(String(line))}</p>
      ))}
    </div>
  );
}
