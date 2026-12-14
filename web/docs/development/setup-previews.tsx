import type { Previews } from "./catalog";
import GameReply from "./examples/GameReply";
import type { examples } from "./setup";

export const previews = {
  "main.tsx": GameReply,
} satisfies Previews<typeof examples>;
