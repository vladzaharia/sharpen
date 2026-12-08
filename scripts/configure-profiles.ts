export {};

const token = process.env.DISCORD_BOT_TOKEN;
if (!token) throw new Error("Set DISCORD_BOT_TOKEN in .env.");
const headers = {
  Authorization: `Bot ${token}`,
  "Content-Type": "application/json",
};
const appResponse = await fetch(
  "https://discord.com/api/v10/applications/@me",
  { headers },
);
if (!appResponse.ok) throw new Error(`Discord returned ${appResponse.status}`);
const app = (await appResponse.json()) as { flags: number };
if (!(app.flags & (1 << 15)) && !(app.flags & (1 << 14))) {
  const response = await fetch("https://discord.com/api/v10/applications/@me", {
    method: "PATCH",
    headers,
    body: JSON.stringify({ flags: app.flags | (1 << 15) }),
  });
  if (!response.ok)
    throw new Error(
      `Enabling Server Members Intent returned ${response.status}`,
    );
  await response.body?.cancel();
}
console.log("Server Members Intent enabled.");
