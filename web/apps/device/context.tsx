import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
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
  type CheckRange,
  type Preferences,
  planned,
  preferenceKey,
  readPreferences,
} from "../../../src/mobile/planner";
import { ApiError, get, workspaceKey } from "../../client";
import { skatePairs, subscribeSkates } from "../player/skate-log";
import {
  clearDevice,
  type Feature,
  installed,
  type Reply,
  send,
} from "./bridge";
import { refreshAgenda } from "./refresh";

type Options = {
  enabled?: boolean;
  plan?: string;
  ranges?: CheckRange[];
  time?: number;
};
export type Phone = {
  native: boolean;
  agenda?: Agenda;
  snapshot?: Snapshot;
  settings: Preferences;
  save: (settings: Preferences) => boolean;
  refresh: () => void;
  loading: boolean;
  failed: boolean;
  unavailable?: string;
  refreshing: boolean;
  supports: (feature: Feature) => boolean;
  request: (feature: Feature, options: Options) => Promise<Reply>;
  status?: Reply;
  checkedAt?: number;
  syncing: boolean;
};

const DeviceContext = createContext<Phone | null>(null);
export const usePhone = () => useContext(DeviceContext);

type Viewer = {
  app: DeviceApp;
  guild: string;
  actor: string;
  native: boolean;
  onDemand: boolean;
  children: ReactNode;
};
function read(key: string, app: DeviceApp) {
  try {
    return readPreferences(localStorage.getItem(key), app);
  } catch {
    return readPreferences(null, app);
  }
}

function Schedule({ app, guild, actor, native, onDemand, children }: Viewer) {
  // A browser can plan trips without granting phone access. Read the
  // personal schedule only when a trip tool is opened.
  const [requested, setRequested] = useState(false);
  const enabled = !onDemand || requested;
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
  const query = useQuery({
    queryKey,
    enabled,
    queryFn: async ({ signal }) => {
      const data = await get<Agenda>(`/api/${app}/device`, { guild, signal });
      if (data.scope !== scope || data.guild !== guild || data.app !== app)
        throw new ApiError("Access changed.", 403);
      return data;
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: native ? 5 * 60_000 : false,
  });
  const denied =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.status);
  const revoked =
    denied && query.error instanceof ApiError && query.error.status !== 401;
  useEffect(() => {
    if (denied && native) void clearDevice({ revoked, scope });
  }, [denied, native, revoked, scope]);
  const agenda =
    !denied && query.isFetchedAfterMount && query.data?.scope === scope
      ? query.data
      : undefined;
  const [skates, setSkates] = useState<Snapshot["skates"]>();
  useEffect(() => {
    if (!native || app !== "player") return;
    const read = () =>
      setSkates(
        skatePairs(guild, actor)
          .slice(0, 12)
          .map(({ dueKey, ...pair }) => ({
            ...pair,
            ...(dueKey && { dueKey: deviceKey(dueKey) }),
          })),
      );
    read();
    return subscribeSkates(read);
  }, [native, app, guild, actor]);
  const snapshot = useMemo(
    () => agenda && { ...planned(agenda, settings), ...(skates && { skates }) },
    [agenda, settings, skates],
  );
  const sequence = useRef(0);
  useEffect(() => {
    if (!native || !snapshot || query.isError || query.isPaused) return;
    const request = ++sequence.current;
    void send({ action: "sync", snapshot }).then((result) => {
      if (sequence.current !== request) return;
      setStatus(result);
      // A protected calendar event can block a single edit. The phone may
      // still have accepted this exact snapshot for alerts and other actions.
      setSync({ snapshot, accepted: result.ok || result.accepted === true });
    });
    return () => {
      sequence.current++;
    };
  }, [native, snapshot, query.isError, query.isPaused]);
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
    [scope, native, snapshot, denied],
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
  const supports = (feature: Feature) => !!status?.features?.includes(feature);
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
      !query.isError &&
      !query.isPaused,
    loading: !enabled || query.isLoading || (!!snapshot && native && !status),
    refreshing: query.isFetching,
    failed: query.isPaused || query.isError,
    unavailable: denied
      ? query.error instanceof ApiError && query.error.code === "rally-seat"
        ? query.error.message
        : "Personal plans are unavailable for this account."
      : undefined,
  };
  return (
    <DeviceContext.Provider value={phone}>{children}</DeviceContext.Provider>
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
  if (!app || (!native && !link && !preferences)) return <>{children}</>;
  return (
    <Schedule
      key={`${actor}:${guild}:${app}`}
      app={app}
      guild={guild}
      actor={actor}
      native={native}
      onDemand={!native && !link}
    >
      {children}
    </Schedule>
  );
}
