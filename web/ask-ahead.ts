import type { QueryClient } from "@tanstack/react-query";
import { serversQuery } from "./client";
import { pageApp } from "./offline/files";
import { currentMarker } from "./offline/marker";

/**
 * The first thing a player app asks for is which servers are yours. It is asked here, beside the
 * page's code, instead of after it. The page's own queries join the same requests.
 *
 * Without the session marker each of the two answers would make its own, and the page would then
 * empty its queries and ask again.
 */
export function askAhead(client: QueryClient, url: URL) {
  const app = pageApp(url);
  if ((app !== "player" && app !== "gameday") || !currentMarker()) return;
  void client.prefetchQuery(serversQuery());
  void client.prefetchQuery(serversQuery(true));
}
