import type { QueryClient } from "@tanstack/react-query";
import { ownsQueue } from "../apps/queue-store";
import { buildQueryClient, leaveSession, verdictOn } from "../query-client";
import { createOffline } from "./client";
import type { SavedRecord, Shelf } from "./saved";

/** A change that waits, by the Discord id of who made it or, as sub queues once did, by their person in the server. */
type Waiting = { server: string; team?: string; who?: string; person?: string };

/** A phone's storage for tests: what is on it outlives a tab, and two tabs share it. */
export function testPhone() {
  const shelves = new Map<string, Map<string, SavedRecord>>();
  const notes = new Map<string, string>();
  const queue: Waiting[] = [];
  const tabs: (() => void)[] = [];
  const phone = {
    marker: "marker-of-a" as string | undefined,
    shelves,
    notes,
    queue,
    /** Set to make the database fail, as a full or blocked one does. */
    broken: false,
    /** Set to make the database never answer, as a hanging one does. */
    stuck: undefined as Promise<never> | undefined,
    left: 0,
    /** Tells every open page that the person is back, or that another tab changed the note. */
    returned: () => tabs.forEach((run) => void run()),
    /** What was removed beside the answers, in order. */
    removed: [] as string[],
    /** One entry for each time the phone app was told somebody is confirmed: what had been removed by then. */
    told: [] as string[],
    /** What clearing the queue waits for. */
    emptied: Promise.resolve(),
    /** Runs before an answer is written; it may take its time. */
    onPut: (): unknown => undefined,
    /** Runs while the phone app clears; it may take its time. */
    onDevice: (): unknown => undefined,
    /** Set while an earlier clear never reached the phone app: how it is sent again. */
    owed: undefined as ((kept: boolean) => unknown) | undefined,
    /** Set once the server asked for a newer build. */
    outdated: false,
    /** Set while the person has just tapped something. */
    acting: false,
    records: () =>
      [...shelves.values()].flatMap((shelf) => [...shelf.values()]),
    text: () =>
      JSON.stringify([
        [...shelves].map(([name, shelf]) => [name, [...shelf]]),
        [...notes],
      ]),
    /** One open page. A new one is a new start of the app. */
    tab() {
      const offline = createOffline({
        notes: () => ({
          getItem: (name) => notes.get(name) ?? null,
          setItem: (name, value) => void notes.set(name, value),
          removeItem: (name) => void notes.delete(name),
        }),
        shelf(person): Shelf {
          const open = () => {
            if (phone.broken) throw new Error("QuotaExceededError");
            const shelf = shelves.get(person) ?? new Map<string, SavedRecord>();
            shelves.set(person, shelf);
            return shelf;
          };
          return {
            get: async (key) => {
              await phone.stuck;
              return structuredClone(open().get(key));
            },
            put: async (record) => {
              await phone.stuck;
              await phone.onPut();
              open().set(record.key, structuredClone(record));
            },
            drop: async (gone) => {
              await phone.stuck;
              const shelf = open();
              for (const [key, record] of shelf)
                if (gone(record)) shelf.delete(key);
            },
            servers: async () => {
              await phone.stuck;
              const servers = [...open().values()].flatMap(
                (r) => r.server ?? [],
              );
              return [...new Set(servers)];
            },
          };
        },
        async removeShelves(keep) {
          await phone.stuck;
          for (const name of shelves.keys())
            if (name !== keep()) shelves.delete(name);
        },
        marker: () => phone.marker,
        now: () => Date.now(),
        after(ms, run) {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
        visible: () => true,
        acting: () => phone.acting,
        queue: {
          async clear() {
            await phone.emptied;
            queue.splice(0);
          },
          drop: async (server, team) =>
            void queue.splice(
              0,
              Infinity,
              ...queue.filter(
                (op) => op.server !== server || (team && op.team !== team),
              ),
            ),
          async keepOnly(server, viewer) {
            await phone.emptied;
            const named = ({ server, who, person }: Waiting) =>
              who
                ? `sharpen-queue:gameday:${server}:${who}`
                : `sharpen-queue:gameday-subs:${server}:${person}`;
            queue.splice(
              0,
              Infinity,
              ...queue.filter((op) => ownsQueue(named(op), server, viewer)),
            );
            return queue.some(({ who }) => who === viewer.discordId);
          },
        },
        onReturn: (run) => void tabs.push(run),
        files: async () => void phone.removed.push("files"),
        device: {
          async clear(kept) {
            phone.removed.push(
              kept ? "device, but for the site's data" : "device",
            );
            await phone.onDevice();
          },
          again: async (kept) => void (await phone.owed?.(kept)),
          confirmed: () => void phone.told.push(phone.removed.join()),
        },
        outdated: () => phone.outdated,
        judge: verdictOn,
        onLeft(asking, answered) {
          phone.left++;
          leaveSession(client, asking, answered);
        },
      });
      const client: QueryClient = buildQueryClient(offline);
      return { offline, client };
    },
  };
  return phone;
}
export type TestPhone = ReturnType<typeof testPhone>;
