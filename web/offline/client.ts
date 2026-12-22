import {
  hashKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { attach } from "./attached";
import { restoredUnder } from "./marker";
import { createPerson, type Holder, type Notes } from "./person";
import type { Kept, KeptPart } from "./policy";
import { createSaved, type SavedRecord, type Shelf } from "./saved";
import { createSignal } from "./signal";
import { createWipe, type Queue } from "./wipe";

/** How long the server may take before a saved copy stands in, in ms. */
export const PATIENCE = 1_500;
/** How long an answer may take before the signal counts as gone, in ms. */
const SLOW = 4_000;
/** How often the app asks again by itself while there is no signal, in ms. */
const AGAIN = 15_000;

export type Dependencies = {
  /** The browser's small notes; undefined where it keeps none. */
  notes(): Notes | undefined;
  shelf(person: string): Shelf;
  /** Deletes every person's database but that of the one `keep` names when it comes to it. `known` is one to delete where the browser cannot list them. */
  removeShelves(keep: () => string | undefined, known?: string): Promise<void>;
  marker(): string | undefined;
  now(): number;
  /** Runs `run` after `ms`; the answer cancels it. */
  after(ms: number, run: () => void): () => void;
  visible(): boolean;
  queue: Queue;
  files(): Promise<void>;
  device(): Promise<void>;
  /** Whether this page is about to be replaced by a newer build. */
  outdated(): boolean;
  judge(error: unknown): Verdict;
  /** Another session is open in the browser than the one this page read with: nothing it holds is shown any longer. */
  onLeft(): void;
};
/**
 * What a failed request says. "over": the session ended. "refused", "missing":
 * the server took access away. "answered": any other refusal of ours.
 * "silent": no answer of ours came.
 */
export type Verdict = "over" | "refused" | "missing" | "answered" | "silent";

export type Asking<Data, Fields> = {
  keep: Kept<Data, Fields>;
  queryKey: QueryKey;
  ask(): Promise<Data>;
};
/** A copy shown in place of the answer, and the request that may still bring it. */
type StandIn = {
  at: number;
  invalidated: boolean;
  request?: Promise<unknown>;
};

/** A read's server is in its key, as in `workspaceKey`. */
const serverOf = ([scope, server]: QueryKey) =>
  scope === "workshop" && typeof server === "string" ? server : undefined;

/** Ties the saved answers to the query client: shows them first, asks the server, keeps what it answers. */
export function createOffline(dependencies: Dependencies) {
  const { marker, now, after, judge, removeShelves } = dependencies;
  const person = createPerson(dependencies);
  const saved = createSaved((holder) => dependencies.shelf(holder.person), now);
  const signal = createSignal();
  const keeper = () => person.holder()?.person;
  let client: QueryClient | undefined;

  /** Raised by every wipe: an answer asked for before it is not saved. */
  let round = 0;
  /** The last request of each read; an older one is not saved over it. */
  const latest = new Map<string, symbol>();
  /** Answers that wait for the server to say whose they are. */
  const unowned = new Map<string, { marker: string; save(): Promise<void> }>();
  const standIns = new WeakMap<Query, StandIn>();
  /** Reads that show a copy, not the server's last answer. */
  const behind = new Set<Query>();
  /** The session each query's data came with. */
  const session = new WeakMap<Query, string | undefined>();
  /** The running fetch of each query; one that was replaced shows nothing. */
  const turns = new WeakMap<Query, symbol>();

  const isLost = (error: unknown) =>
    ["over", "refused", "missing"].includes(judge(error));
  const patience = () =>
    new Promise<undefined>((resolve) => {
      after(PATIENCE, () => resolve(undefined));
    });
  /** A database that never answers must not hold up a page. */
  const soon = <T>(work: Promise<T>) => Promise.race([work, patience()]);

  const wipe = createWipe({
    ...dependencies,
    person,
    saved,
    onWipe() {
      round++;
      unowned.clear();
      person.filled(undefined);
    },
  });

  // Every wipe finishes before the next answer is shown or read from the phone.
  let clearing: Promise<void> = Promise.resolve();
  const clear = (run: () => Promise<void>) => {
    // Called at once: the note of the person goes before anything else runs.
    const done = run();
    clearing = Promise.all([clearing, soon(done)]).then(() => undefined);
    return clearing;
  };
  const ended = () => {
    signal.forget();
    return clear(wipe.ended);
  };
  const signedOut = () => {
    signal.forget();
    return clear(wipe.signedOut);
  };
  const replaced = () => {
    signal.forget();
    return clear(wipe.replaced);
  };

  let started = false;
  /** Compares the phone with the session that is open now. */
  async function settle() {
    const standing = person.standing();
    if (standing === "left" || standing === "changed") {
      const other = person.holder()?.marker !== marker();
      void (standing === "left" ? replaced() : ended());
      if (started && other) dependencies.onLeft();
    }
    if (!started) {
      started = true;
      const holder = person.holder();
      void removeShelves(keeper).then(() => holder && saved.sweep(holder));
    }
    await clearing;
  }

  const held = () =>
    person.standing() === "held" ? person.holder() : undefined;

  async function lookup<Shown, Fields>(
    {
      keep,
      queryKey,
    }: {
      keep: { version: number; restore(kept: Fields): Shown };
      queryKey: QueryKey;
    },
    holder: Holder | undefined = held(),
  ) {
    if (!holder) return undefined;
    const record = await saved.read(holder, {
      key: hashKey(queryKey),
      server: serverOf(queryKey),
      version: keep.version,
    });
    // The session may have changed while the database answered.
    if (!record || held()?.marker !== holder.marker) return undefined;
    try {
      const data = keep.restore(record.kept as Fields);
      restoredUnder(holder.marker);
      return { data, at: record.savedAt };
    } catch {
      return undefined;
    }
  }

  /** What an answer says about who is signed in, before anything is drawn with it. */
  async function opened<Data, Fields>(
    asking: Omit<Asking<Data, Fields>, "ask">,
    data: Data,
    current: string,
  ) {
    const { opens } = asking.keep;
    const server = serverOf(asking.queryKey);
    if (opens?.person) {
      const id = opens.person(data);
      if (person.isOther(id)) await replaced();
      person.confirm(id, current, server);
    }
    const holder = held();
    if (!holder) return;
    if (opens?.grants && server) {
      const before = await soon(lookup(asking, holder));
      if (before && opens.grants(before.data) !== opens.grants(data))
        await clear(() => wipe.outdated({ server }));
    }
    if (opens?.servers) {
      const mine = opens.servers(data);
      for (const other of (await soon(saved.servers(holder))) ?? [])
        if (!mine.includes(other)) await clear(() => wipe.lost(other));
    }
    if (opens?.person)
      for (const [key, waiting] of unowned) {
        unowned.delete(key);
        if (waiting.marker === current) void waiting.save();
      }
  }

  async function save(
    record: () => Omit<
      SavedRecord,
      "person" | "marker" | "savedAt" | "confirmedAt"
    >,
    current: string,
    isLatest: () => boolean,
  ) {
    await clearing;
    const holder = held();
    if (holder?.marker !== current || !isLatest()) return;
    await saved.write(holder, record());
    // Another tab may have signed out while this one wrote.
    if (held()?.person !== holder.person)
      await removeShelves(keeper, holder.person);
  }

  /** Asks the server once, and keeps what it answers. */
  async function fresh<Data, Fields>({
    keep,
    queryKey,
    ask,
  }: Omit<Asking<Data, Fields>, "keep"> & {
    keep: Kept<Data, Fields> | KeptPart<Data, unknown, Fields>;
  }): Promise<Data> {
    const key = hashKey(queryKey);
    const before = marker();
    const turn = Symbol();
    latest.set(key, turn);
    let asked = round;
    const stop = after(SLOW, lost);
    let data: Data;
    try {
      data = await ask();
    } catch (error) {
      // A page that closed takes its request with it; that says nothing.
      if (!(error instanceof Error && error.name === "AbortError")) {
        if (judge(error) === "silent") lost();
        else signal.answered();
      }
      throw error;
    } finally {
      stop();
    }
    signal.answered();
    // A marker that was there before and after names the session that answered.
    if (!before || marker() !== before) return data;
    try {
      if (keep.opens) {
        await opened({ keep, queryKey }, data, before);
        asked = round;
      }
      const holder = person.holder();
      const record = () => ({
        key,
        of: keep.of,
        names: keep.names,
        server: serverOf(queryKey),
        ...(keep.of === "team" ? { team: keep.team(data) } : {}),
        version: keep.version,
        until: keep.until(data, person.holder()?.confirmedAt ?? now()),
        kept: keep.fields(data),
      });
      const write = () =>
        save(
          record,
          before,
          () => asked === round && latest.get(key) === turn,
        ).catch(() => undefined);
      if (holder) void write();
      else if (keep.opens) unowned.set(key, { marker: before, save: write });
    } catch {
      // An answer in another shape is shown, not kept.
    }
    return data;
  }

  /** What to show for a read: the server's answer, or a copy while there is none. */
  async function answer<Data, Fields>(
    asking: Asking<Data, Fields>,
    query: Query,
  ): Promise<Data> {
    const turn = Symbol();
    turns.set(query, turn);
    standIns.delete(query);
    await settle();
    const current = marker();
    const invalidated = query.state.isInvalidated;
    const request = fresh(asking);
    const outcome = request.then(
      (data) => ({ data }),
      (error: unknown) => ({ error }),
    );
    const mine =
      session.has(query) && session.get(query) === current
        ? (query.state.data as Data | undefined)
        : undefined;
    const copy =
      mine !== undefined
        ? { data: mine, at: query.state.dataUpdatedAt }
        : await Promise.race([
            soon(lookup(asking)),
            outcome.then((first) =>
              "data" in first ? undefined : soon(lookup(asking)),
            ),
          ]);
    const arrived = async () => {
      const data = await request;
      session.set(query, current);
      return data;
    };
    if (!copy) return arrived();
    // After a change the old copy is known to be wrong: only a failure brings it back.
    const first = invalidated
      ? await outcome
      : mine !== undefined || asking.keep.opens
        ? await Promise.race([outcome, patience()])
        : undefined;
    // The wait may have outlived the session, or the fetch that asked.
    if (
      (first && ("data" in first || isLost(first.error))) ||
      marker() !== current ||
      turns.get(query) !== turn ||
      dependencies.outdated()
    )
      return arrived();
    session.set(query, current);
    standIns.set(query, {
      at: copy.at,
      invalidated,
      ...(first ? {} : { request }),
    });
    return copy.data;
  }

  /** The oldest copy among the reads somebody is looking at. */
  function show() {
    const ages = [...behind]
      .filter((query) => query.getObserversCount())
      .map((query) => query.state.dataUpdatedAt);
    signal.showing(ages.length ? Math.min(...ages) : undefined);
  }

  /** Waits on for the answer whose place a copy took. */
  function follow(query: Query, request: Promise<unknown>) {
    const initialPromise = request.catch((error: unknown) => {
      const { data, dataUpdatedAt, isInvalidated } = query.state;
      if (isLost(error) || data === undefined) throw error;
      standIns.set(query, { at: dataUpdatedAt, invalidated: isInvalidated });
      return data;
    });
    initialPromise.catch(() => undefined);
    query.fetch(undefined, { initialPromise }).catch(() => undefined);
  }

  /** Called once for each success of a query: a copy keeps its own age, and its request goes on. */
  function shown(query: Query) {
    const standIn = standIns.get(query);
    standIns.delete(query);
    if (!standIn) behind.delete(query);
    else {
      behind.add(query);
      query.setState({
        dataUpdatedAt: standIn.at,
        isInvalidated: standIn.invalidated,
      });
      if (standIn.request) follow(query, standIn.request);
    }
    show();
  }

  /**
   * The server took access away: what it covered goes from the phone. `server`
   * when it is the whole server, `team` when a read that is not kept names one.
   */
  function denied(
    query: Pick<Query, "queryKey">,
    error: unknown,
    { server, team: shown }: { server?: string; team?: string } = {},
  ): Promise<void> {
    const verdict = judge(error);
    if (verdict === "over") return ended();
    if (server) return clear(() => wipe.lost(server));
    const key = hashKey(query.queryKey);
    const scope = serverOf(query.queryKey);
    return clear(async () => {
      const holder = person.holder();
      const record = holder && (await saved.find(holder, key));
      if (!record) {
        if (scope && shown && verdict === "refused")
          await wipe.lost(scope, shown);
        return;
      }
      const { server: of, team } = record;
      // A game that was taken down is a 404 too: changes to the rest of the team still wait.
      if (of && team)
        await (verdict === "refused"
          ? wipe.lost(of, team)
          : wipe.outdated({ server: of, team }));
      else await wipe.outdated({ key });
    });
  }

  let waiting = false;
  function lost() {
    signal.lost();
    if (waiting) return;
    waiting = true;
    after(AGAIN, () => {
      waiting = false;
      if (signal.get().on) return;
      if (dependencies.visible()) void retry();
      else lost();
    });
  }

  async function retry() {
    const before = signal.heard();
    await client?.refetchQueries({
      type: "active",
      predicate: (query) =>
        query.options.persister !== undefined &&
        (!behind.size || behind.has(query) || query.state.status === "error"),
    });
    return signal.heard() > before;
  }

  return {
    signal,
    person,
    answer,
    fresh,
    shown,
    denied,
    retry,
    held,
    lookup,
    /** Signed out in this app. */
    signedOut,
    /** Somebody was blocked in this server. */
    blocked: (server: string) => clear(() => wipe.blocked(server)),
    isLost,
    attach(to: QueryClient) {
      client = to;
      to.getQueryCache().subscribe(({ type, query }) => {
        if (type === "removed") behind.delete(query);
        if (
          type === "removed" ||
          type === "observerAdded" ||
          type === "observerRemoved"
        )
          show();
      });
      attach(to, this);
    },
  };
}
export type Offline = ReturnType<typeof createOffline>;
