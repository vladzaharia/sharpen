import type { Previews } from "../catalog";
import LineExport from "../examples/LineExport";
import RinkDirectory from "../examples/RinkDirectory";
import type { examples } from "./actions";

export const previews = {
  "RinkDirectory.tsx": RinkDirectory,
  "LineExport.tsx": LineExport,
} satisfies Previews<typeof examples>;
