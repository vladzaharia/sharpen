import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  factorKeys,
  factors,
  premiumFactor,
} from "../../src/team/coaching/factors";
import type { AdminState } from "../../src/team/coaching/service";
import type { VideoJob, VideoUsage } from "../../src/team/coaching/video-api";
import { PageSheet } from "../apps/page-actions";
import { ApiError, get, workspaceKey } from "../client";
import { QueryFailure } from "../dashboard";
import { useRosterDenial } from "../office-roster";
import { accessRefused } from "../query-client";
import { Button, Empty, Pending, Switch, toast } from "../ui";
import { useMutationPost } from "../use-write";
import styles from "./hone.css?url";
import { HoneUsage } from "./hone-usage";

const path = "/api/team/hone";
const views = { sources: "Ranking sources", usage: "Video usage" };
type View = keyof typeof views;
type Scope = { guild: string; team: string; plus: boolean };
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

/** The team page mounts these actions only for an administrator with effective Hone access. */
export function HoneSettings({
  disabled,
  detail,
  ...scope
}: Scope & {
  disabled: boolean;
  detail: { value?: string; open: (view: View) => void; close: () => void };
}) {
  const view = detail.value;
  return (
    <div className="actions">
      <Button
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => detail.open("sources")}
      >
        {views.sources}
      </Button>
      {scope.plus && (
        <Button
          disabled={disabled}
          aria-haspopup="dialog"
          onClick={() => detail.open("usage")}
        >
          {views.usage}
        </Button>
      )}
      {(view === "sources" || (view === "usage" && scope.plus)) && (
        <SettingsSheet {...scope} view={view} close={detail.close} />
      )}
    </div>
  );
}

function SettingsSheet({
  guild,
  team,
  plus,
  view,
  close,
}: Scope & { view: View; close: () => void }) {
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

  function content() {
    if (query.isError)
      return (
        <QueryFailure
          error={query.error}
          retry={
            accessRefused(query.error) ? undefined : () => void query.refetch()
          }
        />
      );
    if (!data || !query.isFetchedAfterMount) return <Pending />;
    if (!data.hone || data.plus !== plus)
      return (
        <Empty
          action={
            <Button
              onClick={() => {
                close();
                void client.invalidateQueries({
                  queryKey: teamKey,
                  exact: true,
                });
              }}
            >
              Refresh team
            </Button>
          }
        >
          Team access changed.
        </Empty>
      );
    if (view === "usage")
      return (
        <HoneUsage
          usage={data.usage}
          jobs={data.jobs}
          refreshing={query.isFetching}
          refresh={() => void query.refetch()}
        />
      );

    return (
      <section className="hone-sources">
        <h3>SmartMatch</h3>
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
      </section>
    );
  }

  return (
    <PageSheet title={views[view]} busy={write.isPending} onClose={close}>
      <link rel="stylesheet" href={styles} precedence="office-hone" />
      {content()}
    </PageSheet>
  );
}
