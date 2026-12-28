import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../client";
import { rateSender } from "./rate-send";
import { Rated, RateProvider } from "./rated";

const post = vi.hoisted(() => vi.fn());
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  post,
}));
vi.mock("./rate", async (original) => ({
  ...(await original<typeof import("./rate")>()),
  Rate: (props: {
    subject: string;
    value?: { verdict: string };
    reasons: string[];
  }) => (
    <i>
      {props.subject}|{props.value?.verdict}|{props.reasons.join()}
    </i>
  ),
}));

const at = { guild: "g", team: "t", staff: false, csrf: () => "c" };
const all = ["workshop", "g", "player", "hone", "t"];
const one = [...all, "game", "x"];
const up = { verdict: "up" } as const;

describe("A thumb’s write", () => {
  let client: QueryClient;
  let read: ReturnType<typeof vi.spyOn>;
  const mine = (key: readonly string[]) =>
    client.getQueryData<{ rate: { mine: object } }>(key)?.rate.mine;

  beforeEach(() => {
    post.mockReset();
    client = new QueryClient();
    for (const key of [all, one])
      client.setQueryData(key, { rate: { mine: { "play:b": up } } });
    read = vi.spyOn(client, "invalidateQueries");
  });

  it("goes into every cached read of the team and reads nothing again", async () => {
    post.mockResolvedValue({ rating: up });
    const sender = rateSender(client, at, "play:a");
    expect(await sender.send(up)).toBe(true);
    expect(post).toHaveBeenCalledWith("/api/player/hone/rating", "g", "c", {
      team: "t",
      subject: "play:a",
      verdict: "up",
    });
    for (const key of [all, one])
      expect(mine(key)).toEqual({ "play:a": up, "play:b": up });
    expect(read).not.toHaveBeenCalled();
    sender.leave();
    expect(read).toHaveBeenCalledWith({ queryKey: all });
  });

  it("removes a rating that was taken back, for the bench on its own path", async () => {
    post.mockResolvedValue({ rating: null });
    await rateSender(client, { ...at, staff: true }, "play:b").send({
      verdict: null,
    });
    expect(post.mock.calls[0]?.[0]).toBe("/api/gameday/hone/rating");
    // The player’s reads are another surface.
    expect(mine(all)).toEqual({ "play:b": up });
    await rateSender(client, at, "play:b").send({ verdict: null });
    expect(mine(all)).toEqual({});
  });

  it("reads again after a write that lands once the answer is left", async () => {
    let land: (reply: object) => void = () => {};
    post.mockReturnValue(
      new Promise((done) => {
        land = done;
      }),
    );
    const sender = rateSender(client, at, "play:a");
    const sent = sender.send(up);
    sender.leave();
    expect(read).not.toHaveBeenCalled();
    land({ rating: up });
    await sent;
    expect(read).toHaveBeenCalledOnce();
  });

  it("leaves an answer nobody rated without a read", () => {
    rateSender(client, at, "play:a").leave();
    expect(read).not.toHaveBeenCalled();
  });

  it("hands a refusal to the thumb, and reads again at once when the answer is gone", async () => {
    const sender = rateSender(client, at, "play:a");
    post.mockRejectedValueOnce(new ApiError("Too many", 429));
    await expect(sender.send(up)).rejects.toThrow("Too many");
    expect(read).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(new ApiError("Gone", 404));
    await expect(sender.send(up)).rejects.toThrow("Gone");
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("A write in a session that is over", () => {
  const start = () => {
    const client = new QueryClient();
    const read = vi.spyOn(client, "invalidateQueries");
    let csrf = "c";
    const sender = rateSender(client, { ...at, csrf: () => csrf }, "play:a");
    post.mockReset();
    post.mockRejectedValueOnce(new ApiError("Sign in first.", 401));
    return { read, sender, renew: () => (csrf = "d") };
  };

  it("reads again on return, and goes with the new session's token", async () => {
    const { read, sender, renew } = start();
    await expect(sender.send(up)).rejects.toThrow("Sign in first.");
    expect(read).not.toHaveBeenCalled();
    dispatchEvent(new Event("focus"));
    dispatchEvent(new Event("focus"));
    expect(read).toHaveBeenCalledExactlyOnceWith({ queryKey: all });
    renew();
    post.mockResolvedValue({ rating: up });
    await sender.send(up);
    expect(post.mock.lastCall?.[2]).toBe("d");
    sender.leave();
  });

  it("reads nothing on return once the answer is left", async () => {
    const { read, sender } = start();
    await expect(sender.send(up)).rejects.toThrow("Sign in first.");
    sender.leave();
    dispatchEvent(new Event("focus"));
    expect(read).not.toHaveBeenCalled();
  });
});

describe("Where the thumbs stand", () => {
  const page = (rate: boolean, own?: boolean, subject?: string) =>
    html(
      <QueryClientProvider client={new QueryClient()}>
        <RateProvider
          data={{
            csrf: "c",
            ...(rate && {
              rate: {
                mine: { "play:a": up },
                last: { drills: [], topics: [] },
                first: { drills: [], topics: [] },
              },
            }),
          }}
          guild="g"
          team="t"
          staff={false}
        >
          <Rated kind="play" subject={subject} own={own}>
            <p>Seen</p>
          </Rated>
        </RateProvider>
      </QueryClientProvider>,
    );

  it("draws none for a viewer who rates nothing, or without an answer to rate", () => {
    expect(page(false, true, "play:a")).toBe("<p>Seen</p>");
    expect(page(true, true)).toBe("<p>Seen</p>");
  });

  it("offers Not me only on an answer about the reader", () => {
    expect(page(true, true, "play:a")).toContain(
      "<p>Seen</p><i>play:a|up|notMe,didntHappen,notUseful</i>",
    );
    expect(page(true, false, "play:c")).toContain(
      "<i>play:c||didntHappen,notUseful</i>",
    );
  });
});
