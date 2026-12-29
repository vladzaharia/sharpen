import {
  type HistoryLocation,
  useLocation,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useCallback, useRef } from "react";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch } from "../../workspace";
import { honeEntry, honeHistory, type Visit } from "./data";
import { dated, honeSearch, reviewTarget } from "./links";
import type { Inner, Move, Nested } from "./pages";
import { type Origin, saveOrigin } from "./return";

declare module "@tanstack/react-router" {
  interface HistoryState {
    honeStep?: { key?: string; up: number };
  }
}

type Entry = { visit: Visit; inner?: Inner; origin?: Origin; parent?: string };

type Held = { who?: string; entries: Map<string, Entry> };

/** What one person opened in the workspace is nobody else's. */
export function ownEntries(held: Held, who?: string) {
  if (held.who !== who) {
    held.who = who;
    held.entries.clear();
  }
  return held.entries;
}

/** A choice made in place replaces the entry of the same page. It keeps the
 * very same return position, so the page is not restored a second time. */
export function chosenInPlace(
  from: Entry,
  visit: Visit,
  target: Visit,
  mode: Move,
): Entry {
  return mode === "replace" && target.page === visit.page
    ? { visit: target, origin: from.origin }
    : { visit: target };
}

/** A drill started from outside training, until the page that runs it opens.
 * It is held here: an address never starts a clock, and nor does a reload. */
let starting: number | undefined;
export function startOnArrival(drill: number) {
  starting = drill;
}

function entryKey(state: HistoryLocation["state"]) {
  return state.honeStep?.key ?? state.__TSR_key ?? state.key ?? "initial";
}

/** Browser history owns every visit. The mounted workspace can additionally
 * restore focus, unsaved setup and playback without serializing them into a
 * link or browser storage. A fresh visit always resolves from the URL. */
export function useHoneHistory(guild: string, team: string, who?: string) {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const { hash, state } = useLocation();
  const isCurrent = useCurrentPage();
  const pane = useRef<HTMLDivElement>(null);
  const held = useRef<Held>({ who, entries: new Map() });
  const entries = ownEntries(held.current, who);
  const index = state.__TSR_index;
  const up = state.honeStep?.up ?? 0;
  const key = entryKey(state);
  let entry = entries.get(key);
  const linked = entry?.visit ?? honeEntry(search, hash);
  if (!entry && starting !== undefined && linked.page === starting) {
    starting = undefined;
    entry = { visit: { ...linked, run: true } };
    entries.set(key, entry);
  }
  const visit = entry?.visit ?? linked;

  function move(target: Visit, next: Entry, from: Entry, mode: Move = "push") {
    if (!isCurrent()) return;
    const destination = dated(reviewTarget(from.visit, target));
    // Another page than the asked one starts without that page's own state.
    if (destination.page !== target.page) next = { visit: destination };
    else if (next.visit === target) next = { ...next, visit: destination };
    // A date chosen on a page with tabs is a page of its own: Back returns there.
    if (mode === "tab" && destination.page === "date" && visit.page !== "date")
      mode = "push";
    const replace = mode === "replace";
    const cache = entries;
    const id = crypto.randomUUID();
    cache.set(key, from);
    cache.set(id, { ...next, parent: mode === "push" ? key : entry?.parent });
    // Keep a bounded set of recent return positions. Older visits still
    // have a complete browser URL and can be rebuilt after eviction.
    while (cache.size > 64) cache.delete(cache.keys().next().value ?? "");
    const distance = replace ? up : mode === "tab" ? up && up + 1 : 1;
    void router.navigate({
      to: ".",
      search: scopedSearch(search, guild, { team, ...honeSearch(destination) }),
      state: {
        honeVisit: state.honeVisit,
        honeStep: { key: id, up: distance },
      },
      replace,
      resetScroll: false,
    });
  }

  function select(target: Visit, mode: "tab" | "replace" = "tab") {
    const from = { ...entry, visit };
    move(target, chosenInPlace(from, visit, target, mode), from, mode);
  }

  function navigate(
    action: Parameters<typeof honeHistory>[1],
    filters?: Visit["filters"],
  ) {
    const base = filters ? { ...visit, filters } : visit;
    const updated = honeHistory([base], action);
    const target = updated.at(-1) ?? { page: "hub" };
    if (updated.length === 1) {
      return select(target);
    }
    move(
      target,
      { visit: target },
      {
        ...entry,
        visit: updated[0] ?? base,
        origin: saveOrigin(pane.current),
        ...(typeof action === "object" &&
          "fromReview" in action && {
            inner: { review: action.fromReview.current },
          }),
      },
    );
  }
  function back() {
    if (!isCurrent()) return;
    if (up > 0 && up <= index) {
      router.history.go(-up);
      return;
    }
    // A pasted link has no in-app parent. Keep its Back button inside Hone.
    const parent: Visit =
      visit.page === "scrimmages" && visit.at !== undefined
        ? { page: "scrimmages", game: visit.game, detail: visit.detail }
        : { page: "hub" };
    move(parent, { visit: parent }, { visit }, "replace");
  }
  // A practice draft belongs to its mounted workspace. The same link can
  // appear twice in history with different drafts, so compare the visits.
  const protectPlan = useCallback<Nested["protectPlan"]>(
    (confirm, session) =>
      router.history.block({
        enableBeforeUnload: true,
        blockerFn: ({ currentLocation, nextLocation }) => {
          // A session stands over its own page at the same address, so going
          // back from it to that page is told apart by the history entry.
          if (
            currentLocation.href === nextLocation.href &&
            currentLocation.state.honeVisit === nextLocation.state.honeVisit &&
            (!session ||
              entryKey(currentLocation.state) === entryKey(nextLocation.state))
          )
            return false;
          const current = held.current.entries.get(
            entryKey(currentLocation.state),
          );
          const next = held.current.entries.get(entryKey(nextLocation.state));
          if (
            !session &&
            next?.inner?.practice &&
            next.visit === current?.visit
          )
            return false;
          return confirm();
        },
      }),
    [router],
  );
  const parent = entry?.parent ? entries.get(entry.parent) : undefined;
  const nested: Nested = {
    protectPlan,
    current: entry?.inner,
    previous: parent?.inner,
    fromHome: parent ? parent.visit.page === "hub" : up === 0,
    open: (target, inner, from, mode) =>
      move(
        target,
        { ...entry, visit, inner },
        { ...entry, visit, inner: from },
        mode,
      ),
  };
  return { pane, visit, origin: entry?.origin, navigate, select, back, nested };
}
