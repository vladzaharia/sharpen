import { describe, expect, it, vi } from "vitest";
import {
  ADAPTERS,
  type AdapterId,
  planPack,
} from "../src/stick-puck/adapters/index";
import { PACKS, rinkSource, SEATTLE } from "../src/stick-puck/packs/index";
import {
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type SourceRequest,
} from "../src/stick-puck/types";
import type { Fixture } from "./support/rink-contract";

/** One sample payload per system, from test/fixtures/stick-puck/<system>/contract.ts. */
const FIXTURES = Object.fromEntries(
  Object.entries(
    import.meta.glob<Fixture>("./fixtures/stick-puck/*/contract.ts", {
      eager: true,
      query: "",
      import: "default",
    }),
  ).map(([path, fixture]) => [path.split("/").at(-2), fixture]),
) as Record<string, Fixture | undefined>;

const ids = Object.keys(ADAPTERS) as AdapterId[];
/** The pack whose rinks exercise a system: its fixture's own when no registered pack uses it, else Seattle. */
const packOf = (id: AdapterId) => FIXTURES[id]?.pack ?? SEATTLE;
const kindsOf = (id: AdapterId): SessionKind[] =>
  SESSION_KINDS.filter((kind) =>
    packOf(id).rinks.some((r) => rinkSource(r, kind)?.adapter === id),
  );
const rinksOf = (id: AdapterId) =>
  packOf(id).rinks.filter((r) =>
    SESSION_KINDS.some((kind) => rinkSource(r, kind)?.adapter === id),
  );

it("collects a fixture for every adapter and none without one", () => {
  expect(Object.keys(FIXTURES).sort()).toEqual([...ids].sort());
});

describe.each(ids)("adapter %s", (id) => {
  const adapter = ADAPTERS[id];
  const fixture = FIXTURES[id] as Fixture;
  const parse = (body: string) =>
    adapter.parse(rinksOf(id), body, packOf(id), ["stick-puck"]);

  it("is registered under its own id with a name and domains", () => {
    expect(adapter.id).toBe(id);
    expect(adapter.name.trim()).not.toBe("");
    expect(adapter.domains.length).toBeGreaterThan(0);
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

  it("plans requests to the hosts of its rinks, under its domains, each carrying its id", () => {
    for (const pack of [
      ...Object.values(PACKS),
      ...(fixture.pack ? [fixture.pack] : []),
    ]) {
      const own = pack.rinks.filter((r) =>
        SESSION_KINDS.some((kind) => rinkSource(r, kind)?.adapter === id),
      );
      const requests = planPack(pack, {
        from: "2026-12-14",
        to: "2026-12-27",
      }).filter((r) => r.adapter === id);
      expect(requests.length > 0).toBe(own.length > 0);
      const hosts = own.flatMap((r) =>
        SESSION_KINDS.flatMap((kind) => {
          const source = rinkSource(r, kind);
          return source?.adapter === id ? adapter.hostsOf(source as never) : [];
        }),
      );
      for (const request of requests) {
        const { host } = new URL(request.url);
        expect(hosts).toContain(host);
        expect(
          adapter.domains.some((d) => host === d || host.endsWith(`.${d}`)),
        ).toBe(true);
      }
    }
    const all = planPack(SEATTLE, { from: "2026-12-14", to: "2026-12-27" });
    expect(all.filter((r) => !(r.adapter in ADAPTERS))).toEqual([]);
    expect(kindsOf(id).length).toBeGreaterThan(0);
  });

  it("lists hosts from a config as a pure function", () => {
    for (const rink of rinksOf(id))
      for (const kind of SESSION_KINDS) {
        const source = rinkSource(rink, kind);
        if (source?.adapter !== id) continue;
        const hosts = adapter.hostsOf(source as never);
        expect(hosts.length).toBeGreaterThan(0);
        expect(adapter.hostsOf(structuredClone(source) as never)).toEqual(
          hosts,
        );
      }
  });

  it("keeps request keys when only some of its rinks are planned", () => {
    const range = { from: "2026-12-14", to: "2026-12-27" };
    const all = adapter.plan(rinksOf(id), range).map((r) => r.key);
    const parts = [
      rinksOf(id).slice(0, 1),
      rinksOf(id).slice(1),
      rinksOf(id).slice(0, -1),
    ];
    for (const part of parts)
      for (const request of adapter.plan(part, range))
        expect(all).toContain(request.key);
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
    const first = planPack(packOf(id), {
      from: "2026-12-14",
      to: "2026-12-27",
    }).find((r) => r.adapter === id) as SourceRequest;
    const page = fixture.page;
    if (!page) throw new Error(`${id} pages and its fixture has no page`);
    let request: SourceRequest | null = first;
    let pages = 0;
    while (request && pages < limit) {
      pages++;
      request = adapter.next(request, page(pages, limit));
    }
    expect(request).toBeNull();
    expect(pages).toBe(limit);
    expect(() => adapter.next?.(first, "{}")).toThrow();
  });

  it("merges its pages into the sessions of the whole", () => {
    if (!adapter.merge || !fixture.page) {
      expect(adapter.merge === undefined).toBe(fixture.page === undefined);
      return;
    }
    const pages = [1, 2].map((n) =>
      (fixture.page as NonNullable<Fixture["page"]>)(n, 2),
    );
    const byRef = (a: Session, b: Session) =>
      `${a.rinkId}:${a.ref}`.localeCompare(`${b.rinkId}:${b.ref}`);
    const whole = parse(adapter.merge([fixture.body()])).sort(byRef);
    expect(whole.length).toBeGreaterThan(0);
    expect(parse(adapter.merge(pages)).sort(byRef)).toEqual(whole);
  });
});
