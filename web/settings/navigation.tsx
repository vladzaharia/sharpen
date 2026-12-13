import { Link, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  counted,
  hourName,
  MODULE_NAMES,
  SECTION_NAMES,
  WEEKDAY_NAMES,
} from "../../src/copy";
import { assignments, type SectionId } from "../../src/core/sections";
import { PACKS } from "../../src/stick-puck/packs/index";
import { zoneLabel } from "../../src/zones";
import type { ManagerSettings } from "../client";
import { groupItems, type NavItem, officeNavigation } from "../navigation";
import { scopedSearch, useWorkspace } from "../workspace";
import { ownOf, type PageData } from "./data";
import { ModulesSection } from "./modules";

export type Entry = NavItem & { section: SectionId };
type Group = { heading: string; entries: Entry[] };

/** Route membership, part labels and the default when no part is supplied
 * come from the same navigation as the surrounding Front Office shell. */
export function settingsMenu(data: PageData) {
  const navigation = officeNavigation({
    administrator: data.access.administrator,
    manager: data.access.manager,
    scheduler: data.access.organizer,
    operator: data.access.sharpener,
    enabledModules: data.enabledModules,
  });
  return navigation.groups.flatMap((group) => {
    const entries = groupItems(group).filter(
      (item): item is Entry => !!item.section,
    );
    return entries.length ? [{ heading: group.label, entries }] : [];
  });
}

function revealActive(link: HTMLAnchorElement | null) {
  const rail = link?.closest<HTMLElement>(".settings-rail");
  if (!link || !rail) return;
  const bounds = rail.getBoundingClientRect(),
    row = link.getBoundingClientRect();
  if (row.bottom > bounds.bottom) rail.scrollTop += row.bottom - bounds.bottom;
  if (row.top < bounds.top) rail.scrollTop -= bounds.top - row.top;
}

function SettingsLink({
  entry,
  active,
  detail,
}: {
  entry: Entry;
  active?: Entry;
  detail?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const rail = !!active;
  const description = useId();
  return (
    <Link
      to="/settings/$section"
      params={{ section: entry.section }}
      search={scopedSearch(search, guild, { part: entry.part })}
      ref={active === entry ? revealActive : undefined}
      aria-label={entry.label}
      aria-describedby={detail === undefined ? undefined : description}
      aria-current={active === entry ? "page" : undefined}
      activeOptions={{ exact: true }}
      className={rail ? "settings-nav-link" : "setting-value"}
      data-tour={
        rail
          ? undefined
          : entry.part === "booking"
            ? "settings-sharpening"
            : entry.part === "league"
              ? "settings-teams"
              : entry.section === "roles"
                ? "office-server-roles"
                : entry.section === "channels"
                  ? "office-server-channels"
                  : entry.section === "ice-times"
                    ? entry.part === "rinks"
                      ? "office-ice-rinks"
                      : "office-ice-posts"
                    : undefined
      }
    >
      {rail ? (
        entry.label
      ) : (
        <>
          <strong>{entry.label}</strong>
          {detail !== undefined && <span id={description}>{detail}</span>}
          <ChevronRight size={16} aria-hidden />
        </>
      )}
    </Link>
  );
}

export function settingsDetail(data: ManagerSettings) {
  const { settings } = data;
  const ice = ownOf(data)["ice-times"];
  const totals = assignments(settings, data.access, data, ice);
  const area =
    typeof ice?.area === "string" && Object.hasOwn(PACKS, ice.area)
      ? PACKS[ice.area as keyof typeof PACKS]
      : undefined;
  const schedule =
    typeof ice?.postDay === "number" && typeof ice.postHour === "number"
      ? `${WEEKDAY_NAMES[ice.postDay]} · ${hourName(ice.postHour)}`
      : undefined;
  return ({ section, part }: Pick<Entry, "section" | "part">) => {
    if (section === "roles" || section === "channels") return totals[section];
    if (section === "time") return zoneLabel(settings.timeZone);
    if (section === "ice-times")
      return part === "posts" ? schedule : (area?.name ?? "Choose area");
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

function Menu({
  data,
  groups,
  active,
}: {
  data: ManagerSettings;
  groups: Group[];
  active?: Entry;
}) {
  const { enabledModules } = useWorkspace();
  const summary = active
    ? undefined
    : settingsDetail({
        ...data,
        enabledModules: data.enabledModules.filter((id) =>
          enabledModules.includes(id),
        ),
      });
  return (
    <nav
      className="settings-menu"
      aria-label={
        active
          ? "Settings"
          : groups[0]?.entries[0]?.section === "roles"
            ? "Server settings"
            : "Module settings"
      }
    >
      {groups.map(({ heading, entries }) => (
        <div key={heading} className="settings-block">
          {active ? (
            <p className="nav-heading" aria-hidden>
              {heading}
            </p>
          ) : (
            <h2>{heading}</h2>
          )}
          <ul
            aria-label={heading}
            className={active ? undefined : "setting-list"}
          >
            {entries.map((entry) => (
              <li key={entry.label}>
                <SettingsLink
                  entry={entry}
                  active={active}
                  detail={summary?.(entry)}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Back({ rail = false }: { rail?: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      to="/settings"
      search={scopedSearch(search, guild)}
      className={
        rail
          ? "settings-nav-link settings-return"
          : "button button--quiet settings-back"
      }
      activeOptions={{ exact: true }}
      aria-label="Settings"
    >
      <ChevronLeft size={20} aria-hidden />
      {rail ? "Settings" : null}
    </Link>
  );
}

export function SettingsRail({
  groups,
  active,
  data,
}: {
  groups: Group[];
  active: Entry;
  data: ManagerSettings;
}) {
  return (
    <aside className="settings-rail">
      <Back rail />
      <Menu data={data} groups={groups} active={active} />
    </aside>
  );
}

export function Title({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  const { manager } = useWorkspace();
  return (
    <header className="settings-title">
      {manager && <Back />}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function SyncLink() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button settings-sync"
      to="/sync-history"
      search={scopedSearch(search, guild)}
      aria-label="Sync history"
    >
      <History size={18} aria-hidden />
      <span>Sync history</span>
    </Link>
  );
}

export function SettingsIndex({
  data,
  groups,
  notice,
}: {
  data: ManagerSettings;
  groups: Group[];
  notice: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const [server, ...modules] = groups;
  const setup = data.setupModules?.[0];
  return (
    <div className="settings-layout settings-index">
      <header className="settings-title">
        <h1>Settings</h1>
        <SyncLink />
      </header>
      {notice}
      <div className="settings-columns">
        <div className="settings-stack">
          <section className="settings-block">
            <h2>{SECTION_NAMES.switches}</h2>
            <ModulesSection data={data} />
            {setup && data.access.administrator && !data.paused && (
              <Link
                to="/setup"
                search={scopedSearch(search, guild)}
                className="button"
              >
                {data.setupModules.length === 1
                  ? `Set up ${MODULE_NAMES[setup]}`
                  : "Continue setup"}
              </Link>
            )}
          </section>
          {server && <Menu data={data} groups={[server]} />}
        </div>
        {modules.length > 0 && <Menu data={data} groups={modules} />}
      </div>
    </div>
  );
}
