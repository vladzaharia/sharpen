import { expect, it } from "vitest";
import { showpass } from "../src/stick-puck/adapters/showpass";
import contract from "./fixtures/stick-puck/showpass/contract";
import { showpassDoc } from "./stick-puck-fixtures";

const pack = { ...contract.pack, timeZone: "America/Vancouver" };
const { rinks } = pack;
const parse = (body: unknown, kind: "stick-puck" | "drop-in") =>
  showpass.parse(rinks, JSON.stringify(body), pack, [kind]);

it("plans one request for each search text on the one host", () => {
  const requests = showpass.plan(rinks, {
    from: "2026-12-14",
    to: "2026-12-27",
  });
  expect(requests.map((r) => r.kinds)).toEqual([["stick-puck"], ["drop-in"]]);
  for (const request of requests) {
    const url = new URL(request.url);
    expect(url.host).toBe("www.showpass.com");
    expect(url.pathname).toBe("/api/public/events/");
    expect(url.searchParams.get("page_size")).toBe("50");
    expect(url.searchParams.get("ordering")).toBe("starts_on");
  }
  expect(new URL(requests[1]?.url ?? "").searchParams.get("q")).toBe(
    "langley events centre hockey",
  );
});

it("reads drop-ins by their wall clock, with skater and goalie spots", () => {
  const sessions = parse(showpassDoc(), "drop-in");
  expect(sessions).toHaveLength(3);
  const adult = sessions[2];
  expect(adult).toMatchObject({
    kind: "drop-in",
    surface: "Arena 2",
    spots: { left: 24, capacity: 24 },
    goalies: { left: 2, capacity: 2 },
  });
  // The wall clock 12:45 in the zone is the event's own 19:45Z (Vancouver stays on daylight time).
  expect(adult?.startsAt).toBe(Date.parse("2026-12-16T19:45:00Z") / 1000);
  expect(adult?.endsAt).toBe((adult?.startsAt ?? 0) + 6300);
});

it("counts a sold-out goalie ticket as no spots left", () => {
  const [senior] = parse(showpassDoc(), "drop-in");
  expect(senior?.goalies).toEqual({ left: 0, capacity: 2 });
});

it("keeps only its venue, active events and the kind asked", () => {
  const doc = showpassDoc();
  const [first, second, third] = doc.results;
  const elsewhere = {
    ...first,
    id: 1,
    venue: { ...first?.venue, slug: "elsewhere" },
  };
  const inactive = { ...second, id: 2, status: "sp_event_cancelled" };
  const stick = { ...third, id: 3, name: "All Ages Stick and Puck - Arena 2" };
  const body = { ...doc, results: [elsewhere, inactive, stick, third] };
  expect(parse(body, "drop-in").map((s) => s.ref)).toEqual([String(third?.id)]);
  expect(parse(body, "stick-puck").map((s) => s.ref)).toEqual(["3"]);
});

it("follows next only on its own host", () => {
  const [request] = showpass.plan(rinks, {
    from: "2026-12-14",
    to: "2026-12-27",
  });
  const page = (next: unknown) => JSON.stringify({ results: [], next });
  const same = "https://www.showpass.com/api/public/events/?page=2";
  expect(showpass.next?.(request as never, page(same))?.url).toBe(same);
  expect(showpass.next?.(request as never, page(null))).toBeNull();
  expect(() =>
    showpass.next?.(request as never, page("https://elsewhere.test/?page=2")),
  ).toThrow();
  expect(() => showpass.next?.(request as never, page(undefined))).toThrow();
});

it("rejects configs with an unknown key", () => {
  const config = { adapter: "showpass", venue: "v", q: "hockey" };
  expect(showpass.isConfig(config)).toBe(true);
  expect(showpass.isConfig({ ...config, extra: 1 })).toBe(false);
  expect(showpass.isConfig({ adapter: "showpass", venue: "v" })).toBe(false);
  expect(showpass.hostsOf(config as never)).toEqual(["www.showpass.com"]);
});
