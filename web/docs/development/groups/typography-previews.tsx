import type { Previews } from "../catalog";
import CopyRoster from "../examples/CopyRoster";
import FilmArchive from "../examples/FilmArchive";
import TeamBulletin from "../examples/TeamBulletin";
import type { examples } from "./typography";

export const previews = {
  "TeamBulletin.tsx": TeamBulletin,
  "FilmArchive.tsx": FilmArchive,
  "CopyRoster.tsx": CopyRoster,
} satisfies Previews<typeof examples>;
