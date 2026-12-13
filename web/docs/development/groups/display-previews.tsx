import type { Previews } from "../catalog";
import Attendance from "../examples/Attendance";
import Carpool from "../examples/Carpool";
import LockerCards from "../examples/LockerCards";
import PracticeTimes from "../examples/PracticeTimes";
import TeamColor from "../examples/TeamColor";
import type { examples } from "./display";

export const previews = {
  "TeamColor.tsx": TeamColor,
  "Attendance.tsx": Attendance,
  "Carpool.tsx": Carpool,
  "LockerCards.tsx": LockerCards,
  "PracticeTimes.tsx": PracticeTimes,
} satisfies Previews<typeof examples>;
