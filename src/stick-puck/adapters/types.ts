import type {
  DateRange,
  Pack,
  Rink,
  Session,
  SessionKind,
  SourceRequest,
} from "../types";

/** How long a source waits before it is asked again: every hour when its sessions carry spots, else every 6 hours. */
export const REFRESH = { spots: 3_600_000, plain: 21_600_000 } as const;

/** One booking system: everything the feed, the packs and the bot page know about it. A new system is one file that exports one of these, plus one line in `ADAPTERS` (adapters/index.ts). */
export type AdapterDescriptor<
  Id extends string,
  C extends { adapter: Id },
> = AdapterBase<Id, C> & Paging;

/** A system that pages says how many pages one request may run to; one that does not has none of these. */
type Paging =
  | {
      /** Pages one request may run to; more is a failure. */
      maxPages: number;
      /** The request for the following page, or null after the last; throws when the page says nothing of the last. */
      next(request: SourceRequest, body: string): SourceRequest | null;
      /** One document from the pages of a paged request, so parse can pair across pages. */
      merge?(bodies: string[]): string;
    }
  | { maxPages?: undefined; next?: undefined; merge?: undefined };

type AdapterBase<Id extends string, C extends { adapter: Id }> = {
  id: Id;
  /** What people read: "DaySmart Recreation". */
  name: string;
  /** Bot page: what it asks of this site beyond a few requests a day, as the rest of "…, which it …". `{every}` stands for its spots refresh period. Absent when nothing more. */
  botLine?: string;
  /** Bot page: what waits after an error, as "that schedule, those games or that team". Present with `botLine`. */
  botWait?: string;
  /** Registrable domains this system's hosts end with: "perfectmind.com". Names it in the source check. */
  domains: readonly string[];
  /** The exact hosts one config's requests go to. */
  hostsOf(config: C): readonly string[];
  refreshMs: { spots: number; plain: number };
  /** Its sessions can carry spots: the feed refreshes them at `refreshMs.spots`. */
  reportsSpots: boolean;
  /** Pack validation: a stored or declared source config of this system, with no key it does not know. */
  isConfig(value: unknown): value is C;
  /** Each request carries `adapter: id`. */
  plan(rinks: Rink[], range: DateRange): SourceRequest[];
  /** Throws on an unreadable payload. */
  parse(
    rinks: Rink[],
    body: string,
    pack: Pack,
    kinds: readonly SessionKind[],
  ): Session[];
};

/** A config value as a plain record to read its fields, else null. */
export const recordOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;

/** The config's keys are all in `keys`: a typo is not a config. */
export const hasOnly = (
  value: Record<string, unknown>,
  keys: readonly string[],
) => Object.keys(value).every((key) => keys.includes(key));
