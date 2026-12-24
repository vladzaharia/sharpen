import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type Agenda,
  type DeviceApp,
  deviceKey,
  deviceScope,
  type Snapshot,
} from "../../../src/mobile/model";
import {
  type Preferences,
  planned,
  preferenceKey,
  readPreferences,
} from "../../../src/mobile/planner";
import { ApiError, get, workspaceKey } from "../../client";
import { read as serverRead } from "../../offline/read";
import { accessRefused } from "../../query-client";
import { mayPass } from "../../refusals";
import { sharpeningQuery } from "../player/api";
import { keepAgenda } from "../player/keep";
import { skatePairs, subscribeSkates } from "../player/skate-log";
import {
  availableInApp,
  clearDevice,
  type Feature,
  installed,
  type Reply,
  send,
} from "./bridge";
import { clearFor } from "./clear-for";
import { DeviceContext, type Options } from "./phone-state";
import { refreshAgenda } from "./refresh";
import { keepNames } from "./trip-names";
import { noteOn } from "./was-on";

export { type Phone, usePhone } from "./phone-state";

type Viewer = {
  app: DeviceApp;
  guild: string;
  actor: string;
  native: boolean;
  onDemand: boolean;
  /** Nothing here uses the phone's plan. */
  off: boolean;
  children: ReactNode;
};
function read(key: string, app: DeviceApp) {
  try {
    return readPreferences(localStorage.getItem(key), app);
  } catch {
    return readPreferences(null, app);
  }
}

function Schedule({
  app,
  guild,
  actor,
  native,
  onDemand,
  off,
  children,
}: Viewer) {
  // A browser can plan trips without granting phone access. Read the
  // personal schedule only when a trip tool is opened.
  const [requested, setRequested] = useState(false);
  const enabled = !off && (!onDemand || requested);
  const scope = useMemo(() => deviceScope(guild, actor), [guild, actor]);
  const key = preferenceKey(app, scope);
  const client = useQueryClient();
  const [settings, setSettings] = useState(() => read(key, app));
  const [status, setStatus] = useState<Reply>();
  const [sync, setSync] = useState<{ snapshot: Snapshot; accepted: boolean }>();
  const queryKey = useMemo(
    () => [...workspaceKey(guild), app, "device", scope],
    [guild, app, scope],
  );
  // When the server last answered on this page. A plan from the phone's own copy leaves parts out.
  const answered = useRef<number>(undefined);
  const query = useQuery({
    ...serverRead({
      // The captain's agenda names a roster; only the player's own stays.
      keep: app === "player" ? keepAgenda : "never",
      queryKey,
      queryFn: async ({ signal }) => {
        const data = await get<Agenda>(`/api/${app}/device`, { guild, signal });
        if (data.scope !== scope || data.guild !== guild || data.app !== app)
          throw new ApiError(
            "Access changed.",
            403,
            undefined,
            undefined,
            "not-yours",
          );
        answered.current = data.at;
        return data;
      },
    }),
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: native ? 5 * 60_000 : false,
  });
  const denied = accessRefused(query.error);
  const clear = clearFor(query.error, scope);
  const lost = !!clear;
  const revoked = clear?.revoked;
  useEffect(() => {
    if (lost && native) void clearDevice({ revoked, scope });
  }, [lost, native, revoked, scope]);
  const agenda =
    !denied && query.isFetchedAfterMount && query.data?.scope === scope
      ? query.data
      : undefined;
  // The phone app holds the whole plan already and keeps it.
  const copied = !!agenda && agenda.at !== answered.current;
  const [skates, setSkates] = useState<Snapshot["skates"]>();
  // The phone counts from the shop's sharpenings, as My skates does.
  const shop = useQuery({
    ...sharpeningQuery(guild),
    enabled: native && app === "player",
  });
  const cuts =
    shop.data?.guildId === guild && shop.data.viewer?.discordId === actor
      ? shop.data
      : undefined;
  const counted = !shop.isPending;
  useEffect(() => {
    if (!native || app !== "player" || !counted) return;
    const read = () =>
      setSkates(
        skatePairs(guild, actor, cuts)
          .slice(0, 12)
          .map(({ dueKey, ...pair }) => ({
            ...pair,
            ...(dueKey && { dueKey: deviceKey(dueKey) }),
          })),
      );
    read();
    return subscribeSkates(read);
  }, [native, app, guild, actor, counted, cuts]);
  const snapshot = useMemo(
    () => agenda && { ...planned(agenda, settings), ...(skates && { skates }) },
    [agenda, settings, skates],
  );
  useEffect(() => {
    if (agenda) keepNames(scope, agenda.entries, Date.now());
  }, [scope, agenda]);
  useEffect(() => {
    if (native && agenda && status) noteOn(scope, status, Date.now());
  }, [native, scope, agenda, status]);
  const sequence = useRef(0);
  useEffect(() => {
    if (!native || !snapshot || copied || query.isError || query.isPaused)
      return;
    // The watch can finish pairing or installing after the first snapshot.
    // A native event carries no data. Ask the same bridge for current features.
    function syncDevice() {
      if (!snapshot) return;
      const request = ++sequence.current;
      void send({ action: "sync", snapshot }).then((result) => {
        if (sequence.current !== request) return;
        setStatus(result);
        // A protected calendar event can block a single edit. The phone may
        // still have accepted this exact snapshot for alerts and other actions.
        setSync({ snapshot, accepted: result.ok || result.accepted === true });
      });
    }
    syncDevice();
    window.addEventListener("sharpenwatchchange", syncDevice);
    return () => {
      window.removeEventListener("sharpenwatchchange", syncDevice);
      sequence.current++;
    };
  }, [native, snapshot, copied, query.isError, query.isPaused]);
  // The same mutation may invalidate several page reads. Refresh the agenda once,
  // after the write succeeds, even when the current page keeps its own cache.
  useEffect(() => {
    if (!native) return;
    let active: number | undefined;
    const release = client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      window.clearTimeout(active);
      active = window.setTimeout(
        () => void refreshAgenda(client, queryKey),
        250,
      );
    });
    return () => {
      window.clearTimeout(active);
      release();
    };
  }, [native, client, queryKey]);

  const refresh = useCallback(() => {
    if (enabled) void refreshAgenda(client, queryKey);
    else setRequested(true);
  }, [client, queryKey, enabled]);
  const request = useCallback(
    async (action: Feature, options: Options): Promise<Reply> => {
      if (!availableInApp(app, action))
        return { ok: false, error: "unsupported" };
      if (!native || !snapshot || denied)
        return { ok: false, error: "unavailable" };
      const result = await send({ action, scope, ...options });
      if (
        action === "calendar" ||
        action === "alerts" ||
        action === "background" ||
        action === "search" ||
        action === "wake" ||
        action === "reminders" ||
        action === "follow"
      ) {
        // Only a sync reply describes the health of the current snapshot.
        // A permission denial belongs to the action that requested it.
        if (result.ok || result.features || result.calendar !== undefined)
          setStatus((previous) => ({
            ok: true,
            ...previous,
            reminders: result.reminders ?? previous?.reminders,
            alarms: result.alarms ?? previous?.alarms,
            calendar: result.calendar ?? previous?.calendar,
            alerts: result.alerts ?? previous?.alerts,
            background: result.background ?? previous?.background,
            search: result.search ?? previous?.search,
            features: result.features ?? previous?.features,
            following:
              action === "follow"
                ? (result.following ??
                  (result.ok && options.enabled ? options.plan : undefined))
                : previous?.following,
          }));
      }
      return result;
    },
    [app, scope, native, snapshot, denied],
  );

  const save = (value: Preferences) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      return false;
    }
    setSettings(value);
    return true;
  };
  const supports = (feature: Feature) =>
    availableInApp(app, feature) && !!status?.features?.includes(feature);
  const phone = {
    native,
    settings,
    save,
    status,
    agenda,
    snapshot,
    supports,
    request,
    refresh,
    // Editing a trip changes the plan without changing the server timestamp.
    checkedAt:
      sync?.snapshot === snapshot && sync?.accepted ? snapshot?.at : undefined,
    syncing:
      !!snapshot &&
      native &&
      sync?.snapshot !== snapshot &&
      !copied &&
      !query.isError &&
      !query.isPaused,
    loading:
      !enabled ||
      query.isLoading ||
      (!!snapshot && native && !copied && !status),
    refreshing: query.isFetching,
    failed: query.isPaused || query.isError,
    unavailable: denied
      ? query.error instanceof ApiError &&
        (query.error.code === "rally-seat" || mayPass(query.error))
        ? query.error.message
        : "Personal plans are unavailable for this account."
      : undefined,
  };
  return (
    <DeviceContext.Provider value={off ? null : phone}>
      {children}
    </DeviceContext.Provider>
  );
}

export function DeviceScope({
  app,
  actor,
  guild,
  link,
  preferences,
  children,
}: {
  app?: DeviceApp;
  actor: string;
  guild: string;
  link: boolean;
  preferences: boolean;
  children: ReactNode;
}) {
  const native = !!app && installed(app);
  const prior = useRef("");
  useEffect(() => {
    const current = native && app ? deviceScope(guild, actor) : "";
    if (native && prior.current && prior.current !== current)
      void clearDevice();
    prior.current = current;
  }, [guild, actor, native, app]);
  if (!app) return <>{children}</>;
  // Always the same element, or the page and what stands beside it would be mounted anew.
  return (
    <Schedule
      key={`${actor}:${guild}:${app}`}
      app={app}
      guild={guild}
      actor={actor}
      native={native}
      onDemand={!native && !link}
      off={!native && !link && !preferences}
    >
      {children}
    </Schedule>
  );
}
