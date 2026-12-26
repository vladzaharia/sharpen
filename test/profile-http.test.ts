import { runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { safeReturnPath } from "../src/auth";
import { PHONE_REFUSED } from "../src/copy";
import { EMOJI_PLACES, TEAM_LOGO_BUDGET } from "../src/core/team-logos";
import { teamModule } from "../src/team/module";
import { setPhone } from "../src/team/phone";
import {
  admin,
  action as bookingAction,
  creation,
  guildId,
  registeredHandle,
  registerPlayer,
  reservations,
  userId,
  workshop,
} from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let session: TestSession;
async function login(operator = true) {
  // Role permission bits are cached for a minute.
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: [], user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: operator ? "32" : "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });
  session = await signedIn({ id: userId, name: "Skater" });
  return session.cookie;
}
async function inventory() {
  await workshop().bootstrap(guildId);
  await workshop().profileMutation(admin, {
    action: "label-create",
    count: 1,
    requestId: crypto.randomUUID(),
  });
  return (await workshop().labelInventory(admin)).labels[0]?.code ?? "";
}
describe("profile and label HTTP boundaries", () => {
  it("does not send a signed-in nonmember into a sign-in loop", async () => {
    const cookie = await login(false);
    outbound.mockImplementation(async (input) =>
      String(input).endsWith(`/members/${userId}`)
        ? new Response(null, { status: 404 })
        : Response.json([]),
    );
    const response = await SELF.fetch(
      `https://sharpen.example/api/profile?guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error:
        "You don’t have access to this server. Check your Discord account or ask a server admin.",
      code: "not-member",
    });
  });
  it("tries automatic Discord authorization and falls back once when consent is required", async () => {
    const next = `/profile?guild=${guildId}`;
    const fetchAs = (input: string | URL, cookie = "") =>
      SELF.fetch(input, {
        headers: {
          "CF-Connecting-IP": "203.0.113.7",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        redirect: "manual",
      });
    const jarOf = (...responses: Response[]) =>
      responses
        .flatMap((response) => response.headers.getSetCookie())
        .map((line) => line.split(";")[0])
        .join("; ");
    const start = () =>
      fetchAs(
        `https://sharpen.example/auth/discord?next=${encodeURIComponent(next)}`,
      );
    const begin = await start();
    const authorize = new URL(begin.headers.get("Location") ?? "");
    expect(authorize.searchParams.get("prompt")).toBe("none");
    expect(authorize.searchParams.get("scope")).toBe("identify");
    const cookie = jarOf(begin);
    const callback = `https://sharpen.example/auth/callback/discord?state=${authorize.searchParams.get("state")}`;
    // Discord cannot answer silently: one more start, this time asking for consent.
    const fallback = await fetchAs(
      `${callback}&error=consent_required`,
      cookie,
    );
    expect(fallback.status).toBe(302);
    const retryUrl = new URL(fallback.headers.get("Location") ?? "");
    expect(retryUrl.pathname).toBe("/auth/discord");
    expect(retryUrl.searchParams.get("next")).toBe(next);
    const retry = await fetchAs(retryUrl);
    expect(
      new URL(retry.headers.get("Location") ?? "").searchParams.get("prompt"),
    ).toBe("consent");
    // A refused consent is not retried again: it ends on the cancelled page.
    const denied = await fetchAs(`${callback}&error=access_denied`, cookie);
    expect(denied.headers.get("Location")).toBe(
      "/auth/finish?error=access_denied",
    );
    const cancelled = await fetchAs(
      new URL(denied.headers.get("Location") ?? "", "https://sharpen.example"),
      cookie,
    );
    expect(cancelled.status).toBe(400);
    // The same code in a second attempt completes the sign-in.
    const second = await start();
    const state = new URL(
      second.headers.get("Location") ?? "",
    ).searchParams.get("state");
    outbound.mockImplementation(async (input) =>
      String(input).endsWith("/oauth2/token")
        ? Response.json({ access_token: "test-only" })
        : Response.json({ id: userId, username: "Skater", avatar: null }),
    );
    const complete = await fetchAs(
      `https://sharpen.example/auth/callback/discord?code=test-only&state=${state}`,
      jarOf(second),
    );
    expect(complete.status).toBe(302);
    expect(complete.headers.get("Location")).toBe("/auth/finish");
    expect(complete.headers.getSetCookie().join("\n")).toContain(
      "__Secure-sharpen.session_token=",
    );
    const finish = await fetchAs(
      "https://sharpen.example/auth/finish",
      jarOf(second, complete),
    );
    expect(finish.status).toBe(302);
    expect(finish.headers.get("Location")).toBe(next);
  });
  it.each([false, true])(
    "opens a new member's own profile without a target ID (operator: %s)",
    async (operator) => {
      const cookie = await login(operator);
      const response = await SELF.fetch(
        `https://sharpen.example/api/profile?guild=${guildId}`,
        { headers: { Cookie: cookie } },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        operator,
        guildId,
        profile: { discord_id: userId, registered_at: null },
        ...(operator ? { equipment: { cyclesPerBlade: 4 } } : {}),
      });
    },
  );
  it("changes an owner's preference transactionally without changing the physical hollow", async () => {
    expectLogs("request_failed:input");
    await registerPlayer();
    const cookie = await login(false);
    const url = `https://sharpen.example/api/profile-action?guild=${guildId}`;
    const requestId = crypto.randomUUID();
    const change = (id: string, preferredHollow: string) =>
      SELF.fetch(url, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          action: "profile-preference",
          profileId: id,
          preferredHollow,
          currentHollow: preferredHollow,
          currentHollowConfirmed: true,
          requestId,
        }),
      });
    expect((await change("100000000000000019", "fire-1_2")).status).toBe(403);
    expect((await change(userId, "unknown")).status).toBe(400);
    expect((await change(userId, "fire-1_2")).status).toBe(200);
    expect((await change(userId, "radius-5_8")).status).toBe(200);
    const saved = await workshop().profile(admin, userId);
    expect(saved.preferred_hollow).toBe("fire-1_2");
    expect(saved.current_hollow).toBe("radius-1_2");
    expect(saved.person.number).toBe("87");
  });
  it("finds exactly who wears a number, and both when two do", async () => {
    const [one, two, longer] = [
      "100000000000000031",
      "100000000000000032",
      "100000000000000033",
    ];
    for (const id of [one, two, longer]) await registerPlayer(id);
    const numbers = { [one]: "1", [two]: "1", [longer]: "11" };
    for (const [id, number] of Object.entries(numbers)) {
      const { person } = await workshop().profile(admin, id);
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec(
          "UPDATE people SET number=? WHERE id=?",
          number,
          person.id,
        ),
      );
    }
    const response = await SELF.fetch(
      `https://sharpen.example/api/profiles?guild=${guildId}&number=1`,
      { headers: { cookie: await login() } },
    );
    expect(response.status).toBe(200);
    const { profiles } = await response.json<{
      profiles: { person: { number: string } }[];
    }>();
    expect(profiles.map(({ person }) => person.number)).toEqual(["1", "1"]);
  });
  it("leaves the recorded physical cut to sharpeners", async () => {
    await registerPlayer();
    const save = async (operator: boolean) =>
      SELF.fetch(
        `https://sharpen.example/api/profile-action?guild=${guildId}`,
        {
          method: "POST",
          headers: {
            Cookie: await login(operator),
            Origin: "https://sharpen.example",
            "Content-Type": "application/json",
            "X-CSRF-Token": session.csrf,
          },
          body: JSON.stringify({
            action: "profile-save",
            name: "Skater",
            number: "87",
            team: "Independent",
            currentHollow: "fire-1_2",
            currentHollowConfirmed: true,
            requestId: crypto.randomUUID(),
          }),
        },
      );
    expect((await save(false)).status).toBe(200);
    expect((await workshop().profile(admin, userId)).current_hollow).toBe(
      "radius-1_2",
    );
    expect((await save(true)).status).toBe(200);
    expect((await workshop().profile(admin, userId)).current_hollow).toBe(
      "fire-1_2",
    );
  });
  it("caps each server's team logo emojis and lists only that server's logos", async () => {
    expectLogs("request_failed:input");
    const cookie = await login();
    const membership = outbound.getMockImplementation();
    if (!membership) throw new Error("Missing membership fixture");
    const items: { id: string; name: string }[] = [];
    outbound.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith(`/guilds/${guildId}/emojis`))
        return Response.json([{ id: "100000000000000090", name: "local" }]);
      if (url.endsWith("/channels")) return Response.json([]);
      const removed = /\/applications\/\d+\/emojis\/(\d+)$/.exec(url)?.[1];
      if (removed && init?.method === "DELETE") {
        items.splice(
          items.findIndex((item) => item.id === removed),
          1,
        );
        return new Response(null, { status: 204 });
      }
      if (!url.endsWith("/emojis")) return membership(input, init);
      if (init?.method === "GET") return Response.json({ items });
      const emoji = {
        id: String(100000000000000100n + BigInt(items.length)),
        name: JSON.parse(String(init?.body)).name,
      };
      items.push(emoji);
      return Response.json(emoji);
    });
    const headers = {
      Cookie: cookie,
      Origin: "https://sharpen.example",
      "Content-Type": "application/json",
      "X-CSRF-Token": session.csrf,
    };
    const upload = (image: string) =>
      SELF.fetch(`https://sharpen.example/api/team-logo?guild=${guildId}`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          teamName: "Ice Owls",
          image: `data:image/png;base64,${image}`,
        }),
      });
    expect((await upload("YQ==")).status).toBe(200);
    const prefix = `${items[0]?.name.split("_")[0]}_`;
    expect(prefix).toMatch(/^t[a-f\d]{10}_$/);
    expect(items[0]?.name.length).toBeLessThanOrEqual(32);
    items.push(
      { id: "100000000000000080", name: "t0000000000_rival_00000000" },
      { id: "100000000000000081", name: "team_legacy_owls" },
      { id: "100000000000000082", name: "team_someone_else" },
    );
    await workshop().profileMutation(admin, {
      action: "team-save",
      name: "Legacy Owls",
      logoEmojiId: "100000000000000081",
      logoEmojiName: "team_legacy_owls",
      requestId: crypto.randomUUID(),
    });
    const teams = await (
      await SELF.fetch(`https://sharpen.example/api/teams?guild=${guildId}`, {
        headers: { Cookie: cookie },
      })
    ).json<{ emojis: { id: string }[] }>();
    expect(teams.emojis.map((emoji) => emoji.id).sort()).toEqual(
      [items[0]?.id, "100000000000000081", "100000000000000090"].sort(),
    );
    await workshop().profileMutation(admin, {
      action: "team-save",
      name: "Ice Owls",
      logoEmojiId: items[0]?.id,
      logoEmojiName: items[0]?.name,
      requestId: crypto.randomUUID(),
    });
    // Snowflakes from 59 minutes ago: too recent to reclaim.
    const now = BigInt(Date.now() - 3_540_000 - 1_420_070_400_000) << 22n;
    for (let i = 1; i < 25; i++)
      items.push({ id: String(now + BigInt(i)), name: `${prefix}owls_${i}` });
    const capped = await upload("Yg==");
    expect(capped.status).toBe(400);
    expect(await capped.json()).toEqual({
      error: "This server has reached its team logo limit.",
    });
    expect((await upload("YQ==")).status).toBe(200);
    // Once they are an hour old, the oldest logo no team uses is reclaimed.
    vi.setSystemTime(Date.now() + 120_000);
    expect((await upload("Yg==")).status).toBe(200);
    const deletes = outbound.mock.calls.filter(
      ([, init]) => init?.method === "DELETE",
    );
    expect(deletes.map(([input]) => String(input).split("/").at(-1))).toEqual([
      String(now + 1n),
    ]);
    expect(items.some((item) => item.id === items[0]?.id)).toBe(true);
    expect(items.filter((item) => item.name.startsWith(prefix))).toHaveLength(
      25,
    );
  });
  it("counts only team logos against the logo budget", async () => {
    expectLogs("request_failed:input");
    const cookie = await login();
    const membership = outbound.getMockImplementation();
    if (!membership) throw new Error("Missing membership fixture");
    const drawn = EMOJI_PLACES - TEAM_LOGO_BUDGET;
    const builtIn = Array.from({ length: drawn }, (_, i) => ({
      id: String(200000000000000000n + BigInt(i)),
      name: `built_in_${i}`,
    }));
    const logos = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: String(300000000000000000n + BigInt(i)),
        name: `t${(i % 0xfffffffff).toString(16).padStart(10, "0")}_x_${i}`,
      }));
    let items = [...builtIn, ...logos(TEAM_LOGO_BUDGET - 1)];
    outbound.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith(`/guilds/${guildId}/emojis`)) return Response.json([]);
      if (!url.endsWith("/emojis")) return membership(input, init);
      if (init?.method === "GET") return Response.json({ items });
      const emoji = {
        id: "400000000000000000",
        name: JSON.parse(String(init?.body)).name,
      };
      items = [...items, emoji];
      return Response.json(emoji);
    });
    const upload = (image: string) =>
      SELF.fetch(`https://sharpen.example/api/team-logo?guild=${guildId}`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          teamName: "Ice Owls",
          image: `data:image/png;base64,${image}`,
        }),
      });
    // One place is left beside the built-in set: the last logo still fits.
    expect((await upload("YQ==")).status).toBe(200);
    // The budget is spent.
    const full = await upload("Yg==");
    expect(full.status).toBe(400);
    expect(await full.json()).toEqual({
      error: "Team logo uploads are unavailable right now.",
    });
  });
  it("replaces uploaded team logos and reuses a completed upload on retry", async () => {
    const cookie = await login();
    const membership = outbound.getMockImplementation();
    if (!membership) throw new Error("Missing membership fixture");
    const items = [{ id: "100000000000000007", name: "team_ice_owls" }];
    outbound.mockImplementation(async (input, init) => {
      if (!String(input).endsWith("/emojis")) return membership(input, init);
      if (init?.method === "GET") return Response.json({ items });
      const { name } = JSON.parse(String(init?.body));
      const emoji = {
        id: String(100000000000000007n + BigInt(items.length)),
        name,
      };
      items.push(emoji);
      return Response.json(emoji);
    });
    const upload = async (image: string) => {
      const response = await SELF.fetch(
        `https://sharpen.example/api/team-logo?guild=${guildId}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            Origin: "https://sharpen.example",
            "Content-Type": "application/json",
            "X-CSRF-Token": session.csrf,
          },
          body: JSON.stringify({
            teamName: "Ice Owls",
            image: `data:image/png;base64,${image}`,
          }),
        },
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as { emoji: { id: string } }).emoji.id;
    };
    const first = await upload("YQ==");
    expect(await upload("YQ==")).toBe(first);
    expect(await upload("Yg==")).not.toBe(first);
    expect(items).toHaveLength(3);
  });
  it("lets a signed-in member sign out with their CSRF token", async () => {
    const cookie = await login(false);
    const signOut = (token: string) =>
      SELF.fetch("https://sharpen.example/api/logout", {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
        },
      });
    expect((await signOut("invalid")).status).toBe(403);
    const response = await signOut(session.csrf);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(outbound).not.toHaveBeenCalled();
    for (const path of [
      `/api/profile?guild=${guildId}`,
      "/api/profile-servers",
    ])
      expect(
        (
          await SELF.fetch(`https://sharpen.example${path}`, {
            headers: { Cookie: cookie },
          })
        ).status,
      ).toBe(401);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("requires operator access for QR workflows even when scanning one's own sticker", async () => {
    await registerPlayer();
    const code = await inventory();
    await workshop().profileMutation(admin, {
      action: "label-assign",
      code,
      profileId: userId,
      expectedProfileId: null,
      label: "Left skate",
      requestId: crypto.randomUUID(),
    });
    const cookie = await login(false);
    const own = await SELF.fetch(
      `https://sharpen.example/api/profile?guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );
    expect(own.status).toBe(200);
    expect(
      ((await own.json()) as { profile: { codes: unknown[] } }).profile.codes,
    ).toEqual([]);
    for (const path of [
      `/api/labels`,
      `/api/label-details?code=${code}`,
      `/api/profile-label?code=${code}`,
    ]) {
      const u = new URL(path, "https://sharpen.example");
      u.searchParams.set("guild", guildId);
      expect(
        (await SELF.fetch(u, { headers: { Cookie: cookie } })).status,
      ).toBe(403);
    }
    const response = await SELF.fetch(
      `https://sharpen.example/api/profile-action?guild=${guildId}`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          action: "label-create",
          count: 20,
          requestId: crypto.randomUUID(),
        }),
      },
    );
    expect(response.status).toBe(403);
  });
  it("checks the reviewed label before sending a preview, print or revoke", async () => {
    const code = await inventory();
    const cookie = await login();
    const details = async () => {
      const response = await SELF.fetch(
        `https://sharpen.example/api/label-details?guild=${guildId}&code=${code}`,
        { headers: { Cookie: cookie } },
      );
      expect(response.status).toBe(200);
      const { revision } = await response.json<{ revision: string }>();
      expect(revision).toMatch(/^[0-9a-f]{64}$/);
      return revision;
    };
    const image = (revision: string, theme: string) =>
      SELF.fetch(
        `https://sharpen.example/api/profile-label?guild=${guildId}&code=${code}&theme=${theme}`,
        { headers: { Cookie: cookie, "If-Match": `"${revision}"` } },
      );
    const old = await details();
    await workshop().profileMutation(admin, {
      action: "label-assign",
      code,
      expectedProfileId: null,
      label: "Other skates",
      requestId: crypto.randomUUID(),
    });
    const fresh = await details();
    expect(fresh).not.toBe(old);
    for (const theme of ["light", "dark"]) {
      const refused = await image(old, theme);
      expect(refused.status).toBe(412);
      expect(await refused.text()).not.toContain("Other skates");
      const current = await image(fresh, theme);
      expect(current.status).toBe(200);
      expect(current.headers.get("content-type")).toContain("image/svg+xml");
      expect(await current.text()).toContain(code);
    }
    const stale = await SELF.fetch(
      `https://sharpen.example/api/profile-action?guild=${guildId}`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          action: "label-revoke",
          code,
          expectedLabelRevision: old,
          requestId: crypto.randomUUID(),
        }),
      },
    );
    expect(stale.status).toBe(412);
    expect(await details()).toBe(fresh);
  });
  it("prints unassigned square labels but requires a linked registered player for personalized labels", async () => {
    expectLogs("request_failed:input");
    const code = await inventory();
    const cookie = await login();
    const square = await SELF.fetch(
      `https://sharpen.example/api/profile-label?guild=${guildId}&code=${code}&size=1.25`,
      { headers: { Cookie: cookie } },
    );
    expect(square.status).toBe(200);
    expect(square.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await square.text()).toContain('width="31.75mm" height="31.75mm"');
    const personalized = await SELF.fetch(
      `https://sharpen.example/api/profile-label?guild=${guildId}&code=${code}&variant=player`,
      { headers: { Cookie: cookie } },
    );
    expect(personalized.status).toBe(400);
    const publicRoute = await SELF.fetch(
      `https://sharpen.example/api/label?code=${code}`,
    );
    expect(await publicRoute.json()).toEqual({ guildId });
  });
  it("requires CSRF protection for assignment and preserves safe QR return paths through OAuth", async () => {
    const code = await inventory();
    const cookie = await login();
    const blocked = await SELF.fetch(
      `https://sharpen.example/api/profile-action?guild=${guildId}`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://wrong.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          action: "label-revoke",
          code,
          requestId: crypto.randomUUID(),
        }),
      },
    );
    expect(blocked.status).toBe(403);
    expect(
      (await workshop().labelDetails(admin, code)).label.revoked_at,
    ).toBeNull();
    expect(safeReturnPath(`/s/${code}`)).toBe(`/s/${code}`);
    for (const unsafe of [
      "//evil.example",
      "https://evil.example",
      "/\\evil.example",
      "/s/code\r\nLocation:x",
    ])
      expect(safeReturnPath(unsafe)).toBe("/go");
  });
  it("finds and names nobody by the league's spelling for a Sharpener", async () => {
    const restore = useTeamModule(teamModule);
    onTestFinished(restore);
    const sharpener = "100000000000000041";
    await registerPlayer();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: sharpener },
    });
    const { person } = await workshop().profile(admin, userId);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '1', '1', 'Rink Spelling', 1)",
      );
      state.storage.sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '1', '1', 'test', 1)",
        person.id,
      );
    });
    const actor = { ...admin, roles: [sharpener], permissions: "0" };
    const found = await workshop().profileDirectory(actor, "rink");
    expect(found.total).toBe(0);
    const all = await workshop().profileDirectory(actor);
    expect(all.total).toBe(1);
    expect(all.profiles.map(({ name }) => name)).not.toContain("Rink Spelling");
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO skate_labels (code, profile_id, label, created_at, id, batch_id, published_at) VALUES ('AAAAAAAAAAAA', ?, 'Skates', 1, 'one', 'b', 1)",
        userId,
      );
    });
    expect((await workshop().labelInventory(actor, "rink")).total).toBe(0);
    const [label] = (await workshop().labelInventory(actor)).labels;
    expect(label?.player_name).not.toBe("Rink Spelling");
  });
  it("lists channel names only to a manager, and gives a Sharpener no Teams page", async () => {
    const operator = "100000000000000041";
    const manager = "100000000000000042";
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: operator, managerRoleIds: [manager] },
    });
    const teams = async (roles: string[], status = 200) => {
      vi.setSystemTime(Date.now() + 61_000);
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith(`/members/${userId}`))
          return Response.json({ roles, user: { username: "Skater" } });
        if (url.endsWith("/roles"))
          return Response.json([
            { id: guildId, name: "everyone", permissions: "1024" },
            {
              id: "100000000000000052",
              name: "Sharpen",
              permissions: "0",
              managed: true,
              tags: { bot_id: env.DISCORD_APPLICATION_ID },
            },
          ]);
        if (url.endsWith(`/guilds/${guildId}`))
          return Response.json({ owner_id: "100000000000000099" });
        if (url.endsWith("/channels"))
          return Response.json([
            { id: "100000000000000051", name: "private-staff", type: 0 },
          ]);
        if (url.includes("/members/")) return Response.json({ roles: [] });
        if (url.endsWith("/emojis")) return Response.json([]);
        throw new Error(`Unexpected network request ${url}`);
      });
      session = await signedIn({ id: userId, name: "Skater" });
      const cookie = session.cookie;
      const response = await SELF.fetch(
        `https://sharpen.example/api/teams?guild=${guildId}`,
        { headers: { Cookie: cookie } },
      );
      expect(response.status).toBe(status);
      return response.json<{
        channels: { name: string }[] | null;
        reinstallUrl: string | null;
      }>();
    };
    expect((await teams([manager])).channels?.map((c) => c.name)).toEqual([
      "private-staff",
    ]);
    expect((await teams([manager])).reinstallUrl).toContain(
      "discord.com/oauth2/authorize",
    );
    // Team setup is manager work: a Sharpener's read is refused, and leaks nothing.
    expect(await teams([operator], 403)).toEqual({
      error: "Only a manager can see this.",
    });
  });
  it("lets a manager list people and open one, and keeps every other operator route closed", async () => {
    const restore = useTeamModule(teamModule);
    onTestFinished(restore);
    const operator = "100000000000000041";
    const manager = "100000000000000042";
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: operator, managerRoleIds: [manager] },
    });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      }),
    );
    await registerPlayer("100000000000000077");
    const { cookie } = await signedIn({ id: userId, name: "Skater" });
    const read = async (roles: string[], path: string, status = 200) => {
      vi.setSystemTime(Date.now() + 61_000);
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith(`/members/${userId}`))
          return Response.json({ roles, user: { username: "Skater" } });
        if (url.endsWith("/roles"))
          return Response.json([
            { id: guildId, name: "everyone", permissions: "0" },
          ]);
        if (url.endsWith(`/guilds/${guildId}`))
          return Response.json({ owner_id: "100000000000000099" });
        throw new Error(`Unexpected network request ${url}`);
      });
      const response = await SELF.fetch(
        `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
        { headers: { Cookie: cookie } },
      );
      expect(response.status).toBe(status);
      return response.json<Record<string, unknown>>();
    };
    const person = "/api/profile?id=100000000000000077";
    const list = await read([manager], "/api/profiles");
    expect((list.profiles as unknown[]).length).toBeGreaterThan(0);
    const opened = await read([manager], person);
    expect(opened.events).toBeUndefined();
    expect(opened.equipment).toBeUndefined();
    expect(opened.operator).toBe(false);
    expect(opened.profile).toMatchObject({
      codes: [],
      reservations: [],
      history: [],
      used_hollows: [],
    });
    // The operator's reads keep what a manager does not get.
    const work = await read([operator], person);
    expect(work.profile).toMatchObject({
      preferred_hollow: "radius-1_2",
    });
    expect(work.equipment).toMatchObject({
      rings: expect.arrayContaining([
        {
          id: "radius-1_2",
          generation: 1,
          remaining: 320,
          enabled: expect.any(Boolean),
        },
      ]),
    });
    expect(work.equipment).not.toHaveProperty("members");
    expect(
      (await read([operator], "/api/profile")).equipment,
    ).not.toHaveProperty("rings");
    expect(await read([operator], "/api/profiles")).toHaveProperty("sync");
    // Everything else operator-only stays refused for a manager, and a plain member cannot read people.
    expect(await read([manager], "/api/sharpening-events", 403)).toEqual({
      error: "Operator access required.",
    });
    expect(await read([manager], "/api/profile?code=ABCDEFGH", 403)).toEqual({
      error: "Operator access required.",
    });
    expect(await read([], "/api/profiles", 403)).toEqual({
      error: "Operator access required.",
    });
    expect(await read([], person, 403)).toEqual({
      error: "Operator access required.",
    });
  });
});

describe("who the manager phone reads and writes refuse", () => {
  const operator = "100000000000000041";
  const manager = "100000000000000042";
  const captain = "100000000000000043";
  const alternate = "100000000000000044";
  const person = "100000000000000077";
  const setup = async (teamsOn: boolean) => {
    const restore = useTeamModule(teamModule);
    onTestFinished(restore);
    await workshop().bootstrap(guildId);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: {
        operatorRoleId: operator,
        managerRoleIds: [manager],
        captainRoleId: captain,
        alternateRoleId: alternate,
      },
    });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: teamsOn, at: 0, by: "test" },
      }),
    );
    await registerPlayer(person);
    session = await signedIn({ id: userId, name: "Skater" });
  };
  const call = async (
    roles: string[],
    path: string,
    body?: Record<string, unknown>,
  ) => {
    vi.setSystemTime(Date.now() + 61_000);
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles, user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error(`Unexpected network request ${url}`);
    });
    const cookie = session.cookie;
    return SELF.fetch(
      `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
      body
        ? {
            method: "POST",
            headers: {
              Cookie: cookie,
              Origin: "https://sharpen.example",
              "Content-Type": "application/json",
              "X-CSRF-Token": session.csrf,
            },
            body: JSON.stringify(body),
          }
        : { headers: { Cookie: cookie } },
    );
  };

  const phonePath = (id: string) => `/api/person-phone?person=${id}`;
  const refusePhone = (personId: string) =>
    runInDurableObject(workshop(), (_, state) =>
      setPhone(state.storage.sql, personId, personId, "", 1, {
        roles: { captainRoleId: captain, alternateRoleId: alternate },
      }),
    );
  const postPhone = (personId: string, fields: Record<string, unknown>) =>
    call([manager], "/api/profile-action", {
      action: "phone-save",
      requestId: crypto.randomUUID(),
      personId,
      ...fields,
    });

  it("reads a refusal only in another person's manager editor while Teams is on", async () => {
    await setup(true);
    const personId = (await workshop().profile(admin, person)).person.id;
    const path = phonePath(personId);
    const refused = { phone: null, edit: false, refused: true };
    const unavailable = { phone: null, edit: false };
    expect(await (await call([manager], path)).json()).toEqual({
      phone: null,
      edit: true,
    });
    expect(await (await call([manager], phonePath("missing"))).json()).toEqual(
      unavailable,
    );
    await refusePhone(personId);
    expect(await (await call([manager], path)).json()).toEqual(refused);
    for (const roles of [[], [operator], [captain], [alternate]])
      expect(await (await call(roles, path)).json()).toEqual(unavailable);
    expectLogs("request_failed:input");
    const denied = await postPhone(personId, { phone: "4155550132" });
    expect(denied.status).toBe(400);
    expect(await denied.json()).toMatchObject({ error: PHONE_REFUSED });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      }),
    );
    expect(await (await call([manager], path)).json()).toEqual(unavailable);
  });

  it("lets only sharpeners and managers cancel a reservation, and only sharpeners work the bench", async () => {
    await setup(true);
    const event = creation();
    await registeredHandle(event);
    await registeredHandle(bookingAction(event.id, "book", person));
    const post = async (roles: string[], action: string) =>
      (
        await call(roles, "/api/profile-action", {
          action,
          requestId: crypto.randomUUID(),
          profileId: person,
          sessionId: event.id,
          slot: 0,
        })
      ).status;
    for (const roles of [[], [captain], [alternate]])
      expect(await post(roles, "reservation-cancel")).toBe(403);
    for (const action of ["walkin-add", "walkin-remove", "profile-undo"])
      expect(await post([manager], action)).toBe(403);
    expect(await reservations(event.id)).toHaveLength(1);
    expect(await post([manager], "reservation-cancel")).toBe(200);
    expect(await reservations(event.id)).toHaveLength(0);
    await registeredHandle(bookingAction(event.id, "book", person));
    expect(await post([operator], "reservation-cancel")).toBe(200);
    expect(await reservations(event.id)).toHaveLength(0);
  });

  it("omits phone details and refusals from profiles and the people list", async () => {
    await setup(true);
    const personId = (await workshop().profile(admin, person)).person.id;
    await refusePhone(personId);
    for (const roles of [[manager], [operator], [manager, operator]]) {
      for (const path of [`/api/profile?id=${person}`, "/api/profiles"]) {
        const response = await call(roles, path);
        expect(response.status).toBe(200);
        expect(await response.text()).not.toMatch(
          /"refused"|"phoneSource"|"phone"/,
        );
      }
    }
  });

  it("keeps a saved number unless the manager explicitly clears it", async () => {
    await setup(true);
    const personId = (await workshop().profile(admin, person)).person.id;
    const path = phonePath(personId);
    expect((await postPhone(personId, { phone: "4155550132" })).status).toBe(
      200,
    );
    expectLogs("request_failed:input");
    for (const fields of [
      {},
      { phone: null },
      { phone: "  " },
      { phone: 4155550133 },
      { phone: [] },
      { phone: {} },
    ]) {
      expect((await postPhone(personId, fields)).status).toBe(400);
      expect(await (await call([manager], path)).json()).toEqual({
        phone: "+14155550132",
        edit: true,
      });
    }
    expect((await postPhone(personId, { phone: "" })).status).toBe(200);
    expect(await (await call([manager], path)).json()).toEqual({
      phone: null,
      edit: true,
    });
  });

  it("a manager on a server with Teams off is refused the people list and a person", async () => {
    await setup(false);
    for (const path of ["/api/profiles", `/api/profile?id=${person}`])
      expect((await call([manager], path)).status).toBe(403);
  });

  it("an Alternate and a Captain are refused the people list and a person", async () => {
    await setup(true);
    for (const role of [alternate, captain])
      for (const path of ["/api/profiles", `/api/profile?id=${person}`])
        expect((await call([role], path)).status).toBe(403);
  });

  it("a manager is refused the label list, a label's details and an event roster", async () => {
    await setup(true);
    for (const path of [
      "/api/labels",
      "/api/label-details?code=ABCDEFGH",
      "/api/event-roster?event=e1",
    ])
      expect((await call([manager], path)).status).toBe(403);
  });

  it("a manager saving another person's profile is refused", async () => {
    await setup(true);
    const response = await call([manager], "/api/profile-action", {
      action: "profile-save",
      requestId: crypto.randomUUID(),
      profileId: person,
      preferredHollow: "radius-1_2",
    });
    expect(response.status).toBe(403);
  });
});
