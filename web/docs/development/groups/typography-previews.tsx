import type { Previews } from "../catalog";
import FilmArchive from "../examples/FilmArchive";
import LineExport from "../examples/LineExport";
import TeamBulletin from "../examples/TeamBulletin";
import type { examples } from "./typography";

export const previews = {
  "TeamBulletin.tsx": TeamBulletin,
  "FilmArchive.tsx": FilmArchive,
  "LineExport.tsx": LineExport,
} satisfies Previews<typeof examples>;
