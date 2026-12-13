import type { Previews } from "../catalog";
import Attendance from "../examples/Attendance";
import TeamColor from "../examples/TeamColor";
import type { examples } from "./display";

export const previews = {
  "TeamColor.tsx": TeamColor,
  "Attendance.tsx": Attendance,
} satisfies Previews<typeof examples>;
