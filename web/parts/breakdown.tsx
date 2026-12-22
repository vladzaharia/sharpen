import { Breakdown } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Bar: () => (
    <Breakdown
      label="Hollows"
      items={[
        { label: "1/2″", value: 12 },
        { label: "5/8″", value: 7 },
        { label: "3/8″", value: 2 },
      ]}
    />
  ),
  Donut: () => (
    <Breakdown
      label="Hollows ring"
      variant="donut"
      items={[
        { label: "1/2″", value: 12 },
        { label: "5/8″", value: 7 },
      ]}
    />
  ),
  List: () => (
    <Breakdown
      label="Change"
      variant="list"
      items={[
        {
          label:
            "Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators",
          value: 12,
        },
        { label: "Away", value: -4 },
        { label: "None", value: null },
      ]}
    />
  ),
};
