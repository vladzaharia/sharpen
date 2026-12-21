import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

// The identity checks run beside another preview. Bind once and use the
// actual listener. A port released by a probe can be taken before Vite starts.
export async function identityPreview(env = {}, onOutput) {
  const child = spawn(
    "npx",
    ["cf", "dev", "--port", "0", "--host", "127.0.0.1", "--", "--bypass-lock"],
    {
      detached: true,
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        SHARPEN_IDENTITY_PREVIEW: "1",
        SESSION_SECRET: randomBytes(32).toString("hex"),
        DISCORD_APPLICATION_ID: "100000000000000999",
        DISCORD_PUBLIC_KEY: "00",
        DISCORD_BOT_TOKEN: "unused",
        DISCORD_CLIENT_SECRET: "unused",
        PLATFORM_OPERATORS: "1",
        LEAGUE_LINK_KEY: randomBytes(32).toString("hex"),
        LEAGUE_LINK_KEYS: "",
        LEAGUE_URL_SERVERS: "100000000000000001",
        LEAGUE_URL_DENY: "",
        ...env,
      },
    },
  );
  const closed = new Promise((resolve) => child.once("close", resolve));
  const kill = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid);
      } catch {}
    }
  };
  process.once("exit", kill);
  async function stop() {
    kill();
    await closed;
    process.off("exit", kill);
  }
  const signal = AbortSignal.timeout(120_000);
  const lines = createInterface({ input: child.stdout, signal });
  child.once("error", (err) => child.stdout.destroy(err));
  try {
    let origin;
    for await (const line of lines) {
      const match = /\bLocal:\s+(http:\/\/127\.0\.0\.1:\d+)\/\s*$/.exec(
        stripVTControlCharacters(line),
      );
      if (match) {
        origin = match[1];
        break;
      }
    }
    signal.throwIfAborted();
    if (!origin)
      throw new Error("Sign-in preview closed before reporting its address");
    if (onOutput) child.stdout.on("data", onOutput);
    child.stdout.resume();
    const up = await fetch(`${origin}/health`, { signal, redirect: "error" });
    await up.body?.cancel();
    if (!up.ok)
      throw new Error(`Sign-in preview ${origin} returned ${up.status}`);
    return { origin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
