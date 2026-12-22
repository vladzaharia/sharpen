import { afterEach, expect, it, vi } from "vitest";
import { MARKER_COOKIE, MARKER_LENGTH } from "../src/core/marker";

const KIM = "200000000000000001";
const ICE = "100000000000000001";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("gives the phone app an owed clear again, and word of who is confirmed", async () => {
  const sent: { action: string; otherPerson?: boolean }[] = [];
  const notes = new Map([["sharpen-clear-owed", "1"]]);
  const port = {
    onmessage: undefined as ((event: { data: string }) => void) | undefined,
    postMessage(text: string) {
      const { id, ...message } = JSON.parse(text);
      sent.push(message);
      port.onmessage?.({ data: JSON.stringify({ v: 1, id, ok: true }) });
    },
  };
  const host = { sharpenDevice: port, setTimeout, clearTimeout };
  vi.stubGlobal("window", Object.assign(host, { self: host, top: host }));
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
  vi.stubGlobal("document", {
    cookie: `${MARKER_COOKIE}=${"a".repeat(MARKER_LENGTH)}`,
    visibilityState: "visible",
    addEventListener() {},
  });
  Object.assign(host, { addEventListener() {} });
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => notes.get(name) ?? null,
    setItem: (name: string, value: string) => void notes.set(name, value),
    removeItem: (name: string) => void notes.delete(name),
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({
      csrf: "token",
      guildId: ICE,
      enabledModules: [],
      teams: [],
      hollows: [],
      profile: { discord_id: KIM, person: null, reservations: [], history: [] },
    }),
  );
  const { queryClient } = await import("./query-client");
  const { profileQuery } = await import("./client");

  await queryClient.fetchQuery(profileQuery(ICE));

  await vi.waitFor(() =>
    expect(sent).toEqual([
      { v: 1, action: "clear", otherPerson: true },
      { v: 1, action: "confirmed" },
    ]),
  );
  expect(notes.has("sharpen-clear-owed")).toBe(false);
  queryClient.clear();
});
