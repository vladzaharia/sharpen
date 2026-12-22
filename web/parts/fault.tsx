import { CalendarX, CircleDot } from "lucide-react";
import { Button, Fault } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Rows: () => (
    <ul>
      <Fault
        tone="error"
        sign={<CalendarX />}
        name="Schedule didn't update"
        since="Last good Wed 4:48 PM"
        action={<Button variant="primary">Try again</Button>}
      />
      <Fault
        sign={<CircleDot />}
        name="2 hollows are low"
        since="Since Monday"
        action={<Button>Open</Button>}
      />
      <Fault name="Schedule" resolved="Up to date" />
    </ul>
  ),
  "Too long": () => (
    <ul>
      <Fault
        name="The Thursday development skate has three games without a time"
        since="Since the league published its winter schedule on Monday"
        action={<Button>Add from a file</Button>}
      />
    </ul>
  ),
};
