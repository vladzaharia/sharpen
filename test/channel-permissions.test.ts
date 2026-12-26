import { describe, expect, it } from "vitest";
import {
  allowUrl,
  channelPermissions,
  channelReaders,
  hasPanelPermissions,
  hasPostPermissions,
  hasThreadPermissions,
  INSTALL_PERMISSIONS,
  installUrl,
  silentRoles,
} from "../src/channel-permissions";

const guild = "100000000000000002";
const bot = "100000000000000009";
const role = "100000000000000010";
const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const PIN = 1n << 51n;
const roles = [
  { id: guild, permissions: String(VIEW | SEND) },
  { id: role, permissions: String(PIN) },
];

describe("channel permissions", () => {
  it("grants the base role permissions", () => {
    const granted = channelPermissions(guild, bot, [role], roles, []);
    expect(hasPanelPermissions(granted)).toBe(true);
    expect(
      hasPostPermissions(channelPermissions(guild, bot, [], roles, [])),
    ).toBe(true);
    expect(
      hasPanelPermissions(channelPermissions(guild, bot, [], roles, [])),
    ).toBe(false);
  });
  it("applies an everyone deny, a role allow over it, then a member overwrite", () => {
    const deny = { id: guild, type: 0, allow: "0", deny: String(SEND) };
    expect(
      hasPostPermissions(channelPermissions(guild, bot, [role], roles, [deny])),
    ).toBe(false);
    const roleAllow = { id: role, type: 0, allow: String(SEND), deny: "0" };
    expect(
      hasPostPermissions(
        channelPermissions(guild, bot, [role], roles, [deny, roleAllow]),
      ),
    ).toBe(true);
    const memberDeny = { id: bot, type: 1, allow: "0", deny: String(VIEW) };
    expect(
      hasPostPermissions(
        channelPermissions(guild, bot, [role], roles, [
          deny,
          roleAllow,
          memberDeny,
        ]),
      ),
    ).toBe(false);
  });
  it("lets Administrator bypass every overwrite", () => {
    const admin = [{ id: guild, permissions: String(1n << 3n) }];
    const deny = { id: guild, type: 0, allow: "0", deny: String(VIEW | SEND) };
    expect(
      hasPanelPermissions(channelPermissions(guild, bot, [], admin, [deny])),
    ).toBe(true);
  });
});

describe("install link permissions", () => {
  it("asks only for what every server needs", () => {
    // View Channel, Send Messages, Embed Links, Attach Files, Read Message History.
    expect(INSTALL_PERMISSIONS).toBe(117760n);
    expect(hasPostPermissions(INSTALL_PERMISSIONS)).toBe(true);
    expect(hasPanelPermissions(INSTALL_PERMISSIONS)).toBe(false);
    expect(hasThreadPermissions(INSTALL_PERMISSIONS)).toBe(false);
  });

  const application = "100000000000000001";
  const off = { panel: false, captains: false, forum: false };
  const THREADS = (1n << 36n) | (1n << 38n);
  const asked = (held: bigint, on = off) =>
    BigInt(
      new URL(
        allowUrl(
          application,
          guild,
          [
            {
              id: role,
              name: "Sharpen",
              permissions: String(held),
              tags: { bot_id: application },
            },
          ],
          on,
        ) ?? "",
      ).searchParams.get("permissions") ?? "",
    );

  it("adds what is on, and keeps what the role holds", () => {
    expect(asked(0n, { ...off, panel: true })).toBe(INSTALL_PERMISSIONS | PIN);
    expect(asked(0n, { ...off, captains: true })).toBe(
      INSTALL_PERMISSIONS | THREADS,
    );
    expect(asked(0n, { ...off, forum: true })).toBe(
      INSTALL_PERMISSIONS | (1n << 38n),
    );
    // A server added with the older, wider set keeps pins and threads.
    expect(asked(PIN | THREADS)).toBe(INSTALL_PERMISSIONS | PIN | THREADS);
  });

  it("never carries Administrator or a right outside the list", () => {
    expect(asked((1n << 3n) | (1n << 28n) | PIN)).toBe(
      INSTALL_PERMISSIONS | PIN,
    );
  });

  it("carries the right to ring everyone only where the role holds it", () => {
    const EVERYONE = 1n << 17n;
    expect(asked(EVERYONE)).toBe(INSTALL_PERMISSIONS | EVERYONE);
    expect(
      asked(0n, { panel: true, captains: true, forum: true }) & EVERYONE,
    ).toBe(0n);
  });

  it("gives no address while the role cannot be read", () => {
    expect(allowUrl(application, guild, null, off)).toBeNull();
    expect(allowUrl(application, guild, [], off)).toBeNull();
  });

  it("names who else reads a channel by role", () => {
    const list = [{ id: guild, name: "everyone", permissions: String(VIEW) }];
    expect(channelReaders(guild, list, [])).toEqual({
      everyone: true,
      roleIds: [],
    });
    expect(
      channelReaders(guild, list, [
        { id: guild, type: 0, allow: "0", deny: String(VIEW) },
        { id: role, type: 0, allow: String(VIEW), deny: "0" },
      ]),
    ).toEqual({ everyone: false, roleIds: [role] });
  });

  it("finds a role that cannot be rung, until it can", () => {
    const list = (mentionable: boolean, held = "0") => [
      { id: guild, name: "everyone", permissions: held },
      { id: role, name: "Ice Owls", permissions: "0", mentionable },
    ];
    expect(silentRoles(list(false), guild, application)).toContain(role);
    expect(silentRoles(list(true), guild, application)).not.toContain(role);
    expect(
      silentRoles(list(false, String(1n << 17n)), guild, application),
    ).toEqual([]);
  });

  it("builds the Reinstall link for one server with the install set", () => {
    const url = new URL(installUrl("100000000000000001", "100000000000000002"));
    expect(url.origin + url.pathname).toBe(
      "https://discord.com/oauth2/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "100000000000000001",
      scope: "bot applications.commands",
      permissions: "117760",
      guild_id: "100000000000000002",
      disable_guild_select: "true",
    });
    expect(
      new URL(installUrl("100000000000000001")).searchParams.has("guild_id"),
    ).toBe(false);
  });
});
