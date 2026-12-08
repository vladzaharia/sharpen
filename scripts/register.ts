import { commands } from "../src/commands.ts";

const applicationId = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;
if (!applicationId || !/^\d{17,20}$/.test(applicationId) || !token) {
  console.error(
    "Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in the untracked .env file.",
  );
  process.exitCode = 1;
} else if (guildId && !/^\d{17,20}$/.test(guildId)) {
  console.error("DISCORD_GUILD_ID must be a Discord server ID.");
  process.exitCode = 1;
} else {
  const path = guildId
    ? `/applications/${applicationId}/guilds/${guildId}/commands`
    : `/applications/${applicationId}/commands`;
  try {
    for (const command of commands) {
      const response = await fetch(`https://discord.com/api/v10${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Discord returned ${response.status}`);
      await response.body?.cancel();
    }
    const invite = new URL("https://discord.com/oauth2/authorize");
    invite.search = new URLSearchParams({
      client_id: applicationId,
      scope: "bot applications.commands",
      permissions: (19456n | (1n << 51n)).toString(),
      ...(guildId ? { guild_id: guildId } : {}),
    }).toString();
    console.log(
      `/sharpen registered${guildId ? " for the server" : " globally"}.`,
    );
    console.log(`Install: ${invite}`);
  } catch {
    console.error(
      "Command registration failed. Check the application ID, bot token, and server installation.",
    );
    process.exitCode = 1;
  }
}
