import { publicUrl } from "../src/hosts.ts";
import { INSTALL_PERMISSIONS } from "../src/install-permissions.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { registerCommands, registerEvents } from "../src/registration.ts";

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
    // The application's own settings are global: a test server leaves them alone.
    if (!guildId) {
      const address = publicUrl("/discord/events", CANONICAL_ORIGIN);
      const status = await registerEvents(token, address, INSTALL_PERMISSIONS);
      console.log(
        `Events to ${address}: status ${status} (${status === 2 ? "on" : "NOT on"}).`,
      );
      if (status !== 2) process.exitCode = 1;
    }
  } catch {
    console.error(
      "Registration failed. Check the application ID, bot token, and server installation.",
    );
    process.exitCode = 1;
  }
}
