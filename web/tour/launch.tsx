import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ModuleId } from "../../src/core/module-registry";
import {
  DEMO_TOUR,
  fixedPage,
  mergeProgress,
  resumeStep,
  TOUR_DEMO_FLAG,
  TOURS,
  type TourDescriptor,
  type TourProgress,
  type TourRank,
  type TourStatus,
  toursFor,
} from "../../src/core/tours";
import { ApiError, get, post, workspaceKey } from "../client";
import type { Search } from "../router";
import { useLayer } from "../shell/layers";
import { interrupted, LAYER, loading, over, shown } from "./anchors";
import { TourBindings, TourContext, type TourPlan } from "./context";
import { canEnter, matches, offerFor, planTour, replaced } from "./plan";

type Tours = {
  progress: Record<string, TourProgress>;
  available: string[];
  csrf: string;
  scope?: string;
  gameScope?: string;
};
const scopeOf = (tour: TourDescriptor, data?: Tours) =>
  tour.gameTeam ? data?.gameScope : data?.scope;
type Running = {
  tour: TourDescriptor;
  at: number;
  subject?: string;
  game?: string;
  team?: string;
  scope?: string;
};

/** No coach, positioning code or observers on pages with no invitation. */
const TourEngine = lazy(() => import("./engine"));
const Offer = lazy(() => import("./offer"));

class Contained extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function demoOn() {
  try {
    return localStorage.getItem(TOUR_DEMO_FLAG) === "1";
  } catch {
    return false;
  }
}

/** Watch only current-page controls, including late reads and responsive replacements. */
function useTargets(names: string) {
  const [snapshot, set] = useState({
    anchors: "",
    covered: "",
    silent: true,
    loading: false,
  });
  useLayoutEffect(() => {
    const steps = JSON.parse(names) as TourDescriptor["steps"];
    if (!steps.length) {
      set({ anchors: "", covered: "", silent: true, loading: false });
      return;
    }
    const read = () => {
      // A modal sheet hides the page from readers, so its controls seem gone. What
      // stands there, also what arrived since, is found all the same.
      const page = document.querySelector('[data-tour="shell-main"]');
      const away = !!page?.closest("[inert], [aria-hidden=true]");
      const found = steps.flatMap((step) => {
        const node = shown(step, away ? page : undefined);
        return node ? [{ name: step.anchor, node }] : [];
      });
      const seen = found.map(({ name }) => name);
      // Behind an open dialog: it may be chosen later, but nothing invites to it now.
      const covered = found
        .filter(({ node }) => over(node))
        .map(({ name }) => name)
        .join(" ");
      const silent = interrupted(
        found.find(({ node }) => node.closest(LAYER) && !over(node))?.node,
      );
      const busy = loading();
      // What stood there before the sheet still does, and the tours that start on it too.
      set((old) => {
        const anchors = away
          ? [...new Set([...old.anchors.split(" "), ...seen])]
              .filter(Boolean)
              .join(" ")
          : seen.join(" ");
        return old.anchors === anchors &&
          old.covered === covered &&
          old.silent === silent &&
          old.loading === busy
          ? old
          : { anchors, covered, silent, loading: busy };
      });
    };
    read();
    let frame = 0;
    const check = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        read();
      });
    };
    const watch = new MutationObserver(check);
    watch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "inert",
        "open",
        "disabled",
        "aria-hidden",
        "aria-busy",
        "aria-disabled",
        "data-tour",
        "data-tour-silent",
        "class",
      ],
    });
    window.addEventListener("resize", check);
    document.addEventListener("focusin", check);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", check);
      document.removeEventListener("focusin", check);
    };
  }, [names]);
  return {
    visible: new Set(snapshot.anchors.split(" ").filter(Boolean)),
    covered: new Set(snapshot.covered.split(" ").filter(Boolean)),
    silent: snapshot.silent,
    loading: snapshot.loading,
  };
}

export function TourProvider({
  guild,
  viewer,
  enabledModules,
  reach,
  open,
  administrator,
  operator,
  manager,
  scheduler,
  surface,
  children,
}: {
  guild: string;
  viewer: string;
  enabledModules: readonly ModuleId[];
  surface?: TourDescriptor["surface"];
  administrator: boolean;
  scheduler: boolean;
  operator: boolean;
  manager: boolean;
  reach: (pathname: string) => boolean;
  open: (pathname: string, search?: Search) => Promise<unknown>;
  children: ReactNode;
}) {
  const location = useRouterState({ select: (s) => s.location });
  // The app switcher or the sheet of tours: nothing is offered or started under them.
  const sheet = useLayer("guides").open;
  const chooser = location.state.appChooser || sheet;
  const client = useQueryClient();
  const [team, setTeam] = useState<string>();
  const [plans, setPlans] = useState<Record<string, TourPlan>>({});
  const [running, setRunning] = useState<Running | null>(null);
  const [requested, request] = useState<Running | null>(null);
  const [handled, setHandled] = useState("");
  const demo = !surface && demoOn();
  const held = useRef(new Map<string, TourPlan[]>());
  const [rests, setRests] = useState(0);
  const resting = rests > 0;
  const bindings = useMemo(
    () => ({
      identifyTeam: (id: string) => {
        setTeam(id);
        return () =>
          setTeam((current) => (current === id ? undefined : current));
      },
      rest: () => {
        setRests((count) => count + 1);
        return () => setRests((count) => count - 1);
      },
      // The last to register speaks for a tour. When it leaves, the one it
      // spoke over does again: a bench under a closed pair keeps its tours.
      register: (id: string, plan: TourPlan) => {
        const stack = held.current.get(id) ?? [];
        held.current.set(id, stack);
        stack.push(plan);
        const tell = () =>
          setPlans(({ [id]: _old, ...others }) => {
            const last = stack.at(-1);
            return last ? { ...others, [id]: last } : others;
          });
        tell();
        return () => {
          stack.splice(stack.indexOf(plan), 1);
          tell();
        };
      },
    }),
    [],
  );
  const ranks = new Set<TourRank>(["member"]);
  if (administrator) ranks.add("administrator");
  if (manager) ranks.add("manager");
  if (operator) ranks.add("sharpener");
  if (scheduler) ranks.add("scheduler");
  // Rally validates the live team and its rank on the server.
  if (surface === "gameday") {
    ranks.add("captain");
    ranks.add("alternate");
  }
  const registry = demo
    ? [DEMO_TOUR]
    : TOURS.filter((t) => t.surface === surface);
  // A running tour keeps the game it began with. A page behind a later step may name another, and a
  // new read would take the tour off the page and start it over.
  const game =
    surface === "player"
      ? running
        ? running.game
        : plans.strideAnswer?.game
      : undefined;
  const local = toursFor(registry, { modules: new Set(enabledModules), ranks })
    .filter((tour) => !tour.gameTeam || !!game)
    .map((tour) =>
      planTour(tour, plans[tour.id], reach, scheduler, location.pathname),
    )
    .filter((tour) => tour.steps.length);
  const current = local.flatMap((tour) =>
    tour.steps.filter((step) => matches(step, location)),
  );
  const {
    visible,
    covered,
    silent,
    loading: busy,
  } = useTargets(JSON.stringify(current));
  const product = surface ?? "dashboard";
  const context = JSON.stringify([
    guild,
    viewer,
    product,
    team,
    location.pathname,
  ]);
  const prefix = [...workspaceKey(guild), "tours", viewer, product, team];
  const key = [...prefix, game];
  const enabled =
    local.length > 0 &&
    (product !== "gameday" || !!team) &&
    (!!chooser || !!requested || !!running || visible.size > 0 || demo);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      get<Tours>("/api/tours", {
        guild,
        signal,
        values: { surface: product, team, game },
      }),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  // An unavailable tour service stays silent. Recheck it once on the next
  // deliberate visit to the switcher, including after a refused save.
  const choosing = useRef(false);
  useEffect(() => {
    if (
      chooser &&
      !choosing.current &&
      enabled &&
      !query.isFetching &&
      (query.isError || client.getQueryState(key)?.isInvalidated)
    ) {
      void query.refetch();
    }
    choosing.current = !!chooser;
  });
  const data = query.isSuccess ? query.data : undefined;
  const jobs = data
    ? local.filter(
        (t) =>
          demo ||
          (data.available.includes(t.id) && (!t.gameTeam || !!data.gameScope)),
      )
    : [];
  const items = jobs.filter((tour) =>
    canEnter(tour, location, visible, plans[tour.id]?.lead),
  );
  const due =
    !chooser && !silent && !requested && !running && data && handled !== context
      ? offerFor(
          jobs,
          plans,
          registry,
          data.progress,
          location,
          new Set([...visible].filter((anchor) => !covered.has(anchor))),
        )
      : undefined;
  const activePlan = running ? plans[running.tour.id] : undefined;
  // Another team, another scope or a service that fails ends it at once.
  const revoked =
    !!running &&
    (!!(team && running.team !== team) ||
      (!!data && scopeOf(running.tour, data) !== running.scope) ||
      query.isError);
  // What the page itself says is asked again after the commit, where a loading place shows.
  const questioned = (now: boolean) =>
    !!running &&
    replaced({
      began: running.subject,
      now: activePlan?.subject,
      offered: !data || jobs.some((tour) => tour.id === running.tour.id),
      resting,
      loading: now,
    });
  const doubted = questioned(false);

  function choose(tour: TourDescriptor) {
    // Manual replay on an active task may continue at an already visible
    // step, including during a live view with all invitations suppressed.
    const stored = data?.progress[tour.id];
    const source = registry.find((item) => item.id === tour.id);
    const previous = source?.steps[resumeStep(source, stored)];
    const resume =
      previous &&
      stored?.status === "started" &&
      matches(previous, location) &&
      visible.has(previous.anchor)
        ? tour.steps.indexOf(previous)
        : -1;
    setHandled(context);
    setRunning(null);
    request({
      tour,
      at: Math.max(0, resume),
      team,
      subject: plans[tour.id]?.subject,
      scope: scopeOf(tour, data),
      game: tour.gameTeam ? game : undefined,
    });
  }
  function begin(tour: TourDescriptor, at: number) {
    setHandled(context);
    setRunning({
      tour,
      at,
      team,
      subject: plans[tour.id]?.subject,
      scope: scopeOf(tour, data),
      game: tour.gameTeam ? game : undefined,
    });
  }

  // Let both levels of the chooser close first. A destination may have a
  // shorter plan (for example, a reservation already made). Use that page's
  // actual controls and count, never a snapshot from the previous page.
  const arrive = useEffectEvent((choice: Running) => {
    const first = choice.tour.steps[choice.at];
    const job = jobs.find((item) => item.id === choice.tour.id);
    if (
      !first ||
      query.isError ||
      !matches(first, location) ||
      (team && choice.team !== team) ||
      (data &&
        (choice.scope !== scopeOf(choice.tour, data) ||
          (!job && plans[choice.tour.id])))
    )
      return true;
    if (!job || !data) return false;
    const subject = plans[job.id]?.subject;
    if (subject && choice.subject && subject !== choice.subject) return true;
    const at = Math.max(0, job.steps.indexOf(first));
    const step = job.steps[at];
    if (!step || !matches(step, location)) return true;
    if (!shown(step)) return false;
    begin(job, at);
    return true;
  });
  const enter = useEffectEvent(async (choice: Running) => {
    const step = choice.tour.steps[choice.at];
    if (!step || !reach(step.route)) return false;
    if (!matches(step, location)) {
      const lead = plans[choice.tour.id]?.lead;
      if (fixedPage(step.route)) await open(step.route, step.search);
      else if (lead) await open(lead.to, lead.search);
      else return false;
    }
    return true;
  });
  useEffect(() => {
    if (!requested || chooser) return;
    let stopped = false;
    let timer = 0;
    let tries = 0;
    const check = () => {
      if (stopped) return;
      if (arrive(requested) || ++tries >= 30) request(null);
      else timer = window.setTimeout(check, 100);
    };
    void enter(requested)
      .catch(() => false)
      .then((opened) => {
        if (stopped) return;
        if (opened) timer = window.setTimeout(check, 0);
        else request(null);
      });
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [requested, chooser]);

  // `busy` only asks again once the page has settled.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the DOM is read after each commit
  useEffect(() => {
    if (revoked || (doubted && questioned(loading()))) setRunning(null);
  }, [revoked, doubted, busy]);

  function record(tour: TourDescriptor, status: TourStatus, at: number) {
    const original = registry.find((item) => item.id === tour.id);
    const current = tour.steps[at];
    const step = current && original?.steps.indexOf(current);
    if (!data || step === undefined || step < 0) return;
    const progress = { status, step, version: tour.version };
    const remember = (incoming: TourProgress) =>
      client.setQueriesData<Tours>({ queryKey: prefix }, (old) =>
        old && scopeOf(tour, old) === scopeOf(tour, data)
          ? {
              ...old,
              progress: {
                ...old.progress,
                [tour.id]: mergeProgress(old.progress[tour.id], incoming),
              },
            }
          : old,
      );
    remember({ ...progress, updatedAt: Date.now() });
    void post<{ progress?: TourProgress }>("/api/tours", guild, data.csrf, {
      requestId: crypto.randomUUID(),
      tour: tour.id,
      ...progress,
      surface: product,
      team,
      game: tour.gameTeam ? game : undefined,
      scope: scopeOf(tour, data),
    })
      .then((reply) => {
        if (reply?.progress) remember(reply.progress);
      })
      .catch((error) => {
        // A server refusal can follow a cancellation, a team change, or a
        // revoked role. Retire that job in all views of the same scope. A
        // transport failure keeps this session's explicit dismissal instead.
        if (
          error instanceof ApiError &&
          [400, 401, 403, 404].includes(error.status)
        ) {
          client.setQueriesData<Tours>({ queryKey: prefix }, (old) => {
            if (!old || scopeOf(tour, old) !== scopeOf(tour, data)) return old;
            const { [tour.id]: _removed, ...progress } = old.progress;
            return {
              ...old,
              progress,
              available: old.available.filter((id) => id !== tour.id),
            };
          });
        }
        void client.invalidateQueries({
          queryKey: prefix,
          refetchType: "none",
        });
      });
  }

  return (
    <TourBindings.Provider value={bindings}>
      <TourContext.Provider
        value={
          items.length
            ? { items, progress: data?.progress ?? {}, start: choose }
            : null
        }
      >
        {children}
        <Contained>
          <Suspense fallback={null}>
            {due && (
              <Offer
                key={due.tour.id}
                {...due}
                start={() => begin(due.tour, due.at)}
                hide={(dismiss) => {
                  setHandled(context);
                  if (dismiss) record(due.tour, "dismissed", due.at);
                }}
              />
            )}
            {running && !revoked && data && (
              <TourEngine
                tour={running.tour}
                at={running.at}
                resting={resting || doubted}
                reach={reach}
                open={open}
                record={(status, step) => record(running.tour, status, step)}
                onEnd={() => {
                  setHandled(context);
                  setRunning(null);
                }}
              />
            )}
          </Suspense>
        </Contained>
      </TourContext.Provider>
    </TourBindings.Provider>
  );
}
