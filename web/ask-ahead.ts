import type { QueryClient } from "@tanstack/react-query";
import { serversQuery } from "./client";
import { pageApp } from "./offline/files";

/**
 * The first thing a player app asks for is which servers are yours. It is asked here, beside the
 * page's code, instead of after it. The page's own queries join the same requests.
 */
export function askAhead(client: QueryClient, url: URL) {
  const app = pageApp(url);
  if (app !== "player" && app !== "gameday") return;
  void client.prefetchQuery(serversQuery());
  void client.prefetchQuery(serversQuery(true));
}
