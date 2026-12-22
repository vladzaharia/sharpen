import type { Holder } from "./person";

/** One saved answer. */
export type SavedRecord = {
  key: string;
  of: "person" | "team";
  names: boolean;
  person: string;
  marker: string;
  /** Undefined for what belongs to no server, such as the list of them. */
  server?: string;
  team?: string;
  /** Every team whose data is in it. */
  teams: string[];
  version: number;
  savedAt: number;
  confirmedAt: number;
  until: number;
  kept: unknown;
};

/** Where one person's records are. Every method may reject; `saved` never does. */
export type Shelf = {
  get(key: string): Promise<SavedRecord | undefined>;
  put(record: SavedRecord): Promise<void>;
  /** Deletes every record that `gone` names, in one step. */
  drop(gone: (record: SavedRecord) => boolean): Promise<void>;
  servers(): Promise<string[]>;
};

export type Wanted = Pick<SavedRecord, "key" | "server" | "version">;
export type Part =
  | { key: string }
  | { server: string }
  | { server: string; team: string }
  /** The records that are one team's, unless it is one of `only`. */
  | { server: string; only: string[] }
  | { server: string; names: true };

const inPart = (record: SavedRecord, part: Part) => {
  if ("key" in part) return record.key === part.key;
  if (record.server !== part.server) return false;
  if ("names" in part) return record.names;
  if ("only" in part)
    return record.of === "team" && !part.only.includes(record.team ?? "");
  if ("team" in part) return record.teams.includes(part.team);
  return true;
};

/** A record that this person may still see at `now`. */
export const isCurrent = (
  record: SavedRecord,
  { person, marker, confirmedAt }: Holder,
  now: number,
) =>
  record.person === person &&
  record.marker === marker &&
  now < record.until &&
  // A clock that was turned back proves nothing about the age.
  now >= record.savedAt &&
  now >= confirmedAt;

/** The saved answers of the person `holder` names. Without a working database it holds nothing. */
export function createSaved(
  shelf: (holder: Holder) => Shelf,
  now: () => number,
) {
  return {
    async read(holder: Holder, wanted: Wanted) {
      try {
        const store = shelf(holder);
        const record = await store.get(wanted.key);
        if (!record) return undefined;
        if (
          isCurrent(record, holder, now()) &&
          record.server === wanted.server &&
          record.version === wanted.version
        )
          return record;
        await store.drop((other) => other.key === wanted.key);
      } catch {}
      return undefined;
    },
    /** The record as it is, whoever may see it. */
    find: (holder: Holder, key: string) =>
      Promise.resolve()
        .then(() => shelf(holder).get(key))
        .catch(() => undefined),
    async write(
      holder: Holder,
      record: Omit<
        SavedRecord,
        "person" | "marker" | "savedAt" | "confirmedAt"
      >,
    ) {
      try {
        // What has ended by now is not written, and its older copy goes.
        if (!(now() < record.until))
          return await shelf(holder).drop(({ key }) => key === record.key);
        await shelf(holder).put({
          ...record,
          person: holder.person,
          marker: holder.marker,
          savedAt: now(),
          confirmedAt: holder.confirmedAt,
        });
      } catch {
        // A full or closed database keeps what it had.
      }
    },
    /** False when the part may still be there. */
    async drop(holder: Holder, part: Part) {
      try {
        await shelf(holder).drop((record) => inPart(record, part));
        return true;
      } catch {
        return false;
      }
    },
    /** Deletes what has ended. */
    async sweep(holder: Holder) {
      try {
        const at = now();
        await shelf(holder).drop((record) => !isCurrent(record, holder, at));
      } catch {}
    },
    servers: (holder: Holder) =>
      Promise.resolve()
        .then(() => shelf(holder).servers())
        .catch(() => [] as string[]),
  };
}
export type Saved = ReturnType<typeof createSaved>;
