import type { Previews } from "../catalog";
import IceBooking from "../examples/IceBooking";
import type { examples } from "./dates";

export const previews = {
  "IceBooking.tsx": IceBooking,
} satisfies Previews<typeof examples>;
