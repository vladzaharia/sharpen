import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Fault } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  counted,
  HONE_PLUS,
  hourName,
  MODULE_NAMES,
  SETTINGS_SERVER,
  WEEKDAY_NAMES,
} from "../../../src/copy";
import {
  MODULE_IDS,
  type ModuleId,
  moduleOn,
} from "../../../src/core/module-registry";
import { assigned, type SectionId } from "../../../src/core/sections";
import { PACKS } from "../../../src/stick-puck/packs/index";
import { zoneLabel } from "../../../src/zones";
import type { ManagerSettings } from "../../client";
import {
  groupItems,
  type NavItem,
  officeNavigation,
  syncHistory,
} from "../../navigation";
import { ownOf, type PageData } from "../../settings/data";
import { PlaceSign } from "../../shell/sign";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  ModuleSwitch,
  TeamsUnavailable,
  useModuleSwitch,
} from "./module-switch";
import { signOf } from "./places";
import {
  bookWords,
  channelNames,
  defaultWords,
  failedWords,
  leagueWords,
  messageWords,
  offerWords,
  roleNames,
} from "./settings-facts";

export type Entry = NavItem & { section: SectionId };
export type EntryGroup = { heading: string; entries: Entry[] };

/** Which sections a person may open, their names and the first part of each come
 * from the same navigation as the shell. */
export function settingsMenu(
  data: Pick<PageData, "access"> & { enabledModules: readonly ModuleId[] },
): EntryGroup[] {
  const navigation = officeNavigation({
    administrator: data.access.administrator,
    manager: data.access.manager,
    scheduler: data.access.organizer,
    operator: data.access.sharpener,
    enabledModules: [...data.enabledModules],
  });
  return navigation.groups.flatMap((group) => {
    const entries = groupItems(group).filter(
      (item): item is Entry => !!item.section,
    );
    return entries.length ? [{ heading: group.label, entries }] : [];
  });
}

/** The module a group of sections belongs to; none for the server's own. */
export const moduleOf = (heading: string) =>
  MODULE_IDS.find((id) => MODULE_NAMES[id] === heading);

/** What a row says of the section behind it. */
export function settingsDetail(data: ManagerSettings) {
  const { settings } = data;
  const ice = ownOf(data)["ice-times"];
  const set = assigned(settings, data.access, data, ice);
  const area =
    typeof ice?.area === "string" && Object.hasOwn(PACKS, ice.area)
      ? PACKS[ice.area as keyof typeof PACKS]
      : undefined;
  const schedule =
    typeof ice?.postDay === "number" && typeof ice.postHour === "number"
      ? `${WEEKDAY_NAMES[ice.postDay]}, ${hourName(ice.postHour)}`
      : undefined;
  return ({ section, part }: Pick<Entry, "section" | "part">) => {
    if (section === "roles") return roleNames(set.roles, data.roles ?? []);
    if (section === "channels")
      return channelNames(set.channels, data.channels);
    if (section === "time") return zoneLabel(settings.timeZone);
    if (section === "teams") {
      if (part === "defaults") return defaultWords(ownOf(data).teams);
      if (part === "messages") return messageWords(data.messageDefaults);
      if (!data.facts) return;
      // The Team module answers for both; broken, the row says nothing.
      const { league, rulebooks } = data.facts;
      if (part === "league") return league && leagueWords(league);
      if (part === "rulebooks" && rulebooks !== undefined)
        return bookWords(rulebooks);
      return;
    }
    if (section === "ice-times")
      return part === "posts" ? schedule : (area?.name ?? "Choose area");
    if (section === "offers") return offerWords(settings.sharpening);
    if (section !== "sharpening") return;
    if (part === "booking") return `${settings.slotMinutes} min slots`;
    if (part === "equipment")
      return `${counted(settings.cyclesPerBlade, "pass", "passes")} per blade`;
    if (part === "posts")
      return settings.announcementDaysBefore === 0
        ? "Same day"
        : `${counted(settings.announcementDaysBefore, "day")} before`;
  };
}

function Row({
  entry,
  detail,
  bad,
}: {
  entry: NavItem;
  detail?: ReactNode;
  bad?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const sign = signOf(entry);
  const at = `${entry.section}/${entry.part ?? ""}`;
  const body = (
    <>
      {sign && <PlaceSign sign={sign} name={entry.label} />}
      <span className="office-settings__what">
        <strong>{entry.label}</strong>
        {detail && <span data-bad={bad || undefined}>{detail}</span>}
      </span>
      <ChevronRight aria-hidden className="office-settings__arrow" />
    </>
  );
  return (
    <li>
      {entry.section ? (
        <Link
          className="office-settings__row"
          to="/settings/$section"
          params={{ section: entry.section }}
          search={scopedSearch(search, guild, { part: entry.part })}
          data-tour={
            at === "sharpening/booking"
              ? "settings-sharpening"
              : at === "teams/league"
                ? "settings-teams"
                : at === "roles/"
                  ? "office-server-roles"
                  : at === "channels/"
                    ? "office-server-channels"
                    : at === "ice-times/rinks"
                      ? "office-ice-rinks"
                      : at === "ice-times/posts"
                        ? "office-ice-posts"
                        : undefined
          }
        >
          {body}
        </Link>
      ) : (
        <Link
          className="office-settings__row"
          to={entry.to}
          search={scopedSearch(search, guild)}
        >
          {body}
        </Link>
      )}
    </li>
  );
}

/** The columns as the drawing has them: the club and its teams, then sharpening and ice. */
const COLUMNS: (ModuleId | "server")[][] = [
  ["server", "team"],
  ["sharpening", "stick-puck"],
];

export function SettingsIndex({
  data,
  groups,
  notice,
}: {
  data: ManagerSettings;
  groups: EntryGroup[];
  notice?: ReactNode;
}) {
  const { guild, enabledModules } = useWorkspace();
  const search = useSearch({ strict: false });
  const modules = useModuleSwitch(data);
  const detail = settingsDetail({
    ...data,
    enabledModules: data.enabledModules.filter((id) =>
      enabledModules.includes(id),
    ),
  });
  const failed = failedWords(
    data.facts?.failedSync ?? null,
    data.settings.timeZone,
    Date.now(),
  );
  const unfinished =
    data.access.administrator && !data.paused ? (data.setupModules ?? []) : [];
  /** "2 steps left" for a module, or nothing when none are. */
  const left = (id: ModuleId) => {
    const steps = data.setupLeft?.[id];
    return steps ? counted(steps, "step left", "steps left") : "";
  };
  const setup = (label: string, quiet = false) => (
    <Link
      to="/setup"
      search={scopedSearch(search, guild)}
      className={buttonClass({ variant: quiet ? undefined : "primary" })}
    >
      {label}
    </Link>
  );
  const first = MODULE_IDS.find(modules.canChange);
  const block = (id: ModuleId | "server") => {
    const module = id === "server" ? undefined : id;
    const heading = module ? MODULE_NAMES[module] : SETTINGS_SERVER;
    const entries: NavItem[] = groups
      .filter((group) => group.heading === heading)
      .flatMap((group) => group.entries);
    // The history of every import: with the teams, and still there without them.
    const home = moduleOn(data, "team") && !data.teamModule.broken;
    if (home ? module === "team" : !module)
      entries.splice(module ? 1 : entries.length, 0, syncHistory);
    return (
      <section
        key={id}
        className="office-settings__group"
        aria-label={heading}
        data-module={module}
      >
        <div
          className="office-settings__head"
          data-tour={
            module && module === first ? "settings-modules" : undefined
          }
        >
          <h2>{heading}</h2>
          {module && <ModuleSwitch data={data} id={module} modules={modules} />}
        </div>
        {entries.length > 0 && (
          <ul>
            {entries.map((entry) => (
              <Row
                key={entry.label}
                entry={entry}
                detail={
                  entry === syncHistory
                    ? failed
                    : entry.section && detail(entry as Entry)
                }
                bad={entry === syncHistory && !!failed}
              />
            ))}
          </ul>
        )}
        {module && unfinished.length === 1 && unfinished[0] === module && (
          <>
            {left(module) && (
              <p className="office-settings__left">{left(module)}</p>
            )}
            {setup(`Set up ${heading}`)}
          </>
        )}
      </section>
    );
  };
  const plus = data.facts?.plusTeams ?? [];
  const plusBlock = plus.length > 0 && (
    <section className="office-settings__group" aria-label={HONE_PLUS}>
      <div className="office-settings__head">
        <h2>{HONE_PLUS}</h2>
      </div>
      <ul>
        {plus.map((team) => (
          <li key={team.id}>
            <Link
              className="office-settings__row"
              to="/teams/$teamId"
              params={{ teamId: team.id }}
              search={{ ...scopedSearch(search, guild), part: "film" }}
            >
              <i />
              <span className="office-settings__what">
                <strong>{team.name}</strong>
                {!team.on && <span>Off</span>}
              </span>
              <ChevronRight aria-hidden className="office-settings__arrow" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="office-settings">
      {notice}
      {modules.broken && <TeamsUnavailable />}
      {unfinished.length > 1 && (
        <ul className="office-settings__notices">
          <Fault
            sign={<TriangleAlert />}
            name="Setup is not finished"
            since={unfinished
              .map((id) =>
                left(id)
                  ? `${MODULE_NAMES[id]} · ${left(id)}`
                  : MODULE_NAMES[id],
              )
              .join(", ")}
            action={setup("Continue setup", true)}
          />
        </ul>
      )}
      <div className="office-settings__columns">
        {COLUMNS.map((ids) => (
          <div key={ids[0]}>
            {ids.map(block)}
            {ids[0] === "sharpening" && plusBlock}
          </div>
        ))}
      </div>
      {modules.dialog}
    </div>
  );
}

const WIDTHS = [3, 5, 4, 5];
/** The index in its shape while it is read. */
export function IndexLoading() {
  return (
    <div className="office-settings office-settings--loading" role="status">
      <span className="sr-only">Loading settings</span>
      <div className="office-settings__columns" aria-hidden>
        {COLUMNS.map((ids) => (
          <div key={ids[0]}>
            {ids.map((id, at) => (
              <section key={id} className="office-settings__group">
                <div className="office-settings__head">
                  <i />
                </div>
                <ul>
                  {Array.from({ length: WIDTHS[at] ?? 4 }, (_, row) => (
                    <li
                      key={`${id}${String(row)}`}
                      className="office-settings__row"
                    >
                      <i />
                      <i />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
