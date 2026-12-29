import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { refusalWords } from "../../../packages/ui/src/states";
import { couldntLoad, FILM_AUTO, HONE_PLUS } from "../../../src/copy";
import { awayZone } from "../../../src/core/game-clock";
import {
  features,
  filmAutoCost,
  type TeamCredits,
} from "../../../src/credits/catalog";
import {
  factorKeys,
  factors,
  premiumFactor,
} from "../../../src/team/coaching/factors";
import type { AdminState } from "../../../src/team/coaching/service";
import type {
  VideoJob,
  VideoUsage,
} from "../../../src/team/coaching/video-api";
import { outcome as resultLabel } from "../../../src/team/coaching/video-status";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, appHref, get, workspaceKey } from "../../client";
import { useRosterDenial } from "../../office-roster";
import { accessRefused } from "../../query-client";
import { stamp } from "../../team/format";
import {
  Badge,
  Button,
  Empty,
  Failure,
  IconButton,
  Notice,
  Switch,
  toast,
} from "../../ui";
import { useMutationPost } from "../../use-write";
import { ExternalLink } from "../../workspace";
import { resetDay, runsLow, tankOf } from "../hone/credit-view";
import { HoneMark } from "../hone/mark";
import { TankBar } from "../hone/tank";
import { levels, outcome } from "../hone/video/status";
import { PaneRows } from "./parts/office-pane";
import { FailedRead, LoadingRows } from "./states";

const path = "/api/team/hone";
type Scope = { guild: string; team: string; plus: boolean };
type View = "sources" | "usage";
type Settings = AdminState & {
  guildId: string;
  csrf: string;
  usage?: VideoUsage;
  credits?: TeamCredits;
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
      toast(refusalWords(error), "error", feedback);
      await query.refetch();
    },
  });
  const refresh = () =>
    void client.invalidateQueries({ queryKey: teamKey, exact: true });
  /** What stands in place of the settings, until they can be shown. */
  const waiting: ReactNode = query.isError ? (
    <FailedRead
      what="Hone+"
      error={query.error}
      retry={
        accessRefused(query.error) ? undefined : () => void query.refetch()
      }
    />
  ) : !data || !query.isFetchedAfterMount ? (
    <LoadingRows what="Hone+" />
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
      <ExternalLink href={appHref("/docs/hone+#turn-it-on")}>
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
      credits={data.credits}
      jobs={data.jobs}
      refreshing={query.isFetching}
      refresh={() => void query.refetch()}
    />
  );
}

function Used({ usage }: { usage: VideoUsage }) {
  const { enabled, livebarn, used, scouting } = usage;
  const rows = [
    ["Film", `${used.footageMinutes.toLocaleString("en-US")} min`],
    ...(scouting
      ? [
          [
            "Scouting",
            `${scouting.games} ${scouting.games === 1 ? "game" : "games"}, ${scouting.minutes.toLocaleString("en-US")} of ${scouting.limit.toLocaleString("en-US")} min`,
          ],
        ]
      : []),
    ...(enabled
      ? [["Comes from", livebarn ? "Uploads and LiveBarn" : "Uploads"]]
      : []),
  ];
  return (
    <>
      {!enabled && (
        <Notice tone="warning">
          <TriangleAlert size={18} aria-hidden />
          Video analysis is off
        </Notice>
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

/** What the team's purse holds, and what this month's credits went on. */
function Purse({ credits: { balance, kinds } }: { credits: TeamCredits }) {
  const tank = tankOf(balance);
  return (
    <>
      <p className="office-team__credits">
        <b>{tank.total.toLocaleString("en-US")}</b> left
        {runsLow(tank) && (
          <Badge tone={tank.total > 0 ? "warning" : "error"}>
            {tank.total > 0 ? "Low" : "Empty"}
          </Badge>
        )}
      </p>
      {(kinds.length > 0 || tank.held > 0) && <TankBar tank={tank} />}
      {kinds.length > 0 && (
        <dl className="office-team__used">
          {kinds.map(({ feature, used, count }) => (
            <div key={feature}>
              <dt>
                {features[feature].name}
                {["game", "scrimmage", "basic", "deep"].includes(feature) && (
                  <small>
                    {count} {count === 1 ? "game" : "games"}
                  </small>
                )}
              </dt>
              <dd>{used.toLocaleString("en-US")}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

/** A game by its name and its own time. */
function cameIn(job: VideoJob) {
  const now = Date.now() / 1000;
  const zone = awayZone(
    job.startsAt,
    DEFAULT_TIMEZONE,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  return {
    key: job.id,
    name: job.gameId && job.title ? job.title : levels[job.level],
    under: [`${stamp(job.startsAt, now)}${zone ? ` ${zone}` : ""}`],
    // Only what needs an answer or failed stands out.
    end: job.state === "complete" ? resultLabel(job.state, job) : outcome(job),
  };
}

export function HoneUsage({
  usage,
  credits,
  jobs,
  refreshing,
  refresh,
}: {
  usage?: VideoUsage;
  credits?: TeamCredits;
  jobs?: VideoJob[];
  refreshing: boolean;
  refresh: () => void;
}) {
  return (
    <div className="office-team__film">
      <section>
        <header>
          <h3>Team credits</h3>
          {credits && credits.balance.included > 0 && (
            <span>Resets {resetDay(credits.balance.month)}</span>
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
        {usage && credits ? (
          <>
            <Purse credits={credits} />
            <Used usage={usage} />
          </>
        ) : (
          <Failure error={couldntLoad("credits")} retry={refresh} />
        )}
      </section>
      {usage && jobs && (
        <section>
          <h3>Came in</h3>
          {jobs.length ? (
            <PaneRows
              label="Came in"
              rows={jobs
                .toSorted((a, b) => b.created - a.created)
                .slice(0, 8)
                .map(cameIn)}
            />
          ) : (
            <Empty>No analysis yet</Empty>
          )}
        </section>
      )}
    </div>
  );
}
