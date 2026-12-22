import type { Previews } from "../catalog";
import Attendance from "../examples/Attendance";
import type { examples } from "./motion";

export const previews = {
  "Attendance.tsx": Attendance,
} satisfies Previews<typeof examples>;
