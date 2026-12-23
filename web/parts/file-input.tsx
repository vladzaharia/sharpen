import { FileInput } from "../../packages/ui/src";
import type { States } from "./main";

const long = () =>
  new File(["x"], "the roster of the winter season, final, second copy.csv", {
    type: "text/csv",
  });

export const states: States = {
  Choose: () => <FileInput label="Roster" accept=".csv" />,
  Drop: () => <FileInput label="Photos" drop multiple preview />,
  Chosen: () => <FileInput label="Schedule" files={[long()]} />,
  Unavailable: () => <FileInput label="Logo" disabled />,
};
