import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ClipMarker } from "../../../../src/team/coaching/topics";
import { ApiError, endpoint, request } from "../../../client";
import type { MomentPart } from "./moments";

type Pictures = Record<string, string>;
type LoadStills = (ids: string[], signal: AbortSignal) => Promise<Pictures>;

/** What the server takes in one request. */
const PER_REQUEST = 24;
const LARGE = 4;
const GAMES = 4;
/** After a failure without a time of its own. */
const PAUSE = 60_000;

// The allowance belongs to the person, so a screen opened next waits as well.
let quiet = 0;

/** The pictures of one open screen. They stay in memory and go with it. */
export class StillBook {
  private held = new Map<string, string>();
  private refused = new Set<string>();
  private wanted = new Map<string, number>();
  private listeners = new Set<() => void>();
  private asking?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly load: LoadStills,
    /** Whose pictures these are. Somebody else gets a book of their own. */
    readonly person: string,
  ) {}

  picture = (id: string | undefined) =>
    id === undefined ? undefined : this.held.get(id);

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Asks for these with whatever else comes near in the same tick. */
  want(ids: string[]) {
    for (const id of ids) this.wanted.set(id, (this.wanted.get(id) ?? 0) + 1);
    this.plan();
    return () => {
      for (const id of ids) {
        const left = (this.wanted.get(id) ?? 0) - 1;
        if (left > 0) this.wanted.set(id, left);
        else this.wanted.delete(id);
      }
    };
  }

  /** The screen closed or belongs to somebody else. */
  clear() {
    this.asking?.abort();
    this.asking = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    window.removeEventListener("online", this.plan);
    this.held.clear();
    this.refused.clear();
    this.tell();
  }

  private tell() {
    for (const listener of this.listeners) listener();
  }

  private next() {
    const ids: string[] = [];
    const games = new Set<string>();
    let large = 0;
    for (const id of this.wanted.keys()) {
      if (this.held.has(id) || this.refused.has(id)) continue;
      const source = id.slice(0, id.indexOf("."));
      const game = source.startsWith("game-") && !games.has(source);
      if (game && games.size === GAMES) continue;
      if (id.endsWith(".l") && large === LARGE) continue;
      if (game) games.add(source);
      if (id.endsWith(".l")) large++;
      ids.push(id);
      if (ids.length === PER_REQUEST) break;
    }
    return ids;
  }

  private plan = () => {
    if (this.asking || this.timer !== undefined || !this.next().length) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.ask();
      },
      Math.max(0, quiet - Date.now()),
    );
  };

  private async ask() {
    // Another screen may have been told to wait in the meantime.
    if (Date.now() < quiet) return this.plan();
    if (navigator.onLine === false) {
      window.addEventListener("online", this.plan, { once: true });
      return;
    }
    const ids = this.next();
    if (!ids.length) return;
    const asking = new AbortController();
    this.asking = asking;
    try {
      const pictures = await this.load(ids, asking.signal);
      if (this.asking !== asking) return;
      for (const id of ids) {
        const data = Object.hasOwn(pictures, id) && pictures[id];
        if (data) this.held.set(id, `data:image/jpeg;base64,${data}`);
        else this.refused.add(id);
      }
    } catch (error) {
      if (this.asking !== asking) return;
      const known = error instanceof ApiError ? error : undefined;
      if (known && known.status !== 429 && known.status < 500)
        for (const id of ids) this.refused.add(id);
      // Without a signal there is nothing to rest from: `ask` waits for it.
      else if (known || (navigator.onLine as boolean | undefined) !== false)
        quiet = Date.now() + (known?.retryAfter ?? PAUSE);
    }
    this.asking = undefined;
    this.tell();
    this.plan();
  }
}

export const StillsContext = createContext<StillBook | undefined>(undefined);

/** One book for a screen, for `StillsContext`. */
export function useStillBook({
  guild,
  team,
  person,
  staff,
}: {
  guild: string;
  team: string;
  person: string;
  staff: boolean;
}) {
  const book = useMemo(() => {
    const route = `/api/${staff ? "gameday" : "player"}/hone/stills`;
    return new StillBook(async (ids, signal) => {
      const url = endpoint(route, guild, { team, ids: ids.join(",") });
      const reply = await request(url, { signal }, guild);
      return (await reply.json<{ pictures: Pictures }>()).pictures;
    }, person);
  }, [guild, team, person, staff]);
  useEffect(() => () => book.clear(), [book]);
  return book;
}

/** The names of a clip's pictures: small ones for a list, large for the film. */
export const clipStill = (
  { id, stills }: Pick<ClipMarker, "id" | "stills">,
  size: "s" | "l" = "s",
) => ({ picture: stills && `${id}.${stills.at}.${size}` });
export function momentStills({
  id,
  stills,
}: Pick<ClipMarker, "id" | "stills">): Partial<Record<MomentPart, string>> {
  const name = (n?: number) => (n === undefined ? undefined : `${id}.${n}.l`);
  return {
    before: name(stills?.before),
    decision: name(stills?.at),
    after: name(stills?.after),
  };
}
/** A highlight by its place in the recording's list. */
export const highlightStill = (
  replay: string,
  index: number,
  size: "s" | "l" = "s",
) => ({ picture: `${replay}.${index}.${size}` });

/** Put `near` on the element they belong to: they are asked for when it comes
 * near the viewport. Whatever has not come, or never will, is undefined. */
export function useStills<K extends string>(
  names: Partial<Record<K, string>>,
): {
  near: (element: Element | null) => void;
  pictures: Partial<Record<K, string>>;
} {
  const book = use(StillsContext);
  const [element, near] = useState<Element | null>(null);
  const entries = Object.entries(names) as [K, string | undefined][];
  const key = entries.flatMap(([, id]) => id ?? []).join(",");
  useSyncExternalStore(
    useCallback((listener) => book?.subscribe(listener) ?? (() => {}), [book]),
    () => entries.map(([, id]) => (book?.picture(id) ? 1 : 0)).join(""),
    () => "",
  );
  useEffect(() => {
    if (!book || !element || !key) return;
    let release: (() => void) | undefined;
    const observer = new IntersectionObserver(
      (seen) => {
        const inside = !!seen.at(-1)?.isIntersecting;
        if (inside === !!release) return;
        release?.();
        release = inside ? book.want(key.split(",")) : undefined;
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      release?.();
    };
  }, [book, element, key]);
  return {
    near,
    pictures: Object.fromEntries(
      entries.map(([name, id]) => [name, book?.picture(id)]),
    ) as Partial<Record<K, string>>,
  };
}
