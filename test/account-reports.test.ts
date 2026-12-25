import { env, SELF } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { checkedReturn } from "../src/auth";
import { REPORT_LABEL } from "../src/copy";
import { REPORT_ABUSE, USER_REPORTS } from "../src/core/app-head";
import { publicUrl } from "../src/hosts";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";

/** A code a person keeps, as it is read and copied: its groups joined. */
const kept = (html: string, id: string) =>
  new RegExp(`<output[^>]* id="${id}">(.*?)</output>`)
    .exec(html)?.[1]
    ?.replace(/<[^>]*>/g, "");

const apex = "https://sharpen.here";
const direct = publicUrl(REPORT_ABUSE, apex);
const inbox = publicUrl(USER_REPORTS, apex);
const cases = async (session: TestSession, page = 1) =>
  (
    await get(
      `${new URL("/api/platform/reports", inbox)}?page=${page}`,
      session,
    )
  ).json<{ more: boolean; reports: { id: string }[] }>();
const player = "100000000000000041";
const other = "100000000000000042";
const op = "100000000000000900";
const get = (url: string, session?: TestSession) =>
  SELF.fetch(url, {
    headers: { Cookie: session?.browser ?? "" },
    redirect: "manual",
  });
const post = (
  url: string,
  session: TestSession | null,
  body: string,
  headers: Record<string, string> = {},
) =>
  SELF.fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      Cookie: session?.browser ?? "",
      Origin: new URL(url).origin,
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body,
  });
/** The page wears the reader's own number, so it may ask Discord for their servers and nothing else. */
const onlyOwnServers = () => {
  for (const [input, init] of outbound.mock.calls) {
    const { hostname, pathname } = new URL(
      input instanceof Request ? input.url : input,
    );
    expect(hostname + pathname).toBe("discord.com/api/v10/users/@me/guilds");
    expect(init?.body ?? null).toBeNull();
  }
};
const content = (session: TestSession, fields: Record<string, string> = {}) =>
  new URLSearchParams({
    csrf: session.csrf,
    nonce: "a".repeat(22),
    kind: "content",
    subject: "Game announcement",
    context: "Lakeside",
    details: "Personal information posted.",
    ...fields,
  }).toString();
const resolve = (s: TestSession, id: string, outcome = "action") =>
  `csrf=${s.csrf}&report=${id}&outcome=${outcome}`;
const rows = async () =>
  (
    await env.ACCOUNTS.prepare("SELECT * FROM content_reports").all<{
      id: string;
      kind: string;
      reporter_id: string;
      resolved_at: number | null;
      outcome: string | null;
    }>()
  ).results;

it("links the signed-in account to a private report form without a team or a public lookup", async () => {
  const s = await signedIn({ id: player });
  expect(direct).toBe("https://auth.sharpen.here/?report=abuse");
  const account = await get(publicUrl("/signin?guild=none", apex), s);
  expect(await account.text()).toMatch(
    new RegExp(`report=abuse">.*?<b>${REPORT_LABEL}</b>`),
  );
  const page = await get(direct, s);
  expect(page.status).toBe(200);
  expect(page.headers.get("Cache-Control")).toBe("private, no-store");
  expect(page.headers.get("Content-Security-Policy")).toContain(
    "frame-ancestors 'none'",
  );
  const html = await page.text();
  expect(html).toContain(`name="csrf" value="${s.csrf}"`);
  expect(html).toMatch(/name="nonce" value="[a-zA-Z0-9_-]{22}"/);
  expect(html).toContain('value="user"');
  expect(html).toContain('value="content"');
  expect(html).toContain("Only Sharpen’s moderators");
  expect(html).not.toContain(s.accountId);
  expect(html).not.toContain(player);
  expect((await get(direct)).status).toBe(403);
  expect(await rows()).toEqual([]);
  onlyOwnServers();
});

it("keeps the reporter, context and contents out of receipts, links and other accounts", async () => {
  const s = await signedIn({ id: player });
  const another = await signedIn({ id: other });
  const response = await post(
    direct,
    s,
    content(s, {
      kind: "user",
      subject: "  Goalie  ",
      // People need to be able to quote the very messages blocked on a team.
      details: "Threat received:\r\nI will kill you",
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.has("Location")).toBe(false);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const receipt = await response.text();
  expect(receipt).toContain("Report received");
  const saved = await rows();
  expect(saved).toEqual([
    expect.objectContaining({
      reporter_id: s.accountId,
      submitted_at: Date.now(),
      kind: "user",
      subject: "Goalie",
      context: "Lakeside",
      details: "Threat received:\nI will kill you",
      resolved_at: null,
      resolved_by: null,
      outcome: null,
    }),
  ]);
  const id = saved[0]?.id ?? "";
  expect(id).toMatch(/^[a-zA-Z0-9_-]{22}$/);
  expect(kept(receipt, "reference")).toBe(id);
  const own = await (await get(direct, s)).text();
  expect(own).toContain(id);
  expect(own).toContain("Awaiting review");
  for (const privateText of [
    "Goalie",
    "Lakeside",
    "I will kill you",
    player,
    s.accountId,
  ]) {
    expect(receipt).not.toContain(privateText);
    expect(own).not.toContain(privateText);
  }
  for (const viewer of [undefined, another]) {
    expect(await (await get(direct, viewer)).text()).not.toContain(id);
    expect((await post(direct, viewer ?? null, `receipt=${id}`)).status).toBe(
      403,
    );
    expect((await get(inbox, viewer)).status).toBe(404);
  }
  onlyOwnServers();
});

it("rejects ambiguous identity, stale sessions, cross-origin, malformed and overlong input", async () => {
  const s = await signedIn({ id: player });
  const b = await signedIn({ id: other });
  const activity = await signedIn({ id: player }, { audience: "activity" });
  for (const body of [
    content(s, { csrf: b.csrf }),
    content(s, { nonce: "bad" }),
    content(s, { accountId: b.accountId }),
    content(s, { discordId: other }),
    `${content(s)}&kind=user`,
    `${content(s)}&${"x".repeat(16500)}`,
  ])
    expect((await post(direct, s, body)).status).toBe(403);
  const bad: Record<string, string>[] = [
    { kind: "other" },
    { subject: " " },
    { subject: "line\nbreak" },
    { context: "\0" },
    { details: "\u200b" },
    { details: "test\u202e" },
    { subject: "s".repeat(121) },
    { context: "c".repeat(121) },
    { details: "d".repeat(1201) },
  ];
  for (const fields of bad)
    expect((await post(direct, s, content(s, fields))).status).toBe(400);
  const headers: Record<string, string>[] = [
    { Origin: "https://stride.sharpen.here" },
    { "Sec-Fetch-Site": "same-site" },
    { "Content-Type": "text/plain" },
    { Authorization: activity.authorization ?? "" },
    { Cookie: `${s.cookie}; ${b.cookie}` },
  ];
  for (const h of headers)
    expect((await post(direct, s, content(s), h)).status).toBe(403);
  expect((await post(direct, null, content(s))).status).toBe(403);
  await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt=? WHERE id=?')
    .bind(Date.now(), s.accountId)
    .run();
  expect((await post(direct, s, content(s))).status).toBe(403);
  expect((await get(direct, s)).status).toBe(403);
  expect(await rows()).toEqual([]);
  onlyOwnServers();
});

it("lets the sample team preview a report without opening a real case", async () => {
  const demo = await signedIn({ id: "review" }, { audience: "review" });
  expect(await (await get(direct, demo)).text()).toContain(
    "Demo reports won’t be sent",
  );
  const result = await post(direct, demo, content(demo));
  expect(result.status).toBe(200);
  const preview = await result.text();
  expect(preview).toContain("No report was sent");
  expect(preview).not.toContain("Report received");
  expect((await get(inbox, demo)).status).toBe(404);
  expect(await rows()).toEqual([]);
  onlyOwnServers();
});

it("replays one receipt and caps concurrent reports per account across devices, including closed cases", async () => {
  const a = await signedIn({ id: player });
  const b = await signedIn({ id: player });
  const c = await signedIn({ id: other });
  const operator = await signedIn({ id: op });
  const attempts = await Promise.all(
    [a, b].map((s) => post(direct, s, content(s))),
  );
  const saved = await rows();
  expect(saved).toHaveLength(1);
  const id = saved[0]?.id ?? "";
  for (const response of attempts)
    expect(kept(await response.text(), "reference")).toBe(id);
  expect((await post(inbox, operator, resolve(operator, id))).status).toBe(303);
  const burst = await Promise.all(
    [a, b, a, b, a, b].map((s, i) =>
      post(direct, s, content(s, { subject: `Post ${i}` })),
    ),
  );
  expect(burst.map((r) => r.status).sort()).toEqual([
    200, 200, 200, 200, 429, 429,
  ]);
  expect(
    kept(await (await post(direct, b, content(b))).text(), "reference"),
  ).toBe(id);
  expect(await rows()).toHaveLength(5);
  expect((await post(direct, c, content(c))).status).toBe(200);
  vi.setSystemTime(Date.now() + 3600000);
  expect(
    (await post(direct, a, content(a, { subject: "Another" }))).status,
  ).toBe(200);
  expect(await rows()).toHaveLength(7);
  onlyOwnServers();
});

it("lets only current operators review plain text and resolve once, then clears the report text", async () => {
  const s = await signedIn({ id: player });
  const operator = await signedIn({ id: op });
  await post(
    direct,
    s,
    content(s, {
      subject: "<User>",
      context: "<Team>",
      details: "<img src=x>",
    }),
  );
  const id = (await rows())[0]?.id ?? "";
  expect(await cases(operator)).toMatchObject({
    reports: [
      {
        id,
        discordId: player,
        subject: "<User>",
        context: "<Team>",
        details: "<img src=x>",
      },
    ],
  });
  const done = resolve(operator, id);
  for (const visitor of [null, s])
    expect((await post(inbox, visitor, done)).status).toBe(404);
  for (const body of [
    resolve(s, id),
    resolve(operator, id, ""),
    resolve(operator, id, "bad"),
    `${done}&report=${id}`,
    `${done}&resolved_by=other`,
  ])
    expect((await post(inbox, operator, body)).status).toBe(403);
  expect((await post(inbox, operator, done, { Origin: apex })).status).toBe(
    403,
  );
  const closed = await post(inbox, operator, done);
  expect(closed.status).toBe(303);
  expect(closed.headers.get("Location")).toBe(inbox);
  expect(
    (await post(inbox, operator, resolve(operator, id, "duplicate"))).status,
  ).toBe(409);
  expect(await rows()).toEqual([
    expect.objectContaining({
      id,
      resolved_by: operator.accountId,
      resolved_at: Date.now(),
      outcome: "action",
      subject: null,
      context: null,
      details: null,
    }),
  ]);
  expect((await cases(operator)).reports).toEqual([]);
  const lookup = await (await get(direct, s)).text();
  expect(lookup).toContain("Reviewed");
  expect(lookup).not.toContain(operator.accountId);
  await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt=? WHERE id=?')
    .bind(Date.now(), operator.accountId)
    .run();
  expect((await post(inbox, operator, done)).status).toBe(404);
  expect((await get(inbox, operator)).status).toBe(404);
  onlyOwnServers();
});

it("pages through open cases oldest first and limits the reporter to recent receipts", async () => {
  const s = await signedIn({ id: player });
  const operator = await signedIn({ id: op });
  const id = (i: number) => String(i).padStart(22, "a");
  await env.ACCOUNTS.batch(
    Array.from({ length: 13 }, (_, i) =>
      env.ACCOUNTS.prepare(`
      INSERT INTO content_reports (id, reporter_id, submission, kind, subject, context, details, submitted_at)
      VALUES (?, ?, ?, 'user', 'Player', 'Lakeside', 'Details', ?)`).bind(
        id(i),
        s.accountId,
        id(i),
        Date.now() + i,
      ),
    ),
  );
  const first = await cases(operator);
  expect(first.reports.map((report) => report.id)).toEqual(
    Array.from({ length: 12 }, (_, i) => id(i)),
  );
  expect(first.more).toBe(true);
  expect(await cases(operator, 2)).toMatchObject({
    more: false,
    reports: [{ id: id(12) }],
  });
  const own = await (await get(direct, s)).text();
  expect(own).toContain(id(12));
  expect(own).toContain(id(8));
  expect(own).not.toContain(id(7));
  onlyOwnServers();
});

it("dates a past report with its year when that is not this year", async () => {
  const s = await signedIn({ id: player });
  const add = (id: string, at: number) =>
    env.ACCOUNTS.prepare(`
      INSERT INTO content_reports (id, reporter_id, submission, kind, subject, context, details, submitted_at)
      VALUES (?, ?, ?, 'user', 'Player', 'Lakeside', 'Details', ?)`)
      .bind(id, s.accountId, id, at)
      .run();
  await add("o".repeat(22), Date.parse("2024-03-05T20:00:00Z"));
  await add("n".repeat(22), Date.now());
  const html = await (await get(direct, s)).text();
  expect(html).toMatch(
    /<time datetime="2024-03-05[^>]*>Tue Mar 5, 2024<\/time>/,
  );
  expect(html.match(/<time[^>]*>\w{3} \w{3} \d{1,2}<\/time>/g)).toHaveLength(1);
  onlyOwnServers();
});

it("returns to the report only by its exact address", () => {
  expect(checkedReturn(REPORT_ABUSE)).toBe(REPORT_ABUSE);
  for (const near of [
    `${REPORT_ABUSE}&next=/apps`,
    `${REPORT_ABUSE}#top`,
    `/${REPORT_ABUSE}`,
    REPORT_ABUSE.toUpperCase(),
    `${REPORT_ABUSE}\n`,
    direct,
  ])
    expect(checkedReturn(near), near).toBeNull();
});
