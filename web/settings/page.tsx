import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { ChevronDown, History } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  LEAGUE_PANEL,
  MODULE_NAMES,
  SECTION_NAMES,
  SETTING_GROUP_NAMES,
  SETTINGS_SERVER,
  UNKNOWN_CHANNEL,
} from "../../src/copy";
import { OFFERS_LIVE } from "../../src/core/offers";
import {
  type GroupId,
  isSectionId,
  SECTION_REGISTRY,
  SECTIONS,
  type SectionDescriptor,
  type SectionId,
  valueAt,
  viewableFields,
} from "../../src/core/sections";
import type { ManagerSettings } from "../client";
import { SettingsReadContent } from "../dashboard";
import { Button, Empty, PageHeading, Panel, Sheet } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { ownOf, type PageData } from "./data";
import { LeagueOffNotice, ServicePanel } from "./extras";
import { LeagueSourceRead, leagueSourcesQuery } from "./league-source";
import { ModulesSection } from "./modules";
import { SettingsForm } from "./panel";
import { RulebookControls } from "./rulebooks";

/** The sections this person may open, in menu order: those with a field they may see while its module is on. Offers is held back until it ships. */
const openSections = (data: PageData) => {
  const viewable = new Set(
    viewableFields(data.access, data).map((v) => v.section),
  );
  return SECTIONS.filter(
    (section) =>
      viewable.has(section.id) && (section.id !== "offers" || OFFERS_LIVE),
  );
};
/** The menu group that names a section's owner: the server, or the module it belongs to. */
const groupName = (owner: SectionDescriptor["owner"]) =>
  owner === "core"
    ? SETTINGS_SERVER
    : MODULE_NAMES[owner === "offers" ? "sharpening" : owner];

type Entry = {
  to: "/settings" | "/settings/$section";
  id?: SectionId;
  label: string;
};
type Menu = { heading: string; entries: Entry[] }[];
/** Cross-module settings first, then one group per module, Teams before Sharpening. */
function menuOf(data: PageData): Menu {
  const menu: Menu = [];
  const group = (heading: string) => {
    const found = menu.find((item) => item.heading === heading);
    if (found) return found;
    const created = { heading, entries: [] };
    menu.push(created);
    return created;
  };
  if (data.scope === "manager")
    group(SETTINGS_SERVER).entries.push({
      to: "/settings",
      label: SECTION_NAMES.switches,
    });
  for (const section of openSections(data))
    group(groupName(section.owner)).entries.push({
      to: "/settings/$section",
      id: section.id,
      label: SECTION_NAMES[section.id],
    });
  return menu;
}

function Menu({
  data,
  active,
  onChoose,
}: {
  data: PageData;
  active?: SectionId;
  onChoose?: () => void;
}) {
  const { guild } = useWorkspace();
  const search = scopedSearch(useSearch({ strict: false }), guild);
  return (
    <nav className="settings-menu" aria-label="Settings">
      {menuOf(data).map(({ heading, entries }) => (
        <div className="nav-group" key={heading}>
          {!entries.some((entry) => entry.label === heading) && (
            <p className="nav-heading" aria-hidden>
              {heading}
            </p>
          )}
          <ul aria-label={heading}>
            {entries.map((entry) => (
              <li key={entry.label}>
                <Link
                  className="nav-link"
                  data-tour={
                    entry.id === "sharpening"
                      ? "settings-sharpening"
                      : entry.id === "teams"
                        ? "settings-teams"
                        : undefined
                  }
                  onClick={onChoose}
                  to={entry.to}
                  params={entry.id ? { section: entry.id } : undefined}
                  search={search}
                  activeOptions={{ exact: true }}
                  aria-current={
                    entry.id
                      ? entry.id === active
                        ? "page"
                        : undefined
                      : active === undefined
                        ? "page"
                        : undefined
                  }
                >
                  {entry.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** A person who cannot open Modules goes to the first section they can open. */
function FirstSection({ data }: { data: PageData }) {
  const { guild } = useWorkspace();
  const search = scopedSearch(useSearch({ strict: false }), guild);
  const navigate = useNavigate();
  const first = openSections(data)[0]?.id;
  const sent = useRef(false);
  useEffect(() => {
    if (!first || sent.current) return;
    sent.current = true;
    void navigate({
      to: "/settings/$section",
      params: { section: first },
      search,
      replace: true,
    });
  }, [first, navigate, search]);
  return first ? null : (
    <Shell data={data} title={SECTION_NAMES.switches}>
      <Empty>Nothing to change here</Empty>
    </Shell>
  );
}

function Shell({
  data,
  active,
  title,
  children,
}: {
  data: PageData;
  active?: SectionId;
  title: string;
  children: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = scopedSearch(useSearch({ strict: false }), guild);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const menu = (
    <Menu data={data} active={active} onChoose={open ? close : undefined} />
  );
  return (
    <div
      className={`settings-layout${active ? " settings-layout--section" : ""}`}
    >
      <div className="settings-main">
        <PageHeading title={title}>
          {active && (
            <Button
              className="settings-sections"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen(true)}
            >
              Sections <ChevronDown size={16} aria-hidden />
            </Button>
          )}
          {data.scope === "manager" &&
            (active === "teams" || active === "ice-times") && (
              <Link
                to="/sync-history"
                search={search}
                className="button button--quiet"
              >
                <History size={16} aria-hidden /> Sync history
              </Link>
            )}
        </PageHeading>
        {children}
      </div>
      {open ? (
        <Sheet title="Settings" onClose={close} className="settings-picker">
          {menu}
        </Sheet>
      ) : (
        menu
      )}
    </div>
  );
}

/** `/settings`: the module switches, and on a phone the list of sections. */
export function SettingsOverview() {
  return (
    <SettingsReadContent>
      {(data) =>
        data.scope === "manager" ? (
          <Shell data={data} title={SECTION_NAMES.switches}>
            <ModulesSection data={data as ManagerSettings} />
          </Shell>
        ) : (
          <FirstSection data={data} />
        )
      }
    </SettingsReadContent>
  );
}

/** `/settings/$section`: every group of the section as one panel, drawn from the declared fields. */
export function SettingsSection() {
  const { section } = useParams({ strict: false }) as { section?: string };
  return (
    <SettingsReadContent>
      {(data) => <SectionPage data={data} id={section} />}
    </SettingsReadContent>
  );
}

/** What a section's store says people receive, one line each, with Discord's channel mentions as names. */
function Receives({ data, id }: { data: PageData; id: SectionId }) {
  const lines = ownOf(data)[id]?.receives;
  if (!Array.isArray(lines) || !lines.length) return null;
  const named = (line: string) =>
    line.replace(
      /<#(\d+)>/g,
      (_, channel: string) =>
        `#${data.channels.find((item) => item.id === channel)?.name ?? UNKNOWN_CHANNEL}`,
    );
  return (
    <div className="stack muted">
      {lines.map((line) => (
        <p key={String(line)}>{named(String(line))}</p>
      ))}
    </div>
  );
}

function SectionPage({ data, id }: { data: PageData; id?: string }) {
  const { guild } = useWorkspace();
  // The Fetch row has a choice to make only while a team follows a league that can be read in two scopes.
  const leagues = useQuery({
    ...leagueSourcesQuery(guild),
    enabled: id === "teams" && data.access.manager,
  });
  const section =
    isSectionId(id) && openSections(data).find((item) => item.id === id);
  if (!section)
    return (
      <Shell data={data} title="Page not found">
        <Empty>This settings page does not exist.</Empty>
      </Shell>
    );
  const visible = viewableFields(data.access, data)
    .filter((item) => item.section === section.id)
    .map((item) => item.field)
    .filter((field) => field.id !== "fetchScope" || leagues.data?.scoped);
  const groups = [...new Set(visible.map((field) => field.group))] as GroupId[];
  const channels = data.channels;
  // The service panel goes where the panel channel says, else where Announcements go.
  const panelChannel = [
    valueAt(data.settings, "sharpening.panelChannelId"),
    valueAt(data.settings, "announcementChannelId"),
  ].find((id) => typeof id === "string" && id) as string | undefined;
  const pool =
    section.id === "sharpening" &&
    data.scope === "manager" &&
    !data.equipment.exclusive;
  return (
    <Shell data={data} active={section.id} title={SECTION_NAMES[section.id]}>
      {section.id === "teams" && data.access.manager && (
        <Panel title={LEAGUE_PANEL}>
          <LeagueSourceRead />
        </Panel>
      )}
      {section.id === "teams" &&
        data.access.manager &&
        leagues.data?.rulebooks && (
          <RulebookControls
            data={leagues.data.rulebooks}
            csrf={leagues.data.csrf}
            administrator={data.access.administrator}
          />
        )}
      <Panel title={section.id === "teams" ? "Team defaults" : undefined}>
        <SettingsForm
          data={data}
          section={SECTION_REGISTRY[section.id]}
          title={SECTION_NAMES[section.id]}
          withPool={pool}
          groups={groups.map((group) => ({
            id: group,
            title: SETTING_GROUP_NAMES[group],
            fields: visible.filter((field) => field.group === group),
            actions:
              group === "announcements" &&
              data.access.manager &&
              data.access.sharpener ? (
                <ServicePanel
                  data={data}
                  channels={channels}
                  channelId={panelChannel ?? ""}
                  part="button"
                />
              ) : undefined,
            below:
              group === "announcements" ? (
                <ServicePanel
                  data={data}
                  channels={channels}
                  channelId={panelChannel ?? ""}
                  part="list"
                />
              ) : group === "teams" ? (
                <LeagueOffNotice />
              ) : group === groups.at(-1) ? (
                <Receives data={data} id={section.id} />
              ) : undefined,
          }))}
        />
      </Panel>
    </Shell>
  );
}
