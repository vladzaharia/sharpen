import type { Previews } from "./catalog";
import GameJobs from "./examples/GameJobs";
import type { examples } from "./setup";

export const previews = {
  "main.tsx": GameJobs,
} satisfies Previews<typeof examples>;
