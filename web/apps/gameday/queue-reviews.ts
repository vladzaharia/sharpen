import { useCallback, useState } from "react";
import { loadOps, type Op, type QueueStore } from "../queue-store";

/** An answer requiring a decision must survive the page that received it. */
export function useReviews<T extends object>(name: string) {
  const [records, setRecords] = useState<(Op & { payload: T })[]>([]);
  const load = useCallback(
    async (store: QueueStore) => {
      const { ops } = await loadOps(store, name);
      setRecords(ops as (Op & { payload: T })[]);
    },
    [name],
  );
  const save = useCallback(
    async (store: QueueStore, op: Op, payload: T) => {
      await store.append(name, {
        opId: `review:${op.opId}`,
        at: Date.now(),
        payload,
        ...(op.team ? { team: op.team } : {}),
      });
      await load(store);
    },
    [load, name],
  );
  const remove = useCallback(
    async (store: QueueStore, opId: string) => {
      await store.remove(name, opId);
      await load(store);
    },
    [load, name],
  );
  return { load, save, remove, records };
}
