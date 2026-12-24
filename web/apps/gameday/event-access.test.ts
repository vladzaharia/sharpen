import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { dropReads, refreshEvents, viewerKey } from "./event-access";

it("never lets a read asked before a save stand after it", async () => {
  const client = new QueryClient();
  const answers: ((version: number) => void)[] = [];
  const queryKey = viewerKey("guild", "t1", {
    discordId: "1",
    personId: "p1",
  } as Parameters<typeof viewerKey>[2]);
  // The first read is asked, a save is answered, and only then the read comes back.
  const observer = new QueryObserver<number>(client, {
    queryKey,
    queryFn: () =>
      new Promise((resolve) => {
        answers.push(resolve);
      }),
  });
  const leave = observer.subscribe(() => {});
  expect(answers).toHaveLength(1);
  await dropReads(client, "guild", "t1");
  const refreshed = refreshEvents(client, "guild", "t1");
  expect(answers).toHaveLength(2);
  answers[1]?.(4);
  answers[0]?.(3);
  await refreshed;
  expect(client.getQueryData(queryKey)).toBe(4);
  leave();
  client.clear();
});
