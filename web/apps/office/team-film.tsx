import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { FILM_AUTO, HONE_PLUS } from "../../../src/copy";
import { filmAutoCost } from "../../../src/credits/catalog";
import {
  factorKeys,
  factors,
  premiumFactor,
} from "../../../src/team/coaching/factors";
import type { AdminState } from "../../../src/team/coaching/service";
import type {
  VideoJob,
  VideoMeters,
  VideoUsage,
} from "../../../src/team/coaching/video-api";
import { ApiError, appHref, get, workspaceKey } from "../../client";
import { QueryFailure } from "../../dashboard";
import { useRosterDenial } from "../../office-roster";
import { accessRefused } from "../../query-client";
import { stamp } from "../../team/format";
import {
  Button,
  Empty,
  Failure,
  IconButton,
  Notice,
  Pending,
  Switch,
  toast,
} from "../../ui";
import { useMutationPost } from "../../use-write";
import { ExternalLink } from "../../workspace";
import { HoneMark } from "../hone/mark";
import { levels, outcome } from "../hone/video/status";
import { PaneRows } from "./parts/office-pane";

const path = "/api/team/hone";
type Scope = { guild: string; team: string; plus: boolean };
type View = "sources" | "usage";
type Settings = AdminState & {
  guildId: string;
  csrf: string;
  usage?: VideoUsage;
  jobs?: VideoJob[];
};
type Factor = AdminState["disabled"][number];

// Keep hidden choices out of both the controls and the submitted set. The
// server preserves a team's premium choices while Hone+ is off.
export function rankingChoices({ hone, plus, disabled }: AdminState) {
  if (!hone) return [];
  const keys = factorKeys.filter((id) => plus || !premiumFactor(id));
  return keys.map((id) => ({
    id,
    checked: !disabled.includes(id),
    change: (enabled: boolean) =>
      keys.filter((key) => (key === id ? !enabled : disabled.includes(key))),
  }));
}

export function checkedSettings(data: Settings, guild: string, team: string) {
  if (
    data.guildId !== guild ||
    ((data.usage || data.jobs) && data.usage?.teamId !== team)
  )
    throw new ApiError("Team unavailable.", 403);
  return data;
}

/** What the server knows of the team's Hone, read again each time it is opened. */
function useHoneSettings({ guild, team, plus }: Scope, view: View) {
  const client = useQueryClient();
  const denied = useRosterDenial(guild, "team");
  const teamKey = [...workspaceKey(guild), "team", team];
  const queryKey = [...teamKey, "hone", plus];
  const feedback = `${guild}:ranking:${team}`;
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      checkedSettings(
        await get<Settings>(path, { guild, values: { team }, signal }),
        guild,
        team,
      ),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: ({ state }) =>
      view === "usage" &&
      !state.error &&
      state.data?.jobs?.some(
        ({ state }) => state === "reserved" || state === "running",
      )
        ? 15_000
        : false,
  });
  const data = query.data;
  const send = useMutationPost(path, guild, data?.csrf ?? "");
  const write = useMutation({
    mutationKey: queryKey,
    gcTime: 0,
    mutationFn: async ({
      id,
      revision,
      disabled,
    }: {
      id: Factor;
      revision: number;
      disabled: Factor[];
    }) =>
      checkedSettings(
        await send<Settings>(
          { team, action: "preferences", revision, disabled },
          id,
          feedback,
        ),
        guild,
        team,
      ),
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<Settings>(queryKey, (current) =>
        !current || current.revision > saved.revision ? current : saved,
      );
      void client.invalidateQueries({ queryKey: teamKey, exact: true });
    },
    onError: async (error) => {
      if (denied(error)) return;
      toast(
        error instanceof ApiError
          ? error.message
          : "Couldn’t save ranking sources.",
        "error",
        feedback,
      );
      await query.refetch();
    },
  });
  const refresh = () =>
    void client.invalidateQueries({ queryKey: teamKey, exact: true });
  /** What stands in place of the settings, until they can be shown. */
  const waiting: ReactNode = query.isError ? (
    <QueryFailure
      error={query.error}
      retry={
        accessRefused(query.error) ? undefined : () => void query.refetch()
      }
    />
  ) : !data || !query.isFetchedAfterMount ? (
    <Pending />
  ) : null;
  const changed = data && !waiting && (!data.hone || data.plus !== plus);
  return { data, query, write, waiting, changed, refresh, client, queryKey };
}

function AccessChanged({ refresh }: { refresh: () => void }) {
  return (
    <Empty action={<Button onClick={refresh}>Refresh team</Button>}>
      Team access changed
    </Empty>
  );
}

/** What the lines are ranked by. */
export function RankingSources({
  close,
  ...scope
}: Scope & { close: () => void }) {
  const { data, write, waiting, changed, refresh, client, queryKey } =
    useHoneSettings(scope, "sources");
  if (waiting || !data) return waiting;
  if (changed)
    return (
      <AccessChanged
        refresh={() => {
          close();
          refresh();
        }}
      />
    );
  return (
    <div className="office-team__lineups">
      {rankingChoices(data).map(({ id, checked, change }) => (
        <Switch
          key={id}
          label={factors[id]}
          checked={checked}
          pending={write.isPending && write.variables.id === id}
          disabled={write.isPending && write.variables.id !== id}
          onCheckedChange={(enabled) => {
            // Two switches can fire before the pending render reaches the DOM.
            if (client.isMutating({ mutationKey: queryKey })) return;
            write.mutate({
              id,
              revision: data.revision,
              disabled: change(enabled),
            });
          }}
        />
      ))}
    </div>
  );
}

/** The Hone+ mark, for what only Hone+ has. */
export const PlusMark = () => (
  <span className="office-team__plus">
    <HoneMark plus size={20} />
  </span>
);

/** Hone+ of one team: its switch, and while it is on what came in and what it used. */
export function HonePlus({
  guild,
  team,
  on,
  film,
  busy,
  blocked,
  change,
  changeFilm,
}: {
  guild: string;
  team: string;
  on: boolean;
  busy: boolean;
  blocked: boolean;
  change: (on: boolean) => void;
  film: boolean;
  changeFilm: (on: boolean) => void;
}) {
  return (
    <div className="office-team__lineups">
      <Switch
        label={HONE_PLUS}
        checked={on}
        disabled={busy || blocked}
        onCheckedChange={change}
      />
      {on && (
        <div className="office-team__auto">
          <Switch
            label={FILM_AUTO}
            checked={film}
            disabled={busy || blocked}
            onCheckedChange={changeFilm}
          />
          <small>{filmAutoCost()}</small>
        </div>
      )}
      <ExternalLink href={appHref("/docs/hone+/manager")}>
        Hone+ guide
      </ExternalLink>
      {on && !blocked && <Film guild={guild} team={team} />}
    </div>
  );
}

function Film(scope: Omit<Scope, "plus">) {
  const { data, query, waiting, changed, refresh } = useHoneSettings(
    { ...scope, plus: true },
    "usage",
  );
  if (waiting || !data) return waiting;
  if (changed) return <AccessChanged refresh={refresh} />;
  return (
    <HoneUsage
      usage={data.usage}
      jobs={data.jobs}
      refreshing={query.isFetching}
      refresh={() => void query.refetch()}
    />
  );
}

const month = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function Used({ usage }: { usage: VideoUsage }) {
  const { enabled, upload, livebarn, used } = usage;
  const sources = [upload && "Uploads", livebarn && "LiveBarn"]
    .filter(Boolean)
    .join(" and ");
  const amount = (key: keyof VideoMeters, unit = " min") =>
    used[key].toLocaleString("en-US") + unit;
  const rows = [
    ["Video", amount("footageMinutes")],
    ["Recording", amount("downloadMinutes")],
    ["Recording blocks", amount("downloads", "")],
    ...(enabled && sources ? [["Comes from", sources]] : []),
  ];
  return (
    <>
      {!enabled ? (
        <Notice tone="warning">
          <TriangleAlert size={18} aria-hidden />
          Video analysis is off
        </Notice>
      ) : (
        !sources && (
          <Notice tone="warning">
            <TriangleAlert size={18} aria-hidden />
            No video sources available
          </Notice>
        )
      )}
      <dl className="office-team__used">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function HoneUsage({
  usage,
  jobs,
  refreshing,
  refresh,
}: {
  usage?: VideoUsage;
  jobs?: VideoJob[];
  refreshing: boolean;
  refresh: () => void;
}) {
  return (
    <div className="office-team__film">
      {usage && jobs && (
        <section>
          <h3>Came in</h3>
          {jobs.length ? (
            <PaneRows
              label="Came in"
              rows={jobs
                .toSorted((a, b) => b.created - a.created)
                .slice(0, 8)
                .map((job) => ({
                  key: job.id,
                  name: levels[job.level],
                  under: [`${stamp(job.created)} PT`],
                  end: outcome(job.state),
                }))}
            />
          ) : (
            <Empty>No analysis yet</Empty>
          )}
        </section>
      )}
      <section>
        <header>
          <h3>Video usage</h3>
          {usage && (
            <span>
              {month.format(new Date(`${usage.month}-01T00:00Z`))} · PT
            </span>
          )}
          {usage && (
            <IconButton
              label="Refresh"
              variant="quiet"
              disabled={refreshing}
              onClick={refresh}
            >
              <RotateCw size={16} aria-hidden />
            </IconButton>
          )}
        </header>
        {usage ? (
          <Used usage={usage} />
        ) : (
          <Failure
            error={new Error("Monthly usage unavailable")}
            retry={refresh}
          />
        )}
      </section>
    </div>
  );
}
