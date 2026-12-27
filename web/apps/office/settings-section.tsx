import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Empty, Pending } from "../../../packages/ui/src";
import { SETTING_GROUP_NAMES } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import {
  SECTION_REGISTRY,
  type SectionField,
  viewableFields,
} from "../../../src/core/sections";
import { ownOf, type PageData } from "../../settings/data";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import { type FormPart, SettingsForm } from "./form";
import type { GroupView } from "./form-rows";
import { LineupDefaults } from "./messages";
import type { Entry } from "./settings-index";
import { areaPicture } from "./settings-sections/area-map";
import mapCss from "./settings-sections/area-map.css?url";
import { BookingPanel } from "./settings-sections/booking-panel";
import { LeagueComes, LeagueList } from "./settings-sections/league";
import leagueCss from "./settings-sections/league.css?url";
import { leagueSourcesQuery } from "./settings-sections/league-data";
import {
  ChannelLinks,
  IceLink,
  NoArea,
  SessionLinks,
} from "./settings-sections/links";
import { sectionPicture } from "./settings-sections/pictures";
import { ringsPicture, useRings } from "./settings-sections/rings";
import ringsCss from "./settings-sections/rings.css?url";
import { benchPicture, useNextBench } from "./settings-sections/team-defaults";
import benchCss from "./settings-sections/team-defaults.css?url";
import { Read } from "./states";

/** The fields of one section in their groups, with what stands around its form. */
export function SectionContent({
  data,
  active,
}: {
  data: PageData;
  active: Entry;
}) {
  const { guild } = useWorkspace();
  const { section, part, label } = active;
  const ice = section === "ice-times";
  const league = section === "teams" && part === "league";
  const sources = useQuery({
    ...leagueSourcesQuery(guild),
    enabled: league,
  });
  const defaults = section === "teams" && part === "defaults";
  const { bench, waiting: nextWaits } = useNextBench(defaults);
  const equipment = section === "sharpening" && part === "equipment";
  const { stock, waiting: ringsWait } = useRings(equipment);
  // A picture's sheet comes with the page: a late one holds back a box pressed in that moment.
  const sheet = league
    ? leagueCss
    : defaults
      ? benchCss
      : equipment
        ? ringsCss
        : ice && part === "rinks"
          ? mapCss
          : undefined;
  const visible = viewableFields(data.access, data)
    .filter((item) => item.section === section || data.scope === "posts")
    .map(({ field }) => field);
  const weekly = viewableFields(data.access, data)
    .filter(
      (item) =>
        item.section === "ice-times" &&
        ["channelId", "dropInChannelId"].includes(item.field.id),
    )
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
      case "channels": {
        const server = visible.filter((field) => !weekly.includes(field));
        const groups = [...new Set(server.map((field) => field.group))].map(
          (id) =>
            group(
              server.filter((field) => field.group === id),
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
        // Kept with the weekly posts, chosen here with every other channel.
        return weekly.length
          ? [
              ...groups,
              {
                ...group(weekly, "Weekly posts"),
                section: SECTION_REGISTRY["ice-times"],
              },
            ]
          : groups;
      }
      case "teams":
        if (league)
          return sources.data?.scoped && !sources.isError
            ? [group(byId("fetchScope"))]
            : [];
        return [
          group(byId("maxSkaters", "maxGoalies", "dutiesOn", "autoRollover")),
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
          group(byId("groups")),
        ];
      case "time":
        return [group(byId("timeZone")), group(byId("quietStart", "quietEnd"))];
      default:
        return [group(visible)];
    }
  };
  // Team defaults holds the server's lineup values too, saved by the same bar.
  const withLineup = (form: (more?: FormPart) => ReactNode) =>
    defaults && data.scope === "manager" && data.messageDefaults ? (
      <LineupDefaults data={{ ...data, messageDefaults: data.messageDefaults }}>
        {form}
      </LineupDefaults>
    ) : (
      form()
    );
  const noArea = ice && part === "posts" && !ownOf(data)[section]?.area;
  return (
    <>
      {sheet && <Styles href={sheet} />}
      {noArea && <NoArea />}
      {withLineup((more) => (
        <SettingsForm
          more={more}
          data={data}
          section={SECTION_REGISTRY[section]}
          title={label}
          withPool={
            part === "equipment" &&
            data.scope === "manager" &&
            !data.equipment.exclusive
          }
          groups={groups()}
          picture={(values) =>
            league
              ? values.fetchScope === undefined
                ? undefined
                : {
                    title: "Comes from the league",
                    body: <LeagueComes level={String(values.fetchScope)} />,
                  }
              : // The form never waits for its picture: only the picture's place is held.
                nextWaits
                ? // No words until the game is known: its title names the day and the team.
                  { title: "\u00a0", body: <Pending /> }
                : ringsWait
                  ? { title: "Rings", body: <Pending /> }
                  : defaults
                    ? benchPicture(bench ?? undefined, data, values)
                    : equipment
                      ? ringsPicture(stock, values)
                      : ice && part === "rinks"
                        ? areaPicture(data, values)
                        : sectionPicture(data, values)
          }
        >
          {league && (
            <Read what="leagues" query={sources}>
              {(items) => (
                <LeagueList
                  key={String(data.paused)}
                  data={items}
                  paused={data.paused}
                />
              )}
            </Read>
          )}
          {/* Within the form, so that its bar lies under everything. */}
          {section === "sharpening" && part === "posts" && (
            <div className="settings-main">
              <SessionLinks data={data} />
              <BookingPanel key={String(data.paused)} data={data} />
            </div>
          )}
          {section === "channels" &&
            data.access.administrator &&
            moduleOn(data, "stick-puck") && (
              <div className="settings-main">
                <IceLink data={data} to="posts" label="Weekly post time" />
              </div>
            )}
          {ice && part === "posts" && (
            <div className="settings-main" data-tour="office-ice-destinations">
              <ChannelLinks data={data} />
            </div>
          )}
          {ice && !noArea && (
            <div className="settings-main">
              <IceLink
                data={data}
                to={part === "rinks" ? "posts" : "rinks"}
                week={part === "rinks"}
              />
            </div>
          )}
        </SettingsForm>
      ))}
      {part === "messages" &&
        data.scope === "manager" &&
        !data.messageDefaults && (
          <Empty>Message defaults are unavailable</Empty>
        )}
    </>
  );
}
