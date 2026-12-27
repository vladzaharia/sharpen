import registered from "./discord-emoji-ids.json" with { type: "json" };
import { emojiName } from "./emoji-names";

const images = import.meta.glob<string>("../assets/emojis/*.png", {
  eager: true,
  query: "?inline",
  import: "default",
});

export type GalleryEmoji = {
  /** Its code, which names the file. */
  name: string;
  /** What a person calls it. */
  title: string;
  url: string;
  /** What a Discord message needs to show it. */
  mention: string;
};
/** Emojis of messages that only some people get stay out of the public gallery. */
const UNLISTED = /^(sharpen_)?hone_plus(?![a-z])/;
/** A team logo belongs to one server: `team_…` once, `t<hex>_…` since. */
const TEAM_LOGO = /^(team_|t[a-f\d]{10}_)/;
const listed = Object.entries(registered.emojis)
  .filter(
    ([key, { name }]) =>
      ![key, name].some((word) => UNLISTED.test(word) || TEAM_LOGO.test(word)),
  )
  .map(([name, { id, name: uploaded }]) => {
    const own = `../assets/emojis/${name}.png`;
    const path = own in images ? own : `../assets/emojis/sharpen_${name}.png`;
    const file = path.slice(path.lastIndexOf("/") + 1);
    const title = emojiName(name) ?? name;
    return {
      name,
      title,
      file,
      data: images[path],
      mention: `<:${uploaded}:${id}>`,
    };
  })
  .sort((a, b) => a.title.localeCompare(b.title, "en", { numeric: true }));
/** Only the pictures of the listed emojis have an address. */
const files = new Map(listed.map(({ file, data }) => [file, data]));

/** The set in use: one emoji for one name, whatever older artwork Discord still holds. */
export const emojiCatalogue = (): GalleryEmoji[] =>
  listed.map(({ name, title, file, mention }) => ({
    name,
    title,
    url: `/emojis/files/${file}`,
    mention,
  }));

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
