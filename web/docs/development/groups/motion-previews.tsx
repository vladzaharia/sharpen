import type { Previews } from "../catalog";
import Attendance from "../examples/Attendance";
import NewTime from "../examples/NewTime";
import ShiftChange from "../examples/ShiftChange";
import type { examples } from "./motion";

export const previews = {
  "Attendance.tsx": Attendance,
  "NewTime.tsx": NewTime,
  "ShiftChange.tsx": ShiftChange,
} satisfies Previews<typeof examples>;
