import { Link, useSearch } from "@tanstack/react-router";
import { CalendarPlus, ChevronRight, Globe, Hash, MapPin } from "lucide-react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { hourName, KIND_NAMES, WEEKDAY_NAMES } from "../../../../src/copy";
import { DEFAULT_TIMEZONE, zoneLabel } from "../../../../src/zones";
import { envOf, ownOf, type PageData } from "../../../settings/data";
import { Styles } from "../../../shell/styles";
import { scopedSearch, useWorkspace } from "../../../workspace";
import css from "./extra.css?url";
import { rinkCount } from "./reads";

/** What the other ice page holds now, in a few words. */
function held(data: PageData, to: "posts" | "rinks") {
  const own = ownOf(data)["ice-times"] ?? {};
  if (to === "posts") {
    const day = WEEKDAY_NAMES[Number(own.postDay)];
    return day && own.area
      ? `${day}, ${hourName(Number(own.postHour))}`
      : "No area";
  }
  const area = String(own.area ?? "");
  if (!area) return;
  const count = rinkCount(
    (own.followChoices ?? []) as { value: string; parent?: string }[],
    (own.follow ?? []) as string[],
  );
  return `${area[0]?.toUpperCase()}${area.slice(1)}, ${count} ${count === 1 ? "rink" : "rinks"}`;
}

/** The way to the ice page that belongs with this one. */
export function IceLink({
  data,
  to,
  week,
  label = to === "posts" ? "Weekly posts" : "Area and rinks",
}: {
  data: PageData;
  to: "posts" | "rinks";
  /** The tour's way from the rinks to the post. */
  week?: boolean;
  /** Among the channels the page's own name would head its group twice. */
  label?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const Sign = to === "posts" ? CalendarPlus : MapPin;
  const value = held(data, to);
  return (
    <div className="office-extra__links">
      <Styles href={css} />
      <Link
        to="/settings/$section"
        params={{ section: "ice-times" }}
        search={scopedSearch(search, guild, { part: to })}
        data-tour={week ? "office-week-link" : undefined}
      >
        <Sign aria-hidden />
        <strong>{label}</strong>
        {value && <span>{value}</span>}
        <ChevronRight aria-hidden />
      </Link>
    </div>
  );
}

/** Where session posts go and in what time, each set on its own page. */
export function SessionLinks({ data }: { data: PageData }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  // An organizer who only posts edits both in the form itself.
  if (data.scope === "posts" || !data.access.administrator) return null;
  const { announcementChannelId, timeZone } = data.settings;
  const channel = envOf(data).channels.find(
    (item) => item.id === announcementChannelId,
  );
  const rows = [
    {
      section: "channels",
      Sign: Hash,
      label: "Channel",
      value: channel && `#${channel.name}`,
    },
    {
      section: "time",
      Sign: Globe,
      label: "Time zone",
      value: zoneLabel(timeZone || DEFAULT_TIMEZONE),
    },
  ];
  return (
    <div className="office-extra__links">
      <Styles href={css} />
      {rows.map(({ section, Sign, label, value }) => (
        <Link
          key={section}
          to="/settings/$section"
          params={{ section }}
          search={scopedSearch(search, guild, {})}
        >
          <Sign aria-hidden />
          <strong>{label}</strong>
          {value && <span>{value}</span>}
          <ChevronRight aria-hidden />
        </Link>
      ))}
    </div>
  );
}

/** Where the two weekly posts go, both chosen on Channels. */
export function ChannelLinks({ data }: { data: PageData }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const own = ownOf(data)["ice-times"] ?? {};
  const rows = [
    ["stick-puck", "channelId"],
    ["drop-in", "dropInChannelId"],
  ] as const;
  return (
    <div className="office-extra__links">
      <Styles href={css} />
      {rows.map(([kind, field]) => {
        const channel = envOf(data).channels.find(
          (item) => item.id === own[field],
        );
        return (
          <Link
            key={kind}
            to="/settings/$section"
            params={{ section: "channels" }}
            search={scopedSearch(search, guild, {})}
          >
            <Hash aria-hidden />
            <strong>{`${KIND_NAMES[kind]} channel`}</strong>
            <span>{channel ? `#${channel.name}` : "None"}</span>
            <ChevronRight aria-hidden />
          </Link>
        );
      })}
    </div>
  );
}

/** Nothing goes out without an area: the state, and the way to set one. */
export function NoArea() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <div className="office-extra__noarea">
      <Styles href={css} />
      <MapPin aria-hidden />
      <strong>Nothing is posted without an area</strong>
      <Link
        to="/settings/$section"
        params={{ section: "ice-times" }}
        search={scopedSearch(search, guild, { part: "rinks" })}
        className={buttonClass({ variant: "primary" })}
        data-tour="office-choose-area"
      >
        Choose area
      </Link>
    </div>
  );
}
