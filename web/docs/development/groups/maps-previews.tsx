import type { Previews } from "../catalog";
import ArenaPlan from "../examples/ArenaPlan";
import PlayBook from "../examples/PlayBook";
import type { examples } from "./maps";

export const previews = {
  "ArenaPlan.tsx": ArenaPlan,
  "PlayBook.tsx": PlayBook,
} satisfies Previews<typeof examples>;
