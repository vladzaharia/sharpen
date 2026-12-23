import { Meter, Progress } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Meter: () => (
    <Meter
      label="Credits"
      value={9}
      held={6}
      max={30}
      valueText="9 of 30, 6 held"
    />
  ),
  Tone: () => (
    <Meter
      label="Ring life"
      value={92}
      tone="warning"
      valueText="92 of 100 cycles"
    />
  ),
  Line: () => <Progress label="Upload" value={40} />,
  Waiting: () => <Progress label="Sending" />,
  Ring: () => <Progress label="Drill" value={70} shape="ring" />,
  Empty: () => <Meter label="Used" value={0} />,
};
