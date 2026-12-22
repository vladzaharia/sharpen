import type { QueryClient } from "@tanstack/react-query";
import type { Offline } from "./client";

const attached = new WeakMap<QueryClient, Offline>();

export const attach = (client: QueryClient, offline: Offline) =>
  void attached.set(client, offline);

/** The offline store of a query client. A client that was given none keeps nothing. */
export const offlineOf = (client: QueryClient) => attached.get(client);
