import type { QueryClient, QueryKey } from "@tanstack/react-query";

// Invalidation alone joins an unfinished first read, which can predate a
// saved set. Discard that read before asking for the new phone plan.
export async function refreshAgenda(client: QueryClient, queryKey: QueryKey) {
  const target = { queryKey, exact: true };
  await client.cancelQueries(target);
  await client.invalidateQueries(target);
}
