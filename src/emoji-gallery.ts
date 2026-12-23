import { discordRequest } from "./discord";
import type { Env } from "./env";

const images = import.meta.glob<string>("../assets/emojis/*.{png,gif}", {
  eager: true,
  query: "?inline",
  import: "default",
});

type RemoteEmoji = { id: string; name: string; animated?: boolean };
export type GalleryEmoji = {
  name: string;
  id?: string;
  animated: boolean;
  url: string;
};
/** Emojis of messages that only some people get stay out of the public gallery. */
const UNLISTED = /^sharpen_hone_plus(?![a-z])/;
const files = new Map(
  Object.entries(images)
    .map(
      ([path, data]) => [path.slice(path.lastIndexOf("/") + 1), data] as const,
    )
    .filter(([name]) => !UNLISTED.test(name)),
);
const builtins: GalleryEmoji[] = Array.from(files.keys(), (file) => ({
  name: file.replace(/\.(png|gif)$/, ""),
  animated: file.endsWith(".gif"),
  url: `/emojis/files/${file}`,
}));
let remote:
  | {
      applicationId: string;
      expires: number;
      items: RemoteEmoji[];
    }
  | undefined;
let loading: Promise<RemoteEmoji[]> | undefined;
// Team logos belong to one server each (legacy team_ names, then server-tagged
// t<hex>_ names), so the public gallery never lists or serves them.
const TEAM_LOGO = /^(team_|t[a-f\d]{10}_)/;
const ART_SUFFIX = /_[a-f\d]{6}$/;

async function applicationEmojis(env: Env): Promise<RemoteEmoji[]> {
  if (!env.DISCORD_APPLICATION_ID || !env.DISCORD_BOT_TOKEN) return [];
  if (
    remote?.applicationId === env.DISCORD_APPLICATION_ID &&
    remote.expires > Date.now()
  )
    return remote.items;
  if (loading) return loading;
  loading = (async () => {
    try {
      const result = await discordRequest<{ items: RemoteEmoji[] }>(
        "GET",
        `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
        undefined,
        env.DISCORD_BOT_TOKEN,
      );
      const items = (result?.items ?? []).filter(
        (item) =>
          /^\d{17,20}$/.test(item.id) &&
          /^[a-zA-Z0-9_]{2,32}$/.test(item.name) &&
          !TEAM_LOGO.test(item.name) &&
          !UNLISTED.test(item.name),
      );
      remote = {
        applicationId: env.DISCORD_APPLICATION_ID,
        expires: Date.now() + 60_000,
        items,
      };
      return items;
    } catch {
      // Keep the gallery available while Discord is unavailable or rate limiting.
      const items =
        remote?.applicationId === env.DISCORD_APPLICATION_ID
          ? remote.items
          : [];
      remote = {
        applicationId: env.DISCORD_APPLICATION_ID,
        expires: Date.now() + 60_000,
        items,
      };
      return items;
    } finally {
      loading = undefined;
    }
  })();
  return loading;
}

export async function emojiCatalogue(env: Env): Promise<GalleryEmoji[]> {
  const emojis = new Map(builtins.map((emoji) => [emoji.name, emoji]));
  // New artwork is uploaded as `<name>_<hash>` beside the old; it lists once,
  // under the file's name, and the newer upload wins.
  const listed = (await applicationEmojis(env)).toSorted(
    (a, b) => Number(ART_SUFFIX.test(a.name)) - Number(ART_SUFFIX.test(b.name)),
  );
  for (const emoji of listed) {
    const animated = Boolean(emoji.animated);
    const stem = emoji.name.replace(ART_SUFFIX, "");
    const name = files.has(`${stem}.png`) ? stem : emoji.name;
    emojis.set(name, {
      id: emoji.id,
      name,
      animated,
      url:
        (!animated && emojis.get(name)?.url) ||
        `/emojis/discord/${emoji.id}.${animated ? "gif" : "png"}`,
    });
  }
  return [...emojis.values()].sort((a, b) =>
    a.name.localeCompare(b.name, "en", { numeric: true }),
  );
}

export async function emojiFile(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  const file = path.match(/^\/emojis\/files\/([a-zA-Z0-9_]+\.(png|gif))$/);
  if (file) {
    const data = files.get(file[1] ?? "");
    if (!data) return new Response("Not found", { status: 404 });
    const base64 = data.slice(data.indexOf(",") + 1);
    const bytes = Uint8Array.from(atob(base64), (character) =>
      character.charCodeAt(0),
    );
    return new Response(bytes, {
      headers: {
        "Content-Type": file[2] === "gif" ? "image/gif" : "image/png",
        "Content-Disposition": `inline; filename="${file[1]}"`,
      },
    });
  }
  const discord = path.match(/^\/emojis\/discord\/(\d{17,20})\.(png|gif)$/);
  if (!discord) return new Response("Not found", { status: 404 });
  const emoji = (await applicationEmojis(env)).find(
    (item) => item.id === discord[1],
  );
  if (!emoji || (emoji.animated ? "gif" : "png") !== discord[2])
    return new Response("Not found", { status: 404 });
  const image = await fetch(
    `https://cdn.discordapp.com/emojis/${emoji.id}.${discord[2]}?size=128&quality=lossless`,
    {
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!image.ok) {
    await image.body?.cancel();
    return new Response("Image unavailable", { status: 502 });
  }
  return new Response(image.body, {
    headers: {
      "Content-Type": emoji.animated ? "image/gif" : "image/png",
      "Content-Disposition": `inline; filename="${emoji.name}.${discord[2]}"`,
    },
  });
}
