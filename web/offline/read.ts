import {
  type QueryFunctionContext,
  type QueryKey,
  queryOptions,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { offlineOf } from "./attached";
import type { Keep, KeptPart } from "./policy";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: {
      /** Whose team a read that is not kept belongs to, from what it showed: a refusal then drops that team's unsent changes. */
      team?(shown: unknown): string | undefined;
      /** A read that is not kept and still says whether there is a signal. */
      signal?: true;
    };
  }
}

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

/**
 * A read whose screen needs more than may be kept. `whole` waits for the server;
 * `saved` is what the phone keeps of it, for the part of the screen that can stand alone.
 */
export function readPart<Data, Part, Fields, const Key extends QueryKey>({
  keep,
  queryFn,
  ...options
}: ReadOptions<Data, Key> & { keep: KeptPart<Data, Part, Fields> }) {
  const { queryKey } = options;
  return {
    whole: queryOptions<Data, Error, Data, Key>({
      ...options,
      queryFn,
      persister: (_, context) => {
        const ask = () => queryFn(context);
        return (
          offlineOf(context.client)?.fresh({ keep, queryKey, ask }) ?? ask()
        );
      },
    }),
    saved: queryOptions({
      queryKey: [...queryKey, "saved"],
      networkMode: "always",
      queryFn: async ({ client }) =>
        (await offlineOf(client)?.lookup({ keep, queryKey }))?.data ?? null,
    }),
  };
}
export type Ahead<Data, Fields, Key extends QueryKey> = {
  queryKey: Key;
  queryFn(context: QueryFunctionContext<Key>): Promise<Data>;
  keep: Keep<Data, Fields>;
};
