import { env, SELF } from "cloudflare:test";
import { expect, it } from "vitest";
import {
  DELETE_ACCOUNT,
  DELETION_REQUESTS,
  REPORT_ABUSE,
  USER_REPORTS,
} from "../src/core/app-head";
import { publicUrl } from "../src/hosts";
import { signedIn } from "./session";

const apex = "https://sharpen.here";
const player = "100000000000000041";
const op = "100000000000000900";
const inboxes = [
  [USER_REPORTS, "/api/platform/reports", "reports"],
  [DELETION_REQUESTS, "/api/platform/deletions", "requests"],
] as const;

const get = (url: string | URL, headers: Record<string, string> = {}) =>
  SELF.fetch(url.toString(), { headers, redirect: "manual" });
const send = (url: string, cookie: string, body: string) =>
  SELF.fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      Cookie: cookie,
      Origin: new URL(url).origin,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
/** What the caller learns: the status, what kind of answer, and the answer. */
const answer = async (response: Response) => [
  response.status,
  response.headers.get("Content-Type"),
  await response.text(),
];

/** One open report and one pending request, so that there is something to keep back. */
async function file() {
  const s = await signedIn({ id: player });
  await send(
    publicUrl(REPORT_ABUSE, apex),
    s.browser,
    new URLSearchParams({
      csrf: s.csrf,
      nonce: "a".repeat(22),
      kind: "content",
      subject: "<Subject>",
      context: "Lakeside",
      details: "Private words",
    }).toString(),
  );
  await send(
    publicUrl(DELETE_ACCOUNT, apex),
    s.browser,
    `csrf=${s.csrf}&confirm=delete`,
  );
  return s;
}

it("answers the two inbox reads with JSON for an operator, and writes no audit entry for them", async () => {
  const s = await file();
  const operator = await signedIn({ id: op });
  const cookie = { Cookie: operator.browser };
  const origin = publicUrl(USER_REPORTS, apex);
  const audit = async () =>
    (await get(new URL("/api/platform/audit", origin), cookie)).json();
  const before = await audit();

  const reports = await get(new URL("/api/platform/reports", origin), cookie);
  expect(reports.status).toBe(200);
  expect(reports.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await reports.json()).toEqual({
    csrf: operator.csrf,
    more: false,
    reports: [
      {
        id: expect.stringMatching(/^[a-zA-Z0-9_-]{22}$/),
        kind: "content",
        subject: "<Subject>",
        context: "Lakeside",
        details: "Private words",
        submittedAt: Date.now(),
        discordId: player,
      },
    ],
  });
  const requests = await get(
    new URL("/api/platform/deletions", origin),
    cookie,
  );
  expect(requests.status).toBe(200);
  expect(requests.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await requests.json()).toEqual({
    csrf: operator.csrf,
    more: false,
    requests: [
      {
        id: expect.any(Number),
        accountId: s.accountId,
        discordId: player,
        name: "Skater",
        avatar: null,
        requestedAt: Date.now(),
        removed: false,
      },
    ],
  });
  // The pages are the app now: nothing of an inbox is in the document.
  for (const [route] of inboxes) {
    const page = await get(publicUrl(route, apex), cookie);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<title>Front Office</title>");
    for (const kept of ["Private words", "Lakeside", player, s.accountId])
      expect(html).not.toContain(kept);
  }
  for (const [, api] of inboxes)
    for (const bad of ["0", "x", "1000000"])
      expect(
        (await get(new URL(`${api}?page=${bad}`, origin), cookie)).status,
      ).toBe(400);
  expect(await audit()).toEqual(before);
});

it("refuses the inbox reads and pages exactly as it refuses a path nobody serves", async () => {
  const s = await file();
  const operator = await signedIn({ id: op });
  const review = await signedIn({ id: "review" }, { audience: "review" });
  const activity = await signedIn({ id: op }, { audience: "activity" });
  const callers: Record<string, string>[] = [
    {},
    { Cookie: s.browser },
    { Cookie: review.browser },
    { Authorization: activity.authorization ?? "" },
    { Cookie: operator.browser, Authorization: "Bearer not-a-session" },
  ];
  const refused = async (headers: Record<string, string>) => {
    for (const [route, api] of inboxes) {
      const inbox = publicUrl(route, apex);
      const unknown = await answer(
        await get(new URL("/api/platform/nothing", inbox), headers),
      );
      expect(unknown[0]).toBeGreaterThanOrEqual(400);
      expect(await answer(await get(new URL(api, inbox), headers))).toEqual(
        unknown,
      );
      expect((await get(inbox, headers)).status).toBe(404);
    }
  };
  for (const headers of callers) await refused(headers);
  // Only reports turn away any Authorization header at all, as before.
  const reports = publicUrl(USER_REPORTS, apex);
  const basic = { Cookie: operator.browser, Authorization: "Basic eA==" };
  expect((await get(reports, basic)).status).toBe(404);
  expect(
    (await get(new URL("/api/platform/reports", reports), basic)).status,
  ).toBe(404);
  // Another host of Sharpen serves neither read, even to an operator.
  for (const [, api] of inboxes)
    expect(
      (
        await get(new URL(api, "https://stride.sharpen.here"), {
          Cookie: operator.browser,
        })
      ).status,
    ).toBe(404);
  await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt=? WHERE id=?')
    .bind(Date.now(), operator.accountId)
    .run();
  await refused({ Cookie: operator.browser });
});
