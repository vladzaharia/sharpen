import { Timeline } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Trip: () => (
    <Timeline
      label="Trip"
      items={[
        { id: "a", label: "Leave", when: "8:30" },
        {
          id: "b",
          label:
            "Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators",
          when: "8:55",
          current: true,
        },
        { id: "c", label: "On ice", when: "9:30" },
      ]}
    />
  ),
  Empty: () => <Timeline label="None" items={[]} />,
};
