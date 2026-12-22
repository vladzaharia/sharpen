import type { Previews } from "../catalog";
import PracticeOrder from "../examples/PracticeOrder";
import TeamPhoto from "../examples/TeamPhoto";
import type { examples } from "./files";

export const previews = {
  "TeamPhoto.tsx": TeamPhoto,
  "PracticeOrder.tsx": PracticeOrder,
} satisfies Previews<typeof examples>;
