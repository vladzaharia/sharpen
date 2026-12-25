import { env, SELF } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { checkedReturn } from "../src/auth";
import { DELETE_ACCOUNT, DELETION_REQUESTS } from "../src/core/app-head";
import { publicUrl } from "../src/hosts";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";

/** A code a person keeps, as it is read and copied: its groups joined. */
const kept = (html: string, id: string) =>
  new RegExp(`<output[^>]* id="${id}">(.*?)</output>`)
    .exec(html)?.[1]
    ?.replace(/<[^>]*>/g, "");

const apex = "https://sharpen.here";
const direct = publicUrl(DELETE_ACCOUNT, apex);
const inbox = publicUrl(DELETION_REQUESTS, apex);
const requests = async (session: TestSession) =>
  (
    await get(new URL("/api/platform/deletions", inbox).toString(), session)
  ).json<{ requests: { accountId: string; removed: boolean }[] }>();
const player = "100000000000000041";
const op = "100000000000000900";
const get = (url: string, session?: TestSession) =>
  SELF.fetch(url, {
    headers: { Cookie: session?.cookie ?? "" },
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
const confirm = (s: TestSession) => `csrf=${s.csrf}&confirm=delete`;
const rows = async () =>
  (
    await env.ACCOUNTS.prepare("SELECT * FROM account_deletions").all<{
      id: number;
      receipt: string;
      requested_at: number;
      fulfilled_at: number | null;
      account_id: string | null;
      discord_id: string | null;
    }>()
  ).results;

it("links both apps to public deletion information, requires sign-in and never submits on navigation", async () => {
  expect(direct).toBe("https://auth.sharpen.here/?delete=account");
  const policy = await get(publicUrl("/privacy", apex));
  const disclosure = await policy.text();
  expect(disclosure).toContain(`href="${direct}">Request account deletion`);
  expect(disclosure).toContain('id="delete-data"');
  expect(disclosure).toContain("matches your jersey number to your account");
  expect(disclosure).toContain("time on ice, shifts");
  expect(disclosure).toContain("without receiving the link to your account");
  expect(disclosure).toContain("approximate location inferred");
  expect(disclosure).toContain(
    "mailto:support@sharpen.here?subject=Privacy%20request",
  );
  expect(checkedReturn(DELETE_ACCOUNT)).toBe(DELETE_ACCOUNT);
  expect(checkedReturn(`${DELETE_ACCOUNT}&next=/apps`)).toBeNull();
  expect(checkedReturn("/signin")).toBeNull();
  const guest = await get(direct);
  expect(guest.status).toBe(200);
  expect(guest.headers.get("Cache-Control")).toBe("no-store");
  expect(guest.headers.get("Content-Security-Policy")).toContain(
    "frame-ancestors 'none'",
  );
  const html = await guest.text();
  expect(html).toContain("Stride and Rally");
  expect(html).toContain("within 45 days, or one month where the GDPR applies");
  expect(html).toContain('/privacy#deletion">Privacy</a>');
  expect(html).toContain("Your Discord account and messages stay.");
  expect(html).toContain("Sign in to request deletion");
  expect(html).toContain("Check a request");
  expect(html).not.toContain('name="confirm"');
  const s = await signedIn({ id: player, name: "<Forward>" });
  const signed = await get(direct, s);
  const form = await signed.text();
  expect(form).toContain("&#60;Forward&#62;");
  expect(form).not.toContain("<Forward>");
  expect(form).toMatch(
    /<input[^>]*name="confirm" value="delete"[^>]* required>/,
  );
  expect(form).toContain(`name="csrf" value="${s.csrf}"`);
  expect(form).not.toContain(s.accountId);
  expect(form).not.toContain(player);
  outbound.mockResolvedValueOnce(Response.json([]));
  const account = await get(publicUrl("/signin", apex), s);
  const home = await account.text();
  expect(home).toMatch(/<a class="me-row" href="[^"]*delete=account"/);
  expect(home).toContain("Delete account");
  expect(await rows()).toEqual([]);
});

it("stores exactly one request for the current account across devices and retries", async () => {
  const a = await signedIn({ id: player });
  const b = await signedIn({ id: player });
  const submitted = Date.now();
  const receipts = await Promise.all(
    [a, b].map((s) => post(direct, s, confirm(s))),
  );
  for (const res of receipts) {
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(direct);
  }
  const initial = await rows();
  expect(initial).toEqual([
    expect.objectContaining({
      account_id: a.accountId,
      discord_id: player,
      requested_at: submitted,
      fulfilled_at: null,
    }),
  ]);
  const code = initial[0]?.receipt ?? "";
  expect(code).toMatch(/^[a-zA-Z0-9_-]{22}$/);
  vi.setSystemTime(submitted + 3600000);
  expect((await post(direct, b, confirm(b))).status).toBe(303);
  expect(await rows()).toEqual(initial);
  const pending = await (await get(direct, a)).text();
  expect(pending).toContain("Request received");
  expect(kept(pending, "code")).toBe(code);
  expect(pending).toContain("Requested on ");
  expect(pending).toContain(
    "within 45 days, or one month where the GDPR applies",
  );
  expect(pending).toContain('aria-label="Back to account"');
  expect(pending).not.toContain('name="confirm"');
  const other = await signedIn({ id: "100000000000000043" });
  const theirPage = await (await get(direct, other)).text();
  expect(theirPage).not.toContain(code);
  expect(theirPage).toContain("Request deletion");
  outbound.mockClear();
  const read = await post(direct, null, `receipt=${code}`);
  expect(read.headers.has("Location")).toBe(false);
  const status = await read.text();
  expect(status).toContain("Request received");
  expect(status).toContain("Requested on ");
  expect(status).toContain(
    "within 45 days, or one month where the GDPR applies",
  );
  for (const value of [player, a.accountId, code])
    expect(status).not.toContain(value);
  expect((await post(direct, null, "receipt=invalid")).status).toBe(404);
  expect(outbound).not.toHaveBeenCalled();
});

it("rejects selected identities, stale sessions, demo accounts, bearer credentials and unconfirmed or cross-origin posts", async () => {
  const s = await signedIn({ id: player });
  const other = await signedIn({ id: op });
  const demo = await signedIn({ id: "review" }, { audience: "review" });
  const bearer = await signedIn({ id: player }, { audience: "activity" });
  for (const body of [
    `csrf=${s.csrf}`,
    `csrf=${s.csrf}&confirm=no`,
    confirm(other),
    `${confirm(s)}&confirm=delete`,
    `${confirm(s)}&accountId=${other.accountId}`,
    `${confirm(s)}&discordId=${op}`,
    `${confirm(s)}&${"x".repeat(550)}`,
  ])
    expect((await post(direct, s, body)).status).toBe(403);
  const invalidHeaders: Record<string, string>[] = [
    { Origin: "https://stride.sharpen.here" },
    { "Sec-Fetch-Site": "same-site" },
    { "Content-Type": "text/plain" },
    { Authorization: bearer.authorization ?? "" },
    { Cookie: `${s.cookie}; ${other.cookie}` },
  ];
  for (const headers of invalidHeaders)
    expect((await post(direct, s, confirm(s), headers)).status).toBe(403);
  expect((await post(direct, null, confirm(s))).status).toBe(403);
  expect((await post(direct, demo, confirm(demo))).status).toBe(403);
  expect(await (await get(direct, demo)).text()).toContain("sample team");
  await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt=? WHERE id=?')
    .bind(Date.now(), s.accountId)
    .run();
  expect((await post(direct, s, confirm(s))).status).toBe(403);
  expect(await rows()).toEqual([]);
  expect(outbound).not.toHaveBeenCalled();
});

it("only a current platform operator can attest after the account is gone, leaving an anonymous confirmation", async () => {
  const s = await signedIn({ id: player });
  const operator = await signedIn({ id: op });
  await post(direct, s, confirm(s));
  const id = (await rows())[0]?.id;
  const complete = (id: number | undefined) =>
    `csrf=${operator.csrf}&request=${id}&done=yes`;
  for (const user of [undefined, s]) {
    expect((await get(inbox, user)).status).toBe(404);
    expect((await post(inbox, user ?? null, complete(id))).status).toBe(404);
  }
  expect((await requests(operator)).requests).toEqual([
    expect.objectContaining({
      accountId: s.accountId,
      discordId: player,
      removed: false,
      name: expect.any(String),
      avatar: null,
    }),
  ]);
  expect((await post(inbox, operator, complete(id))).status).toBe(409);
  // A synthetic pending request left by manual processing. No account data is removed by this flow.
  const code = "Z".repeat(22);
  await env.ACCOUNTS.prepare(
    "INSERT INTO account_deletions (account_id,discord_id,requested_at,receipt) VALUES (?,?,?,?)",
  )
    .bind("previously-removed", "100000000000000077", Date.now(), code)
    .run();
  const ready = (await rows()).find((row) => row.receipt === code)?.id;
  const queue = await requests(operator);
  expect(queue.requests).toContainEqual(
    expect.objectContaining({ accountId: "previously-removed", removed: true }),
  );
  expect(JSON.stringify(queue)).not.toContain(code);
  for (const body of [
    complete(ready).replace(operator.csrf, s.csrf),
    complete(ready).replace("&done=yes", ""),
    `${complete(ready)}&accountId=${s.accountId}`,
  ])
    expect((await post(inbox, operator, body)).status).toBe(403);
  expect(
    (await post(inbox, operator, complete(ready), { Origin: apex })).status,
  ).toBe(403);
  const ok = await post(inbox, operator, complete(ready));
  expect(ok.status).toBe(303);
  expect(ok.headers.get("Location")).toBe(inbox);
  const result = await rows();
  expect(result.find((row) => row.id === ready)).toMatchObject({
    account_id: null,
    discord_id: null,
    fulfilled_at: Date.now(),
  });
  expect(result.find((row) => row.id === id)).toMatchObject({
    account_id: s.accountId,
    discord_id: player,
    fulfilled_at: null,
  });
  expect(JSON.stringify(await requests(operator))).not.toContain(
    "previously-removed",
  );
  const asked = await (await get(direct)).text();
  expect(asked).toContain("may still hold records that name you");
  expect(asked).not.toContain("across all servers");
  const done = await (await post(direct, null, `receipt=${code}`)).text();
  expect(done).toContain("Account deleted");
  expect(done).toContain("We deleted your Sharpen account on");
  expect(done).toContain("may still hold records that name you");
  expect(done).not.toContain("associated data");
  expect(done).not.toContain(code);
  expect(done).not.toContain("previously-removed");
  await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt=? WHERE id=?')
    .bind(Date.now(), operator.accountId)
    .run();
  expect((await post(inbox, operator, complete(id))).status).toBe(404);
  expect(outbound).not.toHaveBeenCalled();
});
