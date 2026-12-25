import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
  vi.stubGlobal("navigator", { onLine: true, platform: "", userAgent: "" });
});
const { ApiError } = await import("../../client");
const { useEventQueue } = await import("./events");
const { viewerKey } = await import("./event-access");

afterAll(() => vi.unstubAllGlobals());

type Queue = ReturnType<typeof useEventQueue>;
function Session({
  session,
  made,
}: {
  session: Parameters<typeof useEventQueue>[0];
  made: (queue: Queue) => void;
}) {
  made(useEventQueue(session));
  return null;
}

it("answers a refused change only once the events are read again", async () => {
  const viewer = { discordId: "me", personId: "p1" };
  const client = new QueryClient();
  const reads: ((game: number) => void)[] = [];
  const events = new QueryObserver(client, {
    queryKey: viewerKey("g1", "t1", viewer),
    queryFn: () => new Promise<number>((resolve) => reads.push(resolve)),
  });
  const stop = events.subscribe(() => {});
  reads[0]?.(2245);
  await vi.waitFor(() => expect(events.getCurrentResult().data).toBe(2245));

  let queue: Queue | undefined;
  renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Session
        session={{
          guild: "g1",
          team: "t1",
          viewer,
          ready: true,
          post: async () => {
            throw new ApiError("The game time changed.", 400);
          },
        }}
        made={(value) => {
          queue = value;
        }}
      />
    </QueryClientProvider>,
  );
  // What the form reads the moment it is told: it sends from that next.
  const told = (queue as Queue)
    .send({
      action: "event-edit",
      team: "t1",
      eventId: "drinks",
      expectedVersion: 2,
      gameId: "g1",
    })
    .then((saved) => [saved.kind, events.getCurrentResult().data]);
  await vi.waitFor(() => expect(reads).toHaveLength(2));
  reads[1]?.(2300);
  await expect(told).resolves.toEqual(["refused", 2300]);
  stop();
});
