import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Button, Empty, Fault } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { MODULE_NAMES, SERVER_PAUSED } from "../../../src/copy";
import {
  MODULE_IDS,
  type ModuleId,
  moduleOn,
} from "../../../src/core/module-registry";
import {
  type ManagerSettings,
  settingsQuery,
  workspaceKey,
} from "../../client";
import { QueryContent } from "../../dashboard";
import { Onward } from "../../onward";
import type { PageData } from "../../settings/data";
import { signFor } from "../../shell/meanings";
import { Missing } from "../../shell/missing";
import { Place } from "../../shell/place";
import { Lost } from "../../shell/save-bar";
import { PlaceSign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import { keptOn } from "./form-kept";
import { MessagesPage } from "./messages";
import { useModuleSwitch } from "./module-switch";
import { signOf } from "./places";
import { RolesPage } from "./roles";
import { RulebooksPage } from "./rulebooks";
import css from "./settings.css?url";
import {
  type Entry,
  IndexLoading,
  moduleOf,
  SettingsIndex,
  settingsMenu,
} from "./settings-index";
import { SectionContent } from "./settings-section";
import { useSettingsTours } from "./settings-tours";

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
  return <Settings />;
}

export function SettingsSection() {
  const { section } = useParams({ strict: false }) as { section?: string };
  return <Settings id={section} />;
}

/** The entry an address names; a section alone means its first part. */
const entryOf = (
  groups: ReturnType<typeof settingsMenu>,
  id?: string,
  part?: string,
) => {
  const found = groups.flatMap(({ heading, entries }) =>
    entries
      .filter((entry) => entry.section === id)
      .map((entry) => ({ entry, module: moduleOf(heading) })),
  );
  return found.find(({ entry }) => entry.part === part) ?? found[0];
};

/** One settings page: its name on the band and its body under it. */
function Sheet({ entry, children }: { entry?: Entry; children: ReactNode }) {
  const title = entry?.label ?? "Settings";
  const sign = (entry && signOf(entry)) ?? signFor("settings");
  return (
    <Place
      id={`office-settings-${entry?.section ?? "all"}-${entry?.part ?? ""}`}
      title={title}
      paint="snow"
      low
      sign={<PlaceSign sign={sign} name={title} />}
      wide
    >
      <Styles href={css} />
      {children}
    </Place>
  );
}

function FormLoading() {
  return (
    <div className="office-settings--loading" role="status">
      <span className="sr-only">Loading settings</span>
      <div className="office-settings__wait" aria-hidden>
        {[0, 1, 2, 3].map((row) => (
          <div key={row}>
            <i />
            <i />
          </div>
        ))}
      </div>
    </div>
  );
}

function Settings({ id }: { id?: string }) {
  const who = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useQuery(settingsQuery(who.guild));
  const guess = entryOf(
    settingsMenu({
      access: {
        administrator: who.administrator,
        manager: who.manager,
        organizer: who.scheduler,
        sharpener: who.operator,
      } as PageData["access"],
      enabledModules: who.enabledModules as ModuleId[],
    }),
    id,
    search.part,
  )?.entry;
  if (query.data === undefined || (query.isError && !query.data))
    return (
      <Sheet entry={guess}>
        {query.isPending ? (
          id ? (
            <FormLoading />
          ) : (
            <IndexLoading />
          )
        ) : (
          <QueryContent query={query}>{() => null}</QueryContent>
        )}
      </Sheet>
    );
  return <SettingsPage read={query.data} id={id} query={query} guess={guess} />;
}

function SettingsPage({
  read,
  id,
  query,
  guess,
}: {
  read: PageData;
  id?: string;
  query: Parameters<typeof QueryContent>[0]["query"];
  guess?: Entry;
}) {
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
  const sheet = (body: ReactNode, entry?: Entry) => (
    <Sheet entry={entry}>
      <QueryContent part query={query}>
        {() => body}
      </QueryContent>
    </Sheet>
  );
  if (
    read.scope === "manager"
      ? !who.manager || !read.access.manager
      : !who.operator || !read.access.sharpener
  )
    return sheet(
      <Empty action={<Button onClick={refresh}>Refresh</Button>}>
        Settings access changed
      </Empty>,
      guess,
    );
  const manager =
    read.scope === "manager"
      ? { ...read, access, roles: read.roles ?? [] }
      : undefined;
  const groups = settingsMenu(data);
  const notice = data.paused && (
    <ul className="office-settings__notices">
      <Fault
        sign={<TriangleAlert />}
        name={SERVER_PAUSED}
        since={id ? "Most settings still save" : undefined}
        action={<Button onClick={refresh}>Refresh</Button>}
      />
    </ul>
  );
  if (!id && manager)
    return sheet(
      <SettingsIndex data={manager} groups={groups} notice={notice} />,
    );
  if (
    data.scope === "posts" &&
    moduleOn(data, "sharpening") &&
    (!id ||
      id === "time" ||
      id === "channels" ||
      (id === "sharpening" && search.part !== "posts"))
  )
    return <OpenPosts />;
  const active = entryOf(groups, id, search.part)?.entry;
  if (!active) {
    const off =
      manager &&
      entryOf(
        settingsMenu({ ...data, enabledModules: MODULE_IDS }),
        id,
        search.part,
      );
    return off?.module && !data.enabledModules.includes(off.module) ? (
      sheet(
        <ModuleOff data={manager as ManagerSettings} id={off.module} />,
        off.entry,
      )
    ) : (
      <Missing action={<Onward staff className="er__btn" />} />
    );
  }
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
  return sheet(
    <>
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
    </>,
    active,
  );
}

function Elsewhere({ manager, data }: { manager: boolean; data: PageData }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  if (manager)
    return (
      <Link
        to="/settings"
        search={scopedSearch(search, guild)}
        className={buttonClass({})}
      >
        Settings
      </Link>
    );
  if (!moduleOn(data, "sharpening")) return null;
  return (
    <Link
      to="/settings/$section"
      params={{ section: "sharpening" }}
      search={scopedSearch(search, guild, { part: "posts" })}
      className={buttonClass({})}
    >
      Session posts
    </Link>
  );
}

/** A page of a module that is off, or went off while somebody was typing. */
function ModuleOff({ data, id }: { data: ManagerSettings; id: ModuleId }) {
  const modules = useModuleSwitch(data);
  const lost = keptOn(useLocation());
  const name = MODULE_NAMES[id];
  const broken = id === "team" && data.teamModule.broken;
  return (
    <section className="office-settings__off">
      <h2>
        {broken
          ? `${name} are unavailable`
          : `${name} ${id === "sharpening" ? "is" : "are"} off`}
      </h2>
      <Lost diffs={lost?.diffs ?? []} />
      <div className="office-settings__off-do">
        <Elsewhere manager data={data} />
        {modules.canSwitch && !broken && (
          <Button
            variant="primary"
            disabled={modules.disabled(id)}
            onClick={() => modules.ask(id, true)}
          >
            Turn on {name}
          </Button>
        )}
      </div>
      {modules.dialog}
    </section>
  );
}
