import type { Previews } from "../catalog";
import AccessSample from "../examples/AccessSample";
import CameraSettings from "../examples/CameraSettings";
import LineupImport from "../examples/LineupImport";
import PracticeDetails from "../examples/PracticeDetails";
import RentalRate from "../examples/RentalRate";
import RinkContact from "../examples/RinkContact";
import type { examples } from "./fields";

export const previews = {
  "AccessSample.tsx": AccessSample,
  "RinkContact.tsx": RinkContact,
  "RentalRate.tsx": RentalRate,
  "PracticeDetails.tsx": PracticeDetails,
  "LineupImport.tsx": LineupImport,
  "CameraSettings.tsx": CameraSettings,
} satisfies Previews<typeof examples>;
