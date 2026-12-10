import { INSTALL_PERMISSIONS } from "../src/channel-permissions.ts";
import { registerCommands } from "../src/registration.ts";

const applicationId = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
// Dev only: `--dev-guild <id>` registers the commands in one test server. The Worker never reads it.
const flag = process.argv.indexOf("--dev-guild");
const guildId = flag > 0 ? process.argv[flag + 1] : undefined;
if (!applicationId || !/^\d{17,20}$/.test(applicationId) || !token) {
  console.error(
    "Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in the untracked .env file.",
  );
  process.exitCode = 1;
} else if (flag > 0 && !guildId?.match(/^\d{17,20}$/)) {
  console.error("--dev-guild must be followed by a Discord server ID.");
  process.exitCode = 1;
} else {
  try {
    await registerCommands(applicationId, token, guildId);
    const invite = new URL("https://discord.com/oauth2/authorize");
    invite.search = new URLSearchParams({
      client_id: applicationId,
      scope: "bot applications.commands",
      permissions: INSTALL_PERMISSIONS.toString(),
      ...(guildId ? { guild_id: guildId } : {}),
    }).toString();
    console.log(
      `/sharpen, /profile, /team and /rules registered${guildId ? " for the server" : " globally"}.`,
    );
    console.log(`Install: ${invite}`);
  } catch {
    console.error(
      "Command registration failed. Check the application ID, bot token, and server installation.",
    );
    process.exitCode = 1;
  }
}
