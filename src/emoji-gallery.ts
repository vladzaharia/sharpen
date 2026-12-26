import registered from "./discord-emoji-ids.json" with { type: "json" };

const images = import.meta.glob<string>("../assets/emojis/*.png", {
  eager: true,
  query: "?inline",
  import: "default",
});

export type GalleryEmoji = {
  name: string;
  url: string;
  /** What a Discord message needs to show it. */
  mention: string;
};
/** Emojis of messages that only some people get stay out of the public gallery. */
const UNLISTED = /^(sharpen_)?hone_plus(?![a-z])/;
const files = new Map(
  Object.entries(images)
    .map(
      ([path, data]) => [path.slice(path.lastIndexOf("/") + 1), data] as const,
    )
    .filter(([name]) => !UNLISTED.test(name)),
);

/** The set in use: one emoji for one name, whatever older artwork Discord still holds. */
export const emojiCatalogue = (): GalleryEmoji[] =>
  Object.entries(registered.emojis)
    .filter(([name]) => !UNLISTED.test(name))
    .map(([name, { id, name: uploaded }]) => {
      const file = files.has(`${name}.png`) ? name : `sharpen_${name}`;
      return {
        name,
        url: `/emojis/files/${file}.png`,
        mention: `<:${uploaded}:${id}>`,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));

export function emojiFile(pathname: string): Response {
  const file = pathname.match(/^\/emojis\/files\/([a-zA-Z0-9_]+\.png)$/)?.[1];
  const data = file && files.get(file);
  if (!data) return new Response("Not found", { status: 404 });
  const base64 = data.slice(data.indexOf(",") + 1);
  const bytes = Uint8Array.from(atob(base64), (character) =>
    character.charCodeAt(0),
  );
  return new Response(bytes, {
    headers: {
      "Content-Type": "image/png",
      "Content-Disposition": `inline; filename="${file}"`,
    },
  });
}
