import {
  hashKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { attach } from "./attached";
import { restoredUnder } from "./marker";
import { createPerson, type Holder, type Notes } from "./person";
import type { Kept, KeptPart, Who } from "./policy";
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
  /** The phone app around the page. Without one both are done at once; with one each ends by itself, answered or not. */
  device: {
    /** Drops the app's plans for another person and, unless something of theirs is `kept` there, what it holds of the site. */
    clear(kept: boolean): Promise<void>;
    /** Sends an earlier clear again that the app never confirmed. One that finds something of somebody `kept` leaves it. */
    again(kept: boolean): Promise<void>;
  };
  /** Whether this page is about to be replaced by a newer build. */
  outdated(): boolean;
  judge(error: unknown): Verdict;
  /** Another session is open in the browser than the one this page read with: nothing it holds is shown any longer. A read that is `asking` asks again by itself. */
  onLeft(asking: (query: Query) => boolean): void;
  /** Calls `run` whenever the person returns to the page or another tab changed who is confirmed. */
  onReturn(run: () => void): void;
};
/**
 * What a failed request says. "over": the session ended. "refused", "missing":
 * the server took access away. "paused": it gives none for now: what was read
 * is not shown, and nothing is deleted. "answered": any other refusal of ours.
 * "silent": no answer of ours came.
 */
export type Verdict =
  | "over"
  | "refused"
  | "missing"
  | "paused"
  | "answered"
  | "silent";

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

/** When an answer ends; undefined for one in another shape, which is shown and not kept. */
function endOf<Data, Fields>(
  keep: Kept<Data, Fields>,
  data: Data,
  confirmed: number,
) {
  try {
    return keep.until(data, confirmed);
  } catch {
    return undefined;
  }
}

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
  /** When what a query shows ends, as its record does. */
  const ends = new WeakMap<Query, number>();
  /** The session each query last began to ask under. */
  const began = new WeakMap<Query, string | undefined>();
  /** The session this page reads with. */
  let page: string | undefined;
  /** Who the server last named on this page, also where no marker tells sessions apart. */
  let named: string | undefined;

  const isLost = (error: unknown) =>
    ["over", "refused", "missing"].includes(judge(error));
  /** Whether a failure leaves no copy in its place. */
  const hides = (error: unknown) => isLost(error) || judge(error) === "paused";
  /** Whether what a query shows has ended, or was read by a clock that has since been turned back. */
  const hasEnded = (query: Query) => {
    const end = ends.get(query);
    return (
      end !== undefined && !(now() < end && now() >= query.state.dataUpdatedAt)
    );
  };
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
  // While the phone app removes the site's data, whatever comes next would go with it.
  let phone: Promise<unknown> = Promise.resolve();
  const holdFor = (work: Promise<void>) => {
    phone = Promise.all([phone, work.catch(() => undefined)]);
    clearing = Promise.all([clearing, phone]).then(() => undefined);
    return clearing;
  };
  const replaced = (server: string, who: Who) => {
    signal.forget();
    let kept = false;
    const wiped = clear(async () => {
      kept = await wipe.replaced(server, who);
    });
    // The app comes last: it reaches less than the page does.
    return holdFor(wiped.then(() => dependencies.device.clear(kept)));
  };

  function empty() {
    signal.forget();
    dependencies.onLeft((query) => turns.has(query));
  }
  /** Empties the page when it was read under another session than the one that is open now. */
  function leave() {
    const left = page !== undefined && page !== marker();
    page = marker();
    if (left) empty();
  }

  let started = false;
  /** Compares the page and the phone with the session that is open now. */
  async function settle() {
    if (person.standing() === "changed") void ended();
    leave();
    if (!started) {
      started = true;
      const holder = person.holder();
      const kept = !!holder || person.sender() !== undefined;
      const again = dependencies.device.again(kept);
      if (!kept) void holdFor(again);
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
      return { data, at: record.savedAt, until: record.until };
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
    if (opens?.person && server) {
      const who = opens.person(data);
      if (person.isOther(who.discordId)) await replaced(server, who);
      // The note says who was last here; whose each change is, its name alone.
      else await soon(dependencies.queue.keepOnly(server, who));
      await phone;
      // Somebody else may have signed in meanwhile.
      if (marker() !== current) return;
      person.confirm(who.discordId, current, server);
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
      // The list can lag behind: only the server's own refusal says that somebody left, and takes their changes.
      for (const other of (await soon(saved.servers(holder))) ?? [])
        if (!mine.includes(other))
          await clear(() => wipe.outdated({ server: other }));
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
    await phone;
    const who = keep.opens?.person?.(data).discordId;
    if (who) {
      if (named !== undefined && named !== who) empty();
      named = who;
    }
    // A marker that was there before and after names the session that answered.
    if (!before || marker() !== before) return data;
    try {
      const server = serverOf(queryKey);
      if (keep.opens) {
        await opened({ keep, queryKey }, data, before);
        asked = round;
      }
      if (keep.myTeams && server && held()) {
        const teams = keep.myTeams(data);
        for (const team of person.teamsLost(server, teams))
          await clear(() => wipe.outdated({ server, team }));
        person.listed(server, teams);
        asked = round;
      }
      const holder = person.holder();
      const record = () => ({
        key,
        of: keep.of,
        names: keep.names,
        server,
        ...(keep.of === "team"
          ? { team: keep.team(data), teams: [keep.team(data)] }
          : { teams: keep.teams(data) }),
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
      session.has(query) && session.get(query) === current && !hasEnded(query)
        ? (query.state.data as Data | undefined)
        : undefined;
    const copy =
      mine !== undefined
        ? {
            data: mine,
            at: query.state.dataUpdatedAt,
            until: ends.get(query),
          }
        : await Promise.race([
            soon(lookup(asking)),
            outcome.then((first) =>
              "data" in first ? undefined : soon(lookup(asking)),
            ),
          ]);
    const show = (data: Data, until: number | undefined) => {
      session.set(query, current);
      if (until === undefined) ends.delete(query);
      else ends.set(query, until);
      return data;
    };
    const arrived = async (): Promise<Data> => {
      const result = await outcome;
      // Another session is open by now: what this one was told, or refused, is not for it.
      if (
        current !== undefined &&
        marker() !== current &&
        turns.get(query) === turn
      )
        return answer(asking, query);
      if ("error" in result) throw result.error;
      const { data } = result;
      return show(
        data,
        endOf(asking.keep, data, person.holder()?.confirmedAt ?? now()),
      );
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
      (first && ("data" in first || hides(first.error))) ||
      marker() !== current ||
      turns.get(query) !== turn ||
      dependencies.outdated()
    )
      return arrived();
    standIns.set(query, {
      at: copy.at,
      invalidated,
      ...(first ? {} : { request: arrived() }),
    });
    return show(copy.data, copy.until);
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
      if (hides(error) || data === undefined || hasEnded(query)) throw error;
      standIns.set(query, { at: dataUpdatedAt, invalidated: isInvalidated });
      return data;
    });
    initialPromise.catch(() => undefined);
    query.fetch(undefined, { initialPromise }).catch(() => undefined);
  }

  /** Called once for each success of a query: a copy keeps its own age, and its request goes on. */
  function shown(query: Query) {
    // A read that keeps nothing may be the first to see another session.
    if (!turns.has(query)) queueMicrotask(leave);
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
   * `asked` is the session that asked; a refusal of an earlier one says nothing
   * about this one.
   */
  function denied(
    query: Pick<Query, "queryKey">,
    error: unknown,
    {
      asked,
      server,
      team: shown,
    }: { asked: string | undefined; server?: string; team?: string },
  ): Promise<void> {
    if (!asked || asked !== marker()) return Promise.resolve();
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
      // A game that is gone takes its own page: the team's other pages and unsent changes stay.
      if (of && team && verdict === "refused") await wipe.lost(of, team);
      else await wipe.outdated({ key });
    });
  }

  /** The person is back: the page and the phone let go of what has ended. */
  async function returned() {
    await settle();
    await client?.resetQueries({ predicate: hasEnded });
    const holder = held();
    if (holder) await saved.sweep(holder);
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
    /** The session a query last began to ask under. */
    askedUnder: (query: Query) => began.get(query),
    hasEnded,
    marker,
    /** Signed out in this app. */
    signedOut() {
      page = undefined;
      return signedOut();
    },
    /** Somebody was blocked in this server. */
    blocked: (server: string) => clear(() => wipe.blocked(server)),
    isLost,
    attach(to: QueryClient) {
      client = to;
      dependencies.onReturn(() => void returned());
      to.getQueryCache().subscribe((event) => {
        const { type, query } = event;
        if (event.type === "updated" && event.action.type === "fetch")
          began.set(query, marker());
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
