import {
  type QueryFunctionContext,
  type QueryKey,
  queryOptions,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { offlineOf } from "./attached";
import type { Keep } from "./policy";

type ReadOptions<Data, Key extends QueryKey> = Omit<
  UseQueryOptions<Data, Error, Data, Key>,
  "queryFn" | "persister" | "networkMode" | "meta" | "queryKeyHashFn"
> & {
  queryKey: Key;
  queryFn(context: QueryFunctionContext<Key>): Promise<Data>;
};

/** The only way a screen defines a read. Without `keep` it does not compile. */
export function read<Data, Fields, Key extends QueryKey>({
  keep,
  queryFn,
  ...options
}: ReadOptions<Data, Key> & { keep: Keep<Data, Fields> }) {
  return {
    ...queryOptions<Data, Error, Data, Key>({
      ...options,
      queryFn,
      ...(keep !== "never" && {
        // A request without a signal fails at once, and the saved copy answers.
        networkMode: "always",
        refetchOnReconnect: options.refetchOnReconnect ?? true,
        persister: (_, context, query) => {
          const ask = () => queryFn(context);
          return (
            offlineOf(context.client)?.answer(
              { keep, queryKey: context.queryKey, ask },
              query,
            ) ?? ask()
          );
        },
      }),
    }),
    /** What fetching ahead needs. */
    ahead: { queryKey: options.queryKey, queryFn, keep },
  };
}
export type Ahead<Data, Fields, Key extends QueryKey> = {
  queryKey: Key;
  queryFn(context: QueryFunctionContext<Key>): Promise<Data>;
  keep: Keep<Data, Fields>;
};
