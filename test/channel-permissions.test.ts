import { describe, expect, it } from "vitest";
import {
  channelPermissions,
  hasPanelPermissions,
  hasPostPermissions,
  hasThreadPermissions,
  INSTALL_PERMISSIONS,
  installUrl,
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
  it("cover the panel, posts and the Captains thread", () => {
    expect(hasPanelPermissions(INSTALL_PERMISSIONS)).toBe(true);
    expect(hasPostPermissions(INSTALL_PERMISSIONS)).toBe(true);
    expect(hasThreadPermissions(INSTALL_PERMISSIONS)).toBe(true);
    // View Channel, Send Messages, Embed Links, Attach Files, Read Message History, Create Private Threads, Send Messages in Threads, Pin Messages.
    expect(INSTALL_PERMISSIONS.toString()).toBe("2252143411186688");
  });

  it("builds the Reinstall link for one server with the full permissions", () => {
    const url = new URL(installUrl("100000000000000001", "100000000000000002"));
    expect(url.origin + url.pathname).toBe(
      "https://discord.com/oauth2/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "100000000000000001",
      scope: "bot applications.commands",
      permissions: "2252143411186688",
      guild_id: "100000000000000002",
      disable_guild_select: "true",
    });
    expect(
      new URL(installUrl("100000000000000001")).searchParams.has("guild_id"),
    ).toBe(false);
  });
});
