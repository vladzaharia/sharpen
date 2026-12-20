import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { refreshAgenda } from "./refresh";

it("replaces an unfinished first read after the last set is saved", async () => {
  const client = new QueryClient();
  const queryKey = ["workshop", "club", "player", "device", "scope"];
  let finish!: (result: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const requests: AbortSignal[] = [];
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: ({ signal }) => {
      requests.push(signal);
      return requests.length === 1 ? pending : "finished";
    },
  });
  const stop = observer.subscribe(() => {});
  try {
    expect(requests).toHaveLength(1);
    const refresh = refreshAgenda(client, queryKey);
    finish("last set");
    await refresh;
    expect(requests[0]?.aborted).toBe(true);
    expect(requests).toHaveLength(2);
    expect(client.getQueryData(queryKey)).toBe("finished");
  } finally {
    stop();
    client.clear();
  }
});
