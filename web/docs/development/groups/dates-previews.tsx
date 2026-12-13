import type { Previews } from "../catalog";
import IceBooking from "../examples/IceBooking";
import PracticeDay from "../examples/PracticeDay";
import RoadTrip from "../examples/RoadTrip";
import ShiftClock from "../examples/ShiftClock";
import type { examples } from "./dates";

export const previews = {
  "PracticeDay.tsx": PracticeDay,
  "RoadTrip.tsx": RoadTrip,
  "IceBooking.tsx": IceBooking,
  "ShiftClock.tsx": ShiftClock,
} satisfies Previews<typeof examples>;
