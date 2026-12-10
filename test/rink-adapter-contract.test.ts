import { describe, expect, it, vi } from "vitest";
import {
  ADAPTERS,
  type AdapterId,
  planPack,
} from "../src/stick-puck/adapters/index";
import { rinkSource, SEATTLE } from "../src/stick-puck/packs/index";
import {
  SESSION_KINDS,
  type SessionKind,
  type SourceRequest,
} from "../src/stick-puck/types";
import {
  bondPage,
  bondSlots,
  krakenDoc,
  rectimesBookings,
} from "./stick-puck-fixtures";

type Fixture = {
  body: () => string;
  /** Payloads the system could change into, each of which must be refused. */
  reshaped: Record<string, () => string>;
  /** The same sample with every session starting at 02:30 on 2027-03-14, a time that does not exist in the pack's zone. */
  gap: () => string;
};

/** One sample payload per system, from test/fixtures/stick-puck/<system>/. A new adapter fails to compile until it has one. */
const FIXTURES = {
  daysmart: {
    body: () => JSON.stringify(krakenDoc()),
    gap: () => {
      const doc = krakenDoc();
      for (const event of doc.data) {
        event.attributes.start = "2027-03-14T02:30:00";
        event.attributes.end = "2027-03-14T04:00:00";
      }
      return JSON.stringify(doc);
    },
    reshaped: {
      "a required field removed": () => {
        const { data: _data, ...rest } = krakenDoc();
        return JSON.stringify(rest);
      },
      "an array replaced by an object": () =>
        JSON.stringify({ ...krakenDoc(), data: {} }),
      "an empty body": () => "",
    },
  },
  rectimes: {
    body: () => JSON.stringify(rectimesBookings()),
    gap: () =>
      JSON.stringify(
        rectimesBookings().map((b) => ({
          ...b,
          startTimeLocal: "2027-03-14T02:30:00",
          endTimeLocal: "2027-03-14T04:00:00",
        })),
      ),
    reshaped: {
      "a required field removed": () =>
        JSON.stringify(
          rectimesBookings().map(({ venueId: _venueId, ...rest }) => rest),
        ),
      "an array replaced by an object": () => JSON.stringify({}),
      "an empty body": () => "",
    },
  },
  bond: {
    body: () => bondPage(bondSlots()),
    gap: () =>
      bondPage(
        bondSlots().map((slot) => ({
          ...slot,
          startDate: "2027-03-14T00:00:00.000Z",
          startTime: "02:30:00",
          endTime: "04:00:00",
        })),
      ),
    reshaped: {
      "a required field removed": () =>
        bondPage(bondSlots().map(({ startDate: _startDate, ...rest }) => rest)),
      "an array replaced by an object": () =>
        bondPage({} as unknown as unknown[]),
      "an empty body": () => "",
    },
  },
} satisfies Record<AdapterId, Fixture>;

const ids = Object.keys(ADAPTERS) as AdapterId[];
const kindsOf = (id: AdapterId): SessionKind[] =>
  SESSION_KINDS.filter((kind) =>
    SEATTLE.rinks.some((r) => rinkSource(r, kind)?.adapter === id),
  );
const rinksOf = (id: AdapterId) =>
  SEATTLE.rinks.filter((r) =>
    SESSION_KINDS.some((kind) => rinkSource(r, kind)?.adapter === id),
  );

describe.each(ids)("adapter %s", (id) => {
  const adapter = ADAPTERS[id];
  const fixture = FIXTURES[id];
  const parse = (body: string) =>
    adapter.parse(rinksOf(id), body, SEATTLE, ["stick-puck"]);

  it("is registered under its own id with a name and hosts", () => {
    expect(adapter.id).toBe(id);
    expect(adapter.name.trim()).not.toBe("");
    expect(adapter.hosts.length).toBeGreaterThan(0);
    expect(adapter.refreshMs.plain).toBeGreaterThanOrEqual(
      adapter.refreshMs.spots,
    );
  });

  it("accepts its pack configs and refuses another system's", () => {
    for (const rink of rinksOf(id))
      for (const kind of SESSION_KINDS) {
        const source = rinkSource(rink, kind);
        if (source?.adapter === id) expect(adapter.isConfig(source)).toBe(true);
      }
    for (const rink of rinksOf(id))
      for (const kind of SESSION_KINDS) {
        const source = rinkSource(rink, kind);
        if (source?.adapter === id)
          expect(adapter.isConfig({ ...source, unknownKey: 1 })).toBe(false);
      }
    expect(adapter.isConfig(null)).toBe(false);
    expect(adapter.isConfig({ adapter: id })).toBe(false);
    expect(adapter.isConfig({ adapter: "other" })).toBe(false);
  });

  it("parses its sample into sessions with unique refs", () => {
    const sessions = parse(fixture.body());
    expect(sessions.length).toBeGreaterThan(0);
    const refs = sessions.map((s) => `${s.rinkId}:${s.ref}`);
    expect(new Set(refs).size).toBe(refs.length);
  });

  it("rejects a session whose start is in the pack zone's DST gap", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      expect(parse(fixture.gap())).toEqual([]);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("plans requests to its own hosts, each carrying its id", () => {
    const requests = planPack(SEATTLE, {
      from: "2026-12-14",
      to: "2026-12-27",
    }).filter((r) => r.adapter === id);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests)
      expect(adapter.hosts).toContain(new URL(request.url).host);
    const all = planPack(SEATTLE, { from: "2026-12-14", to: "2026-12-27" });
    expect(all.filter((r) => !(r.adapter in ADAPTERS))).toEqual([]);
    expect(kindsOf(id).length).toBeGreaterThan(0);
  });

  describe.each(Object.entries(fixture.reshaped))("given %s", (_name, make) => {
    it("throws", () => {
      expect(() => parse(make())).toThrow();
    });
  });

  it("stops within its page limit", () => {
    if (!adapter.next) {
      expect(adapter.maxPages).toBeUndefined();
      return;
    }
    const limit = adapter.maxPages ?? 0;
    expect(limit).toBeGreaterThan(1);
    const first = planPack(SEATTLE, {
      from: "2026-12-14",
      to: "2026-12-27",
    }).find((r) => r.adapter === id) as SourceRequest;
    const meta = (last: number) =>
      JSON.stringify({ meta: { page: { "last-page": last } } });
    let request: SourceRequest | null = first;
    let pages = 0;
    while (request && pages < limit) {
      pages++;
      request = adapter.next(request, meta(limit));
    }
    expect(request).toBeNull();
    expect(pages).toBe(limit);
    expect(() => adapter.next?.(first, "{}")).toThrow();
  });
});
