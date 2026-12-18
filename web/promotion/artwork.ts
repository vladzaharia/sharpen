import { card } from "./cards";
import type { Data } from "./graphics";
import { poster } from "./posters";

export type Artwork = "card" | Parameters<typeof poster>[0];

export function artwork(kind: Artwork, data: Data): string {
  if (data.links.length < 1 || data.links.length > 2)
    throw new Error("Choose one or two destinations.");
  if (kind !== "card") return poster(kind, data);
  if (data.app === "sharpen") throw new Error("Choose a handout audience.");
  return card({ ...data, app: data.app });
}
