import type { Previews } from "../catalog";
import Attendance from "../examples/Attendance";
import ShiftChange from "../examples/ShiftChange";
import type { examples } from "./motion";

export const previews = {
  "Attendance.tsx": Attendance,
  "ShiftChange.tsx": ShiftChange,
} satisfies Previews<typeof examples>;
