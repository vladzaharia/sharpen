import {
  type HistoryState,
  useLocation,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { Search } from "./router";
import { useCurrentPage, useDraftPage } from "./use-current-page";

declare module "@tanstack/react-router" {
  interface HistoryState {
    pageDetail?: {
      field: string;
      index: number;
      depth: number;
      from?: string;
      /** Open in the list itself, which stays where it is. */
      inList?: boolean;
    };
  }
}

/** Resolve implicit defaults once. A pasted link and a return via Back must
 * not depend on the recipient's (or a newly remembered) server and team. */
export function usePageDefaults(defaults: Search) {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const isCurrent = useCurrentPage();
  useEffect(() => {
    if (!isCurrent()) return;
    const missing = Object.entries(defaults).filter(
      ([field, value]) => value !== undefined && search[field] === undefined,
    );
    if (!missing.length) return;
    void router.navigate({
      to: ".",
      search: { ...search, ...Object.fromEntries(missing) },
      state: true,
      hash: true,
      replace: true,
      resetScroll: false,
    });
  }, [defaults, isCurrent, router, search]);
}

/** Change a tab or filter without discarding the enclosing page's selectors. A choice made in a
 * task on top of the page replaces the address: a new entry would be another page and close it. */
export function usePageChange() {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const isCurrent = useCurrentPage();
  return (fields: Search, replace = false) => {
    if (
      !isCurrent() ||
      Object.keys(fields).every((name) => fields[name] === search[name])
    )
      return;
    void router.navigate({
      to: ".",
      search: { ...search, ...fields },
      state: true,
      replace,
      resetScroll: false,
    });
  };
}

type Stamped = HistoryState & { __TSR_index: number };

/** How many steps Close goes back from here. */
const depthOf = (field: string, value: string | undefined, state: Stamped) =>
  value &&
  state.pageDetail?.field === field &&
  state.pageDetail.index === state.__TSR_index
    ? state.pageDetail.depth
    : 0;

/** The state of an entry that opens a detail of `field` over the one that shows `from`. */
export function openedDetail(
  field: string,
  from: string | undefined,
  state: Stamped,
) {
  const depth = depthOf(field, from, state);
  return <T extends Stamped>(prev: T) => ({
    ...prev,
    // A sibling opened from a pasted detail has no list entry either.
    pageDetail: {
      field,
      from,
      depth: from && !depth ? 0 : depth + 1,
      index: prev.__TSR_index + 1,
    },
  });
}

/** A sheet or details column is a page when it identifies a record. Let
 * Back revisit siblings, and let Close return to the list in one step.
 * For a shared link there is no known list entry to go back to. */
export function usePageDetail(field: string, related: string[] = []) {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const { state } = useLocation();
  const isCurrent = useCurrentPage();
  const value = search[field];
  const marker = state.pageDetail;
  const depth = depthOf(field, value, state);
  function open(id: string, extra?: Search) {
    if (
      !isCurrent() ||
      (id === value &&
        Object.entries(extra ?? {}).every(([name, v]) => v === search[name]))
    )
      return;
    void router.navigate({
      to: ".",
      search: { ...search, ...extra, [field]: id },
      state: openedDetail(field, value, state),
      resetScroll: false,
    });
  }
  function close() {
    if (!isCurrent() || !value) return;
    if (depth && depth <= state.__TSR_index) router.history.go(-depth);
    else
      void router.navigate({
        to: ".",
        search: {
          ...search,
          [field]: undefined,
          ...Object.fromEntries(related.map((name) => [name, undefined])),
        },
        state: (prev) => ({ ...prev, pageDetail: undefined }),
        replace: true,
        resetScroll: false,
      });
  }
  function back(parent: string) {
    if (!isCurrent()) return;
    if (
      marker?.from === parent &&
      marker.field === field &&
      marker.index === state.__TSR_index &&
      state.__TSR_index > 0
    )
      router.history.back();
    else
      void router.navigate({
        to: ".",
        search: { ...search, [field]: parent },
        state: true,
        replace: true,
        resetScroll: false,
      });
  }
  return { value, open, close, back };
}

/** Collapse typing into the current visit. A delayed filter can never
 * replace a detail, menu, or another entry that happens to have the same URL. */
export function usePageQuery(field = "q") {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const { markInput, isDraftCurrent } = useDraftPage();
  const value = search[field] ?? "";
  const [draft, setDraft] = useState({ value, text: value });
  if (draft.value !== value) setDraft({ value, text: value });
  const text = draft.text;
  useEffect(() => {
    if (text === value || !isDraftCurrent()) return;
    const timer = setTimeout(() => {
      if (!isDraftCurrent()) return;
      void router.navigate({
        to: ".",
        search: { ...search, [field]: text || undefined },
        replace: true,
        state: true,
        resetScroll: false,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [text, value, field, router, search, isDraftCurrent]);
  function change(text: string) {
    markInput();
    setDraft({ value, text });
  }
  return { value, text, change };
}

/** A search whose typed words are the page's own: they are never written into
 * the address or the history. A link that carries them fills the field once and
 * is then written without them. */
export function useHeldQuery(field = "q") {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const isCurrent = useCurrentPage();
  const linked = search[field];
  const [held, setHeld] = useState("");
  const text = linked ?? held;
  const [value, setValue] = useState(text);
  useEffect(() => {
    if (linked === undefined || !isCurrent()) return;
    setHeld(linked);
    void router.navigate({
      to: ".",
      search: { ...search, [field]: undefined },
      replace: true,
      state: true,
      resetScroll: false,
    });
  }, [linked, field, router, search, isCurrent]);
  // What is read as one search follows the typing once it rests.
  useEffect(() => {
    const timer = setTimeout(() => setValue(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return { value, text, change: setHeld };
}
