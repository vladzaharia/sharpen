import { embedded } from "./client";
import type { Search } from "./router";

export function scopedSearch(
  search: Search,
  guild: string,
  values: Search = {},
) {
  const context = Object.fromEntries(
    embedded
      ? Object.entries(search).filter(([key]) =>
          [
            "frame_id",
            "instance_id",
            "guild_id",
            "channel_id",
            "platform",
            "location_id",
            "custom_id",
            "mobile_orientation",
            "parent_origin",
          ].includes(key),
        )
      : [],
  );
  return { ...context, guild: guild || undefined, ...values };
}
