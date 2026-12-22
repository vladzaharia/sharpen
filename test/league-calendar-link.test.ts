import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CAL_LINK_REFUSED } from "../src/copy";
import { Profiles } from "../src/profiles";
import type { LeagueFeed } from "../src/team/league/feed";
import {
  denyHosts,
  linkAad,
  linkHash,
  linkKeys,
  openLink,
  sealLink,
} from "../src/team/league/link-secret";
import {
  checkAddresses,
  checkLink,
  GuardError,
  guardedFetch,
  isCalendar,
  readCapped,
  refusedAddress,
} from "../src/team/league/sources/ical/guard";
import { readStoredLink } from "../src/team/league/stored-link";
import { teamModule } from "../src/team/module";
import { admin, guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const KEY = "test-only-league-link-key-32-characters-long";
const LINK = "https://calendar.example.test/team-private-token.ics";
let sequence = 0;
const requestId = () =>
  `00000000-0000-4000-8000-${String(++sequence + 9000).padStart(12, "0")}`;
const addTeam = (name: string) =>
  runInDurableObject(workshop(), (_, state) =>
    new Profiles(state.storage.sql).saveTeam({ name }),
  );
const setLink = (actor: typeof admin, body: Record<string, unknown>) =>
  workshop().teamLeagueLinkSet(actor, { requestId: requestId(), ...body });
const stubOf = workshop();
const dump = (sql: SqlStorage) =>
  JSON.stringify([
    sql.exec("SELECT * FROM team_league_sources").toArray(),
    sql.exec("SELECT * FROM team_league_links").toArray(),
    sql.exec("SELECT * FROM league_jobs").toArray(),
  ]);

/** A fetcher that answers lookups from `dns` and pages from `pages`; each call is recorded. */
function world(
  dns: Record<string, string[]>,
  pages: Record<string, () => Response>,
) {
  const calls: string[] = [];
  const fetcher = async (input: string) => {
    calls.push(input);
    const url = new URL(input);
    if (url.hostname === "cloudflare-dns.com") {
      const name = url.searchParams.get("name") ?? "";
      const wanted = url.searchParams.get("type") === "A" ? 1 : 28;
      const answers = (dns[name] ?? []).filter(
        (a) => a.includes(":") === (wanted === 28),
      );
      return Response.json({
        Status: dns[name] ? 0 : 3,
        Answer: answers.map((data) => ({ type: wanted, data })),
      });
    }
    const page = pages[input];
    if (!page) throw new Error(`unexpected request ${input}`);
    return page();
  };
  return { calls, fetcher };
}
const redirect = (to: string) =>
  new Response(null, { status: 302, headers: { Location: to } });
const ics = () =>
  new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", {
    headers: { "Content-Type": "text/calendar" },
  });
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GuardError) return error.code;
    throw error;
  }
  return "allowed";
};

describe("calendar link: syntax and host", () => {
  it.each([
    ["http://calendar.example.test/a.ics", "scheme"],
    ["ftp://calendar.example.test/a.ics", "scheme"],
    ["https://user:pw@calendar.example.test/a.ics", "credentials"],
    ["https://calendar.example.test:8443/a.ics", "port"],
    ["https://127.0.0.1/a.ics", "host"],
    ["https://2130706433/a.ics", "host"],
    ["https://0x7f000001/a.ics", "host"],
    ["https://[::1]/a.ics", "host"],
    ["https://localhost/a.ics", "host"],
    ["https://printer.local/a.ics", "host"],
    ["https://metadata.internal/a.ics", "host"],
    ["https://singlelabel/a.ics", "host"],
    ["https://sharpen.here/a.ics", "own"],
    ["https://www.sharpen.here/a.ics", "own"],
    ["https://krakenhockeyleague.com/a.ics", "own"],
    ["https://discordsays.com/a.ics", "own"],
    ["https://1234.discordsays.com/a.ics", "own"],
    ["https://sharpen.localhost/a.ics", "host"],
    ["not a link", "link"],
    ["", "link"],
  ])("refuses %s", (input, code) => {
    expect(checkLink(input)).toEqual({ ok: false, code });
  });

  it("refuses the operator's denied hosts and their subdomains, on a save and on every hop", () => {
    const deny = ["lead-back.example.test"];
    for (const host of ["lead-back.example.test", "a.lead-back.example.test"])
      expect(checkLink(`https://${host}/a.ics`, false, deny)).toEqual({
        ok: false,
        code: "own",
      });
    expect(
      checkLink("https://notlead-back.example.test/a.ics", false, deny).ok,
    ).toBe(true);
    expect(
      denyHosts({
        LEAGUE_URL_DENY: " Lead-Back.example.test, .x.example.test.",
      }),
    ).toEqual(["lead-back.example.test", "x.example.test"]);
    expect(denyHosts({})).toEqual([]);
  });

  it("reads an IDN entry as punycode, so it denies the link spelled either way", () => {
    const deny = denyHosts({ LEAGUE_URL_DENY: "Bücher.example.test" });
    expect(deny).toEqual(["xn--bcher-kva.example.test"]);
    for (const url of [
      "https://bücher.example.test/a.ics",
      "https://xn--bcher-kva.example.test/a.ics",
    ])
      expect(checkLink(url, false, deny)).toEqual({ ok: false, code: "own" });
  });

  it("refuses every link when an entry cannot be read, rather than ignore it", () => {
    for (const bad of ["bad", "a b.c", "ex ample..test", "http://[::1"]) {
      const deny = denyHosts({
        LEAGUE_URL_DENY: `lead-back.example.test,${bad.replace(/ /g, "_")}`,
      });
      expect(deny).toContain("*");
      expect(
        checkLink("https://calendar.example.test/a.ics", false, deny),
      ).toEqual({ ok: false, code: "own" });
    }
    expect(
      checkLink("https://calendar.example.test/a.ics", false, denyHosts({})).ok,
    ).toBe(true);
  });

  it("refuses a link whose path is robots.txt", () => {
    expect(checkLink("https://calendar.example.test/robots.txt")).toEqual({
      ok: false,
      code: "link",
    });
  });

  it("stores webcal as https, without a fragment", () => {
    expect(checkLink("webcal://calendar.example.test/a.ics#top")).toEqual({
      ok: true,
      url: "https://calendar.example.test/a.ics",
      host: "calendar.example.test",
    });
  });
});

describe("calendar link: addresses", () => {
  it.each([
    "10.0.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd00:ec2::254",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "64:ff9b::a00:1",
    "2002:7f00:1::",
    "2001:db8::1",
    "not an address",
  ])("refuses %s", (address) => {
    expect(refusedAddress(address)).toBe(true);
  });

  it("allows public addresses, and refuses a list holding one private one", () => {
    expect(checkAddresses(["93.184.216.34", "2606:2800:220:1::1"])).toBe(true);
    expect(checkAddresses(["93.184.216.34", "10.0.0.1"])).toBe(false);
    expect(checkAddresses([])).toBe(false);
  });
});

describe("calendar link: guarded fetch", () => {
  const url = "https://calendar.example.test/a.ics";

  it("fetches a public host", async () => {
    const w = world(
      { "calendar.example.test": ["93.184.216.34"] },
      { [url]: ics },
    );
    expect(await codeOf(guardedFetch(url, {}, { fetcher: w.fetcher }))).toBe(
      "allowed",
    );
  });

  it("refuses a host the operator has denied since the link was saved, without any request", async () => {
    const w = world(
      { "calendar.example.test": ["93.184.216.34"] },
      { [url]: ics },
    );
    expect(
      await codeOf(
        guardedFetch(url, {}, { fetcher: w.fetcher, deny: ["example.test"] }),
      ),
    ).toBe("own");
    expect(w.calls).toEqual([]);
  });

  it("refuses a host that resolves to a private address, without requesting it", async () => {
    const w = world({ "calendar.example.test": ["10.0.0.5"] }, {});
    expect(await codeOf(guardedFetch(url, {}, { fetcher: w.fetcher }))).toBe(
      "address",
    );
    expect(w.calls.every((c) => c.includes("cloudflare-dns.com"))).toBe(true);
  });

  it("refuses a host with one private address among public ones, and a mapped one", async () => {
    for (const bad of ["10.0.0.5", "::ffff:10.0.0.5"]) {
      const w = world(
        { "calendar.example.test": ["93.184.216.34", bad] },
        { [url]: ics },
      );
      expect(await codeOf(guardedFetch(url, {}, { fetcher: w.fetcher }))).toBe(
        "address",
      );
    }
  });

  it("refuses a host that does not resolve", async () => {
    const w = world({}, {});
    expect(await codeOf(guardedFetch(url, {}, { fetcher: w.fetcher }))).toBe(
      "dns",
    );
  });

  it("re-resolves at each hop: a host that turns private between hops is refused", async () => {
    let lookups = 0;
    const calls: string[] = [];
    const fetcher = async (input: string) => {
      calls.push(input);
      const u = new URL(input);
      if (u.hostname === "cloudflare-dns.com") {
        if (u.searchParams.get("type") === "AAAA")
          return Response.json({ Status: 0 });
        lookups++;
        return Response.json({
          Status: 0,
          Answer: [
            { type: 1, data: lookups === 1 ? "93.184.216.34" : "127.0.0.1" },
          ],
        });
      }
      return input === url
        ? redirect("https://calendar.example.test/b.ics")
        : ics();
    };
    expect(await codeOf(guardedFetch(url, {}, { fetcher }))).toBe("address");
    expect(calls.filter((c) => !c.includes("cloudflare-dns.com"))).toEqual([
      url,
    ]);
  });

  it.each([
    ["a redirect to http", "http://calendar.example.test/b.ics", "scheme"],
    ["a redirect to a private address", "https://192.168.0.1/b.ics", "host"],
    [
      "a redirect to another host",
      "https://other.example.test/b.ics",
      "redirect",
    ],
    [
      "a redirect to another port",
      "https://calendar.example.test:444/b.ics",
      "port",
    ],
  ])("refuses %s", async (_name, to, code) => {
    const w = world(
      { "calendar.example.test": ["93.184.216.34"] },
      { [url]: () => redirect(to) },
    );
    expect(await codeOf(guardedFetch(url, {}, { fetcher: w.fetcher }))).toBe(
      code,
    );
    expect(w.calls.filter((c) => c === to)).toEqual([]);
  });

  it("follows a short same-host redirect and stops at the hop limit", async () => {
    const hop = (n: number) => `https://calendar.example.test/h${n}.ics`;
    const ok = world(
      { "calendar.example.test": ["93.184.216.34"] },
      { [url]: () => redirect(hop(1)), [hop(1)]: ics },
    );
    expect(await codeOf(guardedFetch(url, {}, { fetcher: ok.fetcher }))).toBe(
      "allowed",
    );
    const loop = world(
      { "calendar.example.test": ["93.184.216.34"] },
      { [url]: () => redirect(url) },
    );
    expect(await codeOf(guardedFetch(url, {}, { fetcher: loop.fetcher }))).toBe(
      "hops",
    );
  });

  it("applies the host's robots rules to a redirect's path", async () => {
    const w = world(
      { "calendar.example.test": ["93.184.216.34"] },
      { [url]: () => redirect("https://calendar.example.test/private/b.ics") },
    );
    expect(
      await codeOf(
        guardedFetch(
          url,
          {},
          { fetcher: w.fetcher, allowPath: (p) => !p.startsWith("/private") },
        ),
      ),
    ).toBe("robots");
  });
});

describe("calendar link: body", () => {
  it("stops reading a streamed body at the cap", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(100 * 1024));
        if (pulled > 1000) controller.close();
      },
    });
    expect(await readCapped(new Response(stream), 512 * 1024)).toBeNull();
    expect(pulled).toBeLessThan(10);
  });

  it("reads a body under the cap", async () => {
    const bytes = await readCapped(new Response("abc"), 10);
    expect(new TextDecoder().decode(bytes ?? new Uint8Array())).toBe("abc");
  });

  it("accepts a calendar by type or by its first line, and nothing else", () => {
    const body = new TextEncoder().encode("BEGIN:VCALENDAR\r\nEND:VCALENDAR");
    const html = new TextEncoder().encode("<html>BEGIN:VCALENDAR");
    expect(isCalendar("text/calendar; charset=utf-8", body)).toBe(true);
    expect(isCalendar("text/plain", body)).toBe(true);
    expect(isCalendar("text/html", body)).toBe(false);
    expect(isCalendar("text/calendar", html)).toBe(false);
    expect(isCalendar(null, body)).toBe(false);
  });
});

describe("calendar link: secret", () => {
  it("round trips, and does not open elsewhere or with another key", async () => {
    const sealed = await sealLink(KEY, LINK, linkAad("t1", "ical"));
    expect(sealed).not.toBeNull();
    if (!sealed) return;
    expect(new TextDecoder().decode(sealed.secret)).not.toContain("example");
    expect(await openLink(KEY, sealed, linkAad("t1", "ical"))).toBe(LINK);
    expect(await openLink(KEY, sealed, linkAad("t2", "ical"))).toBeNull();
    expect(await openLink(`${KEY}x`, sealed, linkAad("t1", "ical"))).toBeNull();
  });

  it("seals nothing without a usable key", async () => {
    expect(await sealLink(undefined, LINK, "a")).toBeNull();
    expect(await sealLink("short", LINK, "a")).toBeNull();
  });
});

describe("calendar link: authority and storage", () => {
  it("sets a link for an administrator; reads return the host only; the link is stored sealed", async () => {
    const id = await addTeam("Pelicans");
    expect(await setLink(admin, { teamId: id, url: LINK })).toEqual({
      result: { host: "calendar.example.test" },
    });
    const links = await workshop().teamLeagueLinks(admin);
    expect(links?.links).toEqual([
      {
        teamId: id,
        host: "calendar.example.test",
        zone: "America/Los_Angeles",
        failure: null,
      },
    ]);
    expect(JSON.stringify(links)).not.toContain("private-token");
    const stored = await runInDurableObject(workshop(), (_, state) => ({
      all: dump(state.storage.sql),
      source: state.storage.sql
        .exec(
          "SELECT source, secret, link_json FROM team_league_sources WHERE team_id = ?",
          id,
        )
        .one(),
    }));
    expect(stored.all).not.toContain("private-token");
    expect(stored.source.source).toBe("ical");
    expect(stored.source.secret).not.toBeNull();
    expect(Object.keys(JSON.parse(String(stored.source.link_json)))).toEqual([
      "leagueRef",
      "urlHash",
      "host",
    ]);
  });

  it("re-seals a legacy link once across simultaneous reads and keeps its feed key after the old key is retired", async () => {
    const team = await addTeam("Herons");
    await setLink(admin, { teamId: team, url: LINK });
    const next = "test-only-replacement-calendar-key-0001";
    const ring = {
      LEAGUE_LINK_KEYS: JSON.stringify([
        ["spring", next],
        ["legacy", KEY],
      ]),
    };
    const retired = { LEAGUE_LINK_KEYS: JSON.stringify([["spring", next]]) };
    await runInDurableObject(workshop(), async (instance, state) => {
      const sql = state.storage.sql;
      const row = () =>
        sql
          .exec<{
            secret: ArrayBuffer;
            secret_iv: ArrayBuffer;
            link_json: string;
          }>(
            "SELECT secret,secret_iv,link_json FROM team_league_sources WHERE team_id=?",
            team,
          )
          .one();
      const before = row();
      const expected = {
        url: LINK,
        hash: JSON.parse(before.link_json).urlHash,
      };
      const reads = await Promise.all([
        readStoredLink(sql, ring, team, "ical"),
        readStoredLink(sql, ring, team, "ical"),
      ]);
      expect(reads).toEqual([expected, expected]);
      expect(await readStoredLink(sql, retired, team, "ical")).toEqual(
        expected,
      );
      const after = row();
      expect(JSON.parse(after.link_json)).toMatchObject({
        keyId: "spring",
        leagueRef: JSON.parse(before.link_json).leagueRef,
        urlHash: expected.hash,
      });
      expect(
        await openLink(
          KEY,
          { secret: after.secret, iv: after.secret_iv },
          linkAad(team, "ical"),
        ),
      ).toBeNull();
      const target = instance as unknown as { env: Env };
      const original = target.env;
      try {
        target.env = { ...original, LEAGUE_LINK_KEY: "", ...retired };
        expect(
          await instance.teamLeagueLinkSet(admin, {
            requestId: requestId(),
            teamId: team,
            url: LINK,
          }),
        ).toEqual({ result: { host: "calendar.example.test" } });
        expect(JSON.parse(row().link_json)).toEqual(
          JSON.parse(after.link_json),
        );
        expect(await readStoredLink(sql, retired, team, "ical")).toEqual(
          expected,
        );
      } finally {
        target.env = original;
      }
      const pending = readStoredLink(sql, retired, team, "ical");
      sql.exec(
        "UPDATE team_league_sources SET secret=NULL, secret_iv=NULL, link_json=NULL WHERE team_id=?",
        team,
      );
      expect(await pending).toBeNull();
    });
  });
  it("refuses unknown or ambiguous key configurations", () => {
    for (const value of [
      "not-json",
      "[]",
      JSON.stringify([["active", "short"]]),
      JSON.stringify([
        ["same", KEY],
        ["same", KEY],
      ]),
    ]) {
      expect(
        linkKeys({ LEAGUE_LINK_KEY: KEY, LEAGUE_LINK_KEYS: value }),
      ).toBeNull();
    }
  });
  it("is idempotent for one request, and replacing or clearing clears the secret", async () => {
    const id = await addTeam("Herons");
    const same = { requestId: requestId(), teamId: id, url: LINK };
    const first = await workshop().teamLeagueLinkSet(admin, same);
    expect(await workshop().teamLeagueLinkSet(admin, same)).toEqual(first);
    const secretOf = () =>
      runInDurableObject(
        workshop(),
        (_, state) =>
          state.storage.sql
            .exec<{ secret: ArrayBuffer | null }>(
              "SELECT secret FROM team_league_sources WHERE team_id = ?",
              id,
            )
            .one().secret,
      );
    const before = await secretOf();
    await setLink(admin, {
      teamId: id,
      url: "https://other.example.test/next.ics",
    });
    const after = await secretOf();
    expect(after).not.toBeNull();
    expect(new Uint8Array(after as ArrayBuffer)).not.toEqual(
      new Uint8Array(before as ArrayBuffer),
    );
    expect(await setLink(admin, { teamId: id, clear: true })).toEqual({
      result: { host: null },
    });
    expect(await secretOf()).toBeNull();
    const row = await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec(
          "SELECT (SELECT COUNT(*) FROM team_league_links WHERE team_id = ?) AS links, link_json FROM team_league_sources WHERE team_id = ?",
          id,
          id,
        )
        .one(),
    );
    expect(row).toEqual({ links: 0, link_json: null });
  });

  it("refuses a link that fails the guard, without echoing it", async () => {
    const id = await addTeam("Otters");
    const bad = "https://127.0.0.1/secret-path.ics";
    const answer = await setLink(admin, { teamId: id, url: bad });
    expect(answer).toEqual({ error: "That link cannot be used here." });
    expect(JSON.stringify(answer)).not.toContain("secret-path");
    expect(
      await setLink(admin, {
        teamId: id,
        url: "http://calendar.example.test/a.ics",
      }),
    ).toEqual({ error: "Use a link that starts with https." });
    expect(await setLink(admin, { teamId: id, url: "not a link" })).toEqual({
      error: "That link cannot be used.",
    });
  });

  it("refuses a manager who is not an administrator", async () => {
    const id = await addTeam("Seals");
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("settings", {
        managerRoleIds: ["900000000000000001"],
      }),
    );
    const manager = {
      id: "100000000000000555",
      name: "Manager",
      roles: ["900000000000000001"],
      permissions: "0",
    };
    expect(await setLink(manager, { teamId: id, url: LINK })).toEqual({
      error: "Only a server administrator can change this.",
    });
    expect(await workshop().teamLeagueLinks(manager)).toBeNull();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.delete("settings"),
    );
  });

  it("refuses a server a platform operator has not allowed, and another server cannot read the link", async () => {
    const other = env.WORKSHOPS.getByName(
      "100000000000000003",
    ) as unknown as typeof stubOf;
    await runInDurableObject(other, (_, state) =>
      state.storage.kv.put("guild", "100000000000000003"),
    );
    const refused = await other.teamLeagueLinkSet(admin, {
      requestId: requestId(),
      teamId: "t",
      url: LINK,
    });
    expect(refused).toEqual({
      error: "Calendar links are not available here.",
    });
    expect((await other.teamLeagueLinks(admin))?.allowed).toBe(false);
    expect((await other.teamLeagueLinks(admin))?.links).toEqual([]);
    expect(guildId).not.toBe("100000000000000003");
  });

  it("holds at most ten calendar links on a server", async () => {
    let refused: unknown = null;
    for (let i = 0; i < 12; i++) {
      const id = await addTeam(`Cap ${i}`);
      const answer = await setLink(admin, {
        teamId: id,
        url: `https://cap${i}.example.test/a.ics`,
      });
      if ("error" in answer) refused = answer;
    }
    expect(refused).toEqual({
      error: "This server has the most calendar links it can.",
    });
  });
});

describe("calendar link: queries", () => {
  it("builds no LIKE or GLOB pattern from a bound value in the calendar code", async () => {
    const files = {
      ...import.meta.glob("../src/team/league/link-secret.ts", {
        query: "?raw",
        import: "default",
        eager: true,
      }),
      ...import.meta.glob("../src/team/league/sources/ical/*.ts", {
        query: "?raw",
        import: "default",
        eager: true,
      }),
    } as Record<string, string>;
    for (const [file, text] of Object.entries(files))
      expect(text, file).not.toMatch(/\b(LIKE|GLOB)\s+\?/i);
  });
});

describe("calendar link: the feed's queue", () => {
  it("keeps the link sealed in a queued request, and sends it to the host it names", async () => {
    const stub = env.LEAGUE_FEEDS.getByName(
      "ical",
    ) as DurableObjectStub<LeagueFeed>;
    const guild = "100000000000000001";
    const key = `ical:${guild}:${await linkHash(KEY, guild, LINK)}`;
    await stub.request(guild, "job-1", {
      key,
      url: LINK,
      page: "schedule",
      accept: "text",
      ttlMs: 1000,
      maxBytes: 1000,
      cls: 5,
    });
    const rows = await runInDurableObject(stub, (_, state) =>
      JSON.stringify(state.storage.sql.exec("SELECT * FROM queue").toArray()),
    );
    expect(rows).not.toContain("private-token");
    expect(rows).toContain("calendar.example.test");
    expect(rows).toContain(key);
  });
});

describe("calendar link: one server's links", () => {
  const sourceRow = (id: string) =>
    runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{
            source: string;
            secret: ArrayBuffer | null;
            link_json: string | null;
          }>(
            "SELECT source, secret, link_json FROM team_league_sources WHERE team_id = ?",
            id,
          )
          .toArray()[0],
    );

  it("names a link by a keyed hash that differs from one server to the next", async () => {
    const mine = await linkHash(KEY, "100000000000000001", LINK);
    const again = await linkHash(KEY, "100000000000000001", LINK);
    const theirs = await linkHash(KEY, "100000000000000002", LINK);
    expect(mine).toMatch(/^[0-9a-f]{64}$/);
    expect(again).toBe(mine);
    expect(theirs).not.toBe(mine);
    expect(
      await linkHash(
        "another-key-32-characters-long-xxxx",
        "100000000000000001",
        LINK,
      ),
    ).not.toBe(mine);
    expect(mine).not.toContain("private-token");
  });

  it("refuses the 21st link change of a day, and a set that is the same request again is not a new one", async () => {
    const id = await addTeam("Churn");
    let refused: unknown = null;
    for (let i = 0; i < 22; i++) {
      const answer = await setLink(admin, {
        teamId: id,
        url: `https://churn${i}.example.test/a.ics`,
      });
      if ("error" in answer && !refused) refused = { at: i, answer };
    }
    expect(refused).toEqual({
      at: 20,
      answer: { error: "Too many link changes today. Try again tomorrow." },
    });
  });

  it("counts the link changes of a day by the server's day, not the UTC day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 03:00 UTC on the 15th is still the 14th in Los Angeles.
      vi.setSystemTime(new Date("2027-01-15T03:00:00Z"));
      const id = await addTeam("Evening");
      await setLink(admin, {
        teamId: id,
        url: "https://evening.example.test/a.ics",
      });
      const keys = await runInDurableObject(workshop(), (_, state) =>
        [...state.storage.kv.list({ prefix: "link-sets:" })].map(
          ([key]) => key,
        ),
      );
      expect(keys).toEqual(["link-sets:2027-01-14"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts teams in far-apart zones in one day for the server", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 11:00 UTC on the 15th is the 15th in Los Angeles and already the 16th at UTC+14.
      vi.setSystemTime(new Date("2027-01-15T11:00:00Z"));
      const far = await addTeam("Far");
      const near = await addTeam("Near");
      await setLink(admin, {
        teamId: far,
        url: "https://far.example.test/a.ics",
      });
      expect(
        await workshop().teamLeagueZoneSet(admin, {
          requestId: requestId(),
          teamId: far,
          zone: "Pacific/Kiritimati",
        }),
      ).toEqual({ result: { zone: "Pacific/Kiritimati" } });
      await setLink(admin, {
        teamId: far,
        url: "https://far2.example.test/a.ics",
      });
      await setLink(admin, {
        teamId: near,
        url: "https://near.example.test/a.ics",
      });
      const keys = await runInDurableObject(workshop(), (_, state) =>
        [...state.storage.kv.list({ prefix: "link-sets:" })].map(
          ([key, value]) => [key, value],
        ),
      );
      expect(keys).toEqual([["link-sets:2027-01-15", 3]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a denied host when a link is saved", async () => {
    const id = await addTeam("Denied");
    const swap = (value: string | undefined) =>
      runInDurableObject(workshop(), (instance) => {
        (
          instance as unknown as { env: Record<string, string | undefined> }
        ).env = {
          ...(instance as unknown as { env: Record<string, string> }).env,
          LEAGUE_URL_DENY: value,
        };
      });
    await swap("denied.example.test");
    try {
      expect(
        await setLink(admin, {
          teamId: id,
          url: "https://x.denied.example.test/a.ics",
        }),
      ).toEqual({ error: CAL_LINK_REFUSED.host });
    } finally {
      await swap(undefined);
    }
  });

  it("lets an administrator clear a link on a server that was taken off the allow list", async () => {
    const id = await addTeam("Delisted");
    expect(await setLink(admin, { teamId: id, url: LINK })).toEqual({
      result: { host: "calendar.example.test" },
    });
    const testEnv = env as unknown as { LEAGUE_URL_SERVERS: string };
    const kept = testEnv.LEAGUE_URL_SERVERS;
    await runInDurableObject(workshop(), (instance) => {
      (instance as unknown as { env: Record<string, string> }).env = {
        ...(instance as unknown as { env: Record<string, string> }).env,
        LEAGUE_URL_SERVERS: "100000000000000099",
      };
    });
    try {
      // Sealed and kept, shown to its administrator, and refused for a new link.
      const links = await workshop().teamLeagueLinks(admin);
      expect(links?.allowed).toBe(false);
      expect(links?.links.map((l) => l.teamId)).toContain(id);
      expect(await setLink(admin, { teamId: id, url: LINK })).toEqual({
        error: "Calendar links are not available here.",
      });
      expect((await sourceRow(id))?.secret).not.toBeNull();
      expect(await setLink(admin, { teamId: id, clear: true })).toEqual({
        result: { host: null },
      });
      expect((await sourceRow(id))?.secret).toBeNull();
    } finally {
      await runInDurableObject(workshop(), (instance) => {
        (instance as unknown as { env: Record<string, string> }).env = {
          ...(instance as unknown as { env: Record<string, string> }).env,
          LEAGUE_URL_SERVERS: kept,
        };
      });
    }
  });

  it("drops the stored calendar when a link is cleared or replaced, though another team reads one", async () => {
    const feed = env.LEAGUE_FEEDS.getByName(
      "ical",
    ) as DurableObjectStub<LeagueFeed>;
    const other = await addTeam("Other calendar");
    await setLink(admin, { teamId: other, url: LINK });
    const keyOf = async (teamId: string) => {
      const row = await sourceRow(teamId);
      const guild = await runInDurableObject(workshop(), (instance) =>
        (
          instance as unknown as { serverIdOrNull(): string }
        ).serverIdOrNull(),
      );
      return `ical:${guild}:${JSON.parse(row?.link_json ?? "{}").urlHash}`;
    };
    // The body a successful read leaves: no job holds its key any more.
    const store = (key: string) =>
      runInDurableObject(feed, (_, state) => {
        state.storage.sql.exec(
          "INSERT OR REPLACE INTO responses(key,url,status,fetched_at,expires_at) VALUES (?,NULL,200,1,?)",
          key,
          Date.now() + 86_400_000,
        );
      });
    const has = (key: string) =>
      runInDurableObject(
        feed,
        (_, state) =>
          state.storage.sql
            .exec("SELECT 1 FROM responses WHERE key = ?", key)
            .toArray().length > 0,
      );
    for (const change of [
      { clear: true },
      { url: "https://other.example.test/new.ics" },
    ]) {
      const id = await addTeam(`Own ${Object.keys(change)[0]}`);
      await setLink(admin, {
        teamId: id,
        url: `https://calendar.example.test/own-${Object.keys(change)[0]}.ics`,
      });
      const key = await keyOf(id);
      await store(key);
      await setLink(admin, { teamId: id, ...change });
      expect(await has(key)).toBe(false);
    }
    // A link another team of the server still reads is kept.
    const twin = await addTeam("Twin");
    await setLink(admin, { teamId: twin, url: LINK });
    const shared = await keyOf(twin);
    await store(shared);
    await setLink(admin, { teamId: twin, clear: true });
    expect(await has(shared)).toBe(true);
  });

  it("leaves a team on another source on that source when its link is cleared", async () => {
    const id = await addTeam("Moved");
    await setLink(admin, { teamId: id, url: LINK });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE team_league_sources SET source = 'khl' WHERE team_id = ?",
        id,
      ),
    );
    await setLink(admin, { teamId: id, clear: true });
    const row = await sourceRow(id);
    expect(row?.source).toBe("khl");
    expect(row?.secret).toBeNull();
  });

  it("clears the first-read zone note and the old reads when the link is replaced", async () => {
    const id = await addTeam("Replaced");
    await setLink(admin, { teamId: id, url: LINK });
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put(`league-zone-first:${id}`, 1);
      state.storage.kv.put(`league-fail:${id}:job`, 3);
    });
    await setLink(admin, {
      teamId: id,
      url: "https://other.example.test/b.ics",
    });
    const left = await runInDurableObject(workshop(), (_, state) => ({
      zone: state.storage.kv.get(`league-zone-first:${id}`),
      fail: state.storage.kv.get(`league-fail:${id}:job`),
    }));
    expect(left).toEqual({ zone: undefined, fail: undefined });
  });

  it("returns why the last read failed with the link, and a new link clears it", async () => {
    const id = await addTeam("Failing");
    await setLink(admin, { teamId: id, url: LINK });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE team_league_sources SET link_json = json_set(link_json, '$.failure', 'robots') WHERE team_id = ?",
        id,
      ),
    );
    const shown = (await workshop().teamLeagueLinks(admin))?.links.find(
      (l) => l.teamId === id,
    );
    expect(shown?.failure).toBe("robots");
    await setLink(admin, {
      teamId: id,
      url: "https://fresh.example.test/c.ics",
    });
    const fresh = (await workshop().teamLeagueLinks(admin))?.links.find(
      (l) => l.teamId === id,
    );
    expect(fresh?.failure).toBeNull();
  });

  it("sets a zone only for an administrator and only on a team with a calendar link", async () => {
    const id = await addTeam("Zoned");
    const plain = await addTeam("Plain");
    await setLink(admin, { teamId: id, url: LINK });
    const zoneSet = (actor: typeof admin, teamId: string) =>
      workshop().teamLeagueZoneSet(actor, {
        requestId: requestId(),
        teamId,
        zone: "America/Denver",
      });
    expect(await zoneSet(admin, id)).toEqual({
      result: { zone: "America/Denver" },
    });
    expect(await zoneSet(admin, plain)).toEqual({ error: "Team not found." });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("settings", {
        managerRoleIds: ["900000000000000001"],
      }),
    );
    const manager = {
      id: "100000000000000555",
      name: "Manager",
      roles: ["900000000000000001"],
      permissions: "0",
    };
    expect(await zoneSet(manager, id)).toEqual({
      error: "Only a server administrator can change this.",
    });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.delete("settings"),
    );
  });
});
