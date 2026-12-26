import {
  hashKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { attach } from "./attached";
import { createCover } from "./cover";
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
/** How long the page holds an answer that had ended when it came, in ms. */
const BRIEFLY = 15 * 60_000;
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
  /** Whether the person has just tapped something: what is asked now, they asked for. */
  acting(): boolean;
  queue: Queue;
  files(): Promise<void>;
  /** The phone app around the page. Without one both are done at once; with one each ends by itself, answered or not. */
  device: {
    /** Drops the app's plans for another person and, unless something of theirs is `kept` there, what it holds of the site. */
    clear(kept: boolean): Promise<void>;
    /** Sends an earlier clear again that the app never confirmed. One that finds something of somebody `kept` leaves it. */
    again(kept: boolean): Promise<void>;
    /** The server has confirmed somebody and nothing of anybody else is left: what the app still owes a clear of goes no more. */
    confirmed(): void;
  };
  /** Whether this page is about to be replaced by a newer build. */
  outdated(): boolean;
  judge(error: unknown): Verdict;
  /** Another session is open in the browser than the one this page read with: nothing it holds is shown any longer, but for what was `answered` in this one. A read that is `asking` who it is goes on. */
  onLeft(asking: (query: Query) => boolean, answered?: Query): void;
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
  "over" | "refused" | "missing" | "paused" | "answered" | "silent";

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
  const cover = createCover();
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
  /** What each read that shows nothing failed with. */
  const failures = new WeakMap<Query, Error>();
  /** Answers that had ended when they came. */
  const brief = new WeakSet<Query>();
  /** The reads that say who is signed in. */
  const introductions = new WeakSet<Query>();
  /** The session this page reads with. */
  let page: string | undefined;
  /** Who the server last named on this page, also where no marker tells sessions apart. */
  let named: string | undefined;
  /** Whose saved answers this page showed before the server named anybody. */
  let restored: Holder | undefined;
  /** Set from when the server named somebody else until the page is emptied. */
  let leaving = false;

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
  /** Shared by every wait on the database until one of them is answered. */
  let deadline: Promise<undefined> | undefined;
  /** A database that never answers holds up a start once; after that it counts as absent. */
  const soon = <T>(work: Promise<T>) => {
    const answered = () => {
      deadline = undefined;
    };
    work.then(answered, answered);
    deadline ??= patience();
    return Promise.race([work, deadline]);
  };
  /** Set once the database has answered this page: until then no answer of the server waits for it. */
  let working = false;

  /** Ends when every removal begun so far has, however long it takes. */
  let removed: Promise<unknown> = Promise.resolve();
  /** Set once a removal failed: this page no longer says that nothing is left. */
  let leftOver = false;
  const failed = () => {
    leftOver = true;
  };
  const removing = <T>(work: Promise<T>) => {
    removed = Promise.all([removed, work.catch(failed)]);
    return work;
  };

  const wipe = createWipe({
    ...dependencies,
    person,
    saved,
    onWipe() {
      round++;
      unowned.clear();
      person.filled(undefined);
    },
    onFailed: failed,
  });

  // Every wipe finishes before the next answer is shown or read from the phone.
  let clearing: Promise<void> = Promise.resolve();
  const clear = (run: () => Promise<void>) => {
    // Called at once: the note of the person goes before anything else runs.
    const done = removing(run());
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

  function empty(answered?: Query) {
    signal.forget();
    dependencies.onLeft((query) => introductions.has(query), answered);
  }
  /** The reads on the page that say who is signed in. */
  const askers = () =>
    client?.getQueryCache().findAll({
      type: "active",
      predicate: (query) => introductions.has(query),
    }) ?? [];
  /** Covers the page when it was read under another session than the one that is open now. */
  function leave() {
    const known = named !== undefined || restored !== undefined;
    const changed = page !== marker() && (page !== undefined || known);
    page = marker();
    if (!changed) return;
    const asking = askers();
    // Nothing here would say who it is.
    if (!known || !asking.length) return reveal(undefined);
    cover.draw();
    for (const query of asking)
      if (query.state.fetchStatus === "idle" || began.get(query) !== page)
        void client?.refetchQueries({ queryKey: query.queryKey, exact: true });
  }
  /** The server named `who`, or refused to: the page stays for the person it was read by, and is emptied for anybody else. */
  function reveal(who: string | undefined) {
    const same =
      !leaving &&
      who !== undefined &&
      (named === undefined
        ? restored !== undefined && person.isNamed(restored, who)
        : named === who);
    const covered = cover.get();
    const known = named !== undefined || restored !== undefined;
    named = who;
    restored = undefined;
    if (who === undefined) left();
    else if (same) {
      cover.lift();
      // The rest of the page still holds the token of the session before.
      if (covered)
        void client?.invalidateQueries({
          predicate: (query) => !introductions.has(query),
        });
    } else if (known || covered) {
      // Emptied once the answer is in: the page may stop asking when it is taken down.
      leaving = true;
      cover.draw();
    }
  }
  function left(answered?: Query) {
    leaving = false;
    empty(answered);
    cover.lift();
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
      void removing(removeShelves(keeper))
        .then(() => holder && saved.sweep(holder))
        .then(() => {
          working = true;
        });
    }
    await clearing;
  }

  const held = () =>
    person.standing() === "held" ? person.holder() : undefined;

  /** Who the phone app has been told of on this page. */
  const told = new Set<string>();
  /** Tells the phone app once the wipes and its own clear are done, unless the session changed. */
  async function tell(who: string, current: string) {
    await Promise.all([removed, phone]);
    if (leftOver || held()?.marker !== current || told.has(who)) return;
    told.add(who);
    dependencies.device.confirmed();
  }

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
      else await soon(removing(dependencies.queue.keepOnly(server, who)));
      await phone;
      // Somebody else may have signed in meanwhile.
      if (marker() !== current) return;
      person.confirm(who.discordId, current, server);
      void tell(who.discordId, current);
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
    const server = serverOf(queryKey);
    // Asked before the teams were listed: its own team is checked when it is written.
    const early = server !== undefined && !person.teamsListed(server);
    const stop = after(SLOW, lost);
    let data: Data;
    try {
      data = await ask();
    } catch (error) {
      // A page that closed takes its request with it; that says nothing.
      if (!(error instanceof Error && error.name === "AbortError")) {
        // A server that answers is a signal, also when what it says is that it failed.
        const failed = ((error as { status?: number }).status ?? 0) >= 500;
        // Under the cover it still has not said who is here: nothing is emptied or uncovered.
        const unsaid = failed && keep.opens?.person && cover.get();
        if (judge(error) === "silent" && (!failed || unsaid)) lost();
        else {
          signal.answered();
          const told = keep.opens?.person || judge(error) === "over";
          if (told && cover.get() && before === marker()) reveal(undefined);
        }
      }
      throw error;
    } finally {
      stop();
    }
    signal.answered();
    await phone;
    const who = keep.opens?.person?.(data).discordId;
    // Under another marker it is late.
    if (who && before === marker()) reveal(who);
    // A marker that was there before and after names the session that answered.
    if (!before || marker() !== before) return data;
    // What somebody else left goes before anything of this person is drawn.
    const other = who !== undefined && person.isOther(who);
    const upkeep = (async () => {
      if (keep.opens) {
        await opened({ keep, queryKey }, data, before);
        asked = round;
      }
      if (keep.myTeams && server && held()) {
        const teams = keep.myTeams(data);
        // With no earlier list, whatever was kept of a team that is not in this one goes.
        if (!person.teamsListed(server))
          await clear(() => wipe.outdated({ server, only: teams }));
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
          () =>
            asked === round &&
            latest.get(key) === turn &&
            !(
              early &&
              keep.of === "team" &&
              person.leftOut(server, keep.team(data))
            ),
        ).catch(() => undefined);
      if (holder) void write();
      else if (keep.opens) unowned.set(key, { marker: before, save: write });
    })().catch(() => {
      // An answer in another shape is shown, not kept.
    });
    if (working || other) await upkeep;
    return data;
  }

  /** When the timer for the nearest end runs out, and how it is stopped. */
  let due = Infinity;
  let stopTimer: (() => void) | undefined;
  /** Lets go at `end` on a page that nobody leaves or returns to. */
  function watch(end: number) {
    if (end >= due) return;
    stopTimer?.();
    due = end;
    // A timer holds no longer than a signed 32 bit number of ms.
    stopTimer = after(Math.min(Math.max(end - now(), 0), 2 ** 31 - 1), () => {
      due = Infinity;
      void returned();
      for (const query of client?.getQueryCache().getAll() ?? []) {
        const next = ends.get(query);
        if (next !== undefined && next > now()) watch(next);
      }
    });
  }

  /** What to show for a read: the server's answer, or a copy while there is none. */
  async function answer<Data, Fields>(
    asking: Asking<Data, Fields>,
    query: Query,
  ): Promise<Data> {
    const turn = Symbol();
    turns.set(query, turn);
    standIns.delete(query);
    if (asking.keep.opens?.person) introductions.add(query);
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
      else {
        ends.set(query, until);
        watch(until);
      }
      return data;
    };
    const holder = held();
    const arrived = async (): Promise<Data> => {
      const result = await outcome;
      // Another session is open by now: what this one was told, or refused, is not for it.
      // A first marker may have come with the answer or with somebody else: it is asked for again.
      if (marker() !== current && turns.get(query) === turn)
        return answer(asking, query);
      if ("error" in result) throw result.error;
      const { data } = result;
      const end = endOf(
        asking.keep,
        data,
        person.holder()?.confirmedAt ?? now(),
      );
      const over = end !== undefined && end <= now();
      if (over) brief.add(query);
      else brief.delete(query);
      return show(data, over ? now() + BRIEFLY : end);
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
    if (mine === undefined && named === undefined) restored = holder;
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
    if (!turns.has(query)) {
      // A read that keeps nothing may be the first to see another session.
      queueMicrotask(leave);
      // Asked without a marker, answered with one: it may be for whoever was here before.
      if (began.get(query) === undefined && marker() !== undefined) {
        query.setState({
          data: undefined,
          dataUpdatedAt: 0,
          status: "pending",
        });
        void query.fetch().catch(() => undefined);
        return;
      }
    }
    const standIn = standIns.get(query);
    standIns.delete(query);
    if (!standIn) {
      behind.delete(query);
      if (leaving && introductions.has(query)) left(query);
    } else {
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
    if (server) return clear(() => wipe.lost(asked, server));
    const key = hashKey(query.queryKey);
    const scope = serverOf(query.queryKey);
    return clear(async () => {
      const holder = person.holder();
      const record = holder && (await saved.find(holder, key));
      if (!record) {
        if (scope && shown && verdict === "refused")
          await wipe.lost(asked, scope, shown);
        return;
      }
      const { server: of, team } = record;
      // A game that is gone takes its own page: the team's other pages and unsent changes stay.
      if (of && team && verdict === "refused") await wipe.lost(asked, of, team);
      else await wipe.outdated({ key });
    });
  }

  /** The person is back: the page and the phone let go of what has ended. */
  async function returned() {
    await settle();
    const inPlace = (query: Query) =>
      brief.has(query) && query.getObserversCount() > 0;
    void client?.refetchQueries({
      predicate: (query) => hasEnded(query) && inPlace(query),
    });
    await client?.resetQueries({
      predicate: (query) => hasEnded(query) && !inPlace(query),
    });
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
      // Armed again first: this turn may find nothing to ask for.
      lost();
      if (dependencies.visible()) void retry();
    });
  }

  const asks = (query: Query) =>
    query.options.persister !== undefined || !!query.meta?.signal;

  /** The browser has a network again. With nothing to ask for, its word is taken. */
  function found() {
    const any = client
      ?.getQueryCache()
      .findAll({ type: "active", predicate: asks }).length;
    if (any) void retry();
    else signal.answered();
  }

  async function retry() {
    const before = signal.heard();
    // A copy that nobody is looking at is not waited for.
    const stale = [...behind].some((query) => query.getObserversCount());
    await client?.refetchQueries({
      type: "active",
      predicate: (query) =>
        asks(query) &&
        (!stale || behind.has(query) || query.state.status === "error"),
    });
    return signal.heard() > before;
  }

  return {
    signal,
    cover,
    person,
    answer,
    fresh,
    shown,
    denied,
    retry,
    /** The browser says the network is gone, or back. */
    lost,
    found,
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
        if (event.type === "updated") {
          const { status, error } = query.state;
          if (event.action.type === "fetch") {
            began.set(query, marker());
            // A failure stays on the screen while the app asks again by itself.
            const failure = failures.get(query);
            if (status === "pending" && failure && !dependencies.acting())
              query.setState({ status: "error", error: failure });
          } else if (status === "error" && error) failures.set(query, error);
          else failures.delete(query);
          if (query.meta?.signal) {
            const { action } = event;
            if (action.type === "error" && judge(action.error) === "silent")
              lost();
            else if (action.type === "error") signal.answered();
            else if (action.type === "success" && !action.manual)
              signal.answered();
          }
        }
        if (type === "removed") behind.delete(query);
        // The page moved on from the read that would have said who it is.
        if (type === "observerRemoved" && cover.get())
          queueMicrotask(() => {
            if (cover.get() && !askers().length) reveal(undefined);
          });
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
