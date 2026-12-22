import { Settings, Users } from "lucide-react";
import { Band, Button, IconButton, Poster } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  "Full, with a poster": () => (
    <Band paint="accent" sign={<Users />} name="Ice Owls" fact="Winter 2026">
      <Poster as="h2" lines={["7–3–1"]} />
    </Band>
  ),
  "A team's paint": () => (
    <Band
      paint={{ team: "#12355f", second: "#7fd6f7" }}
      name="Northshore"
      fact="Tonight"
      action={<Button>Directions</Button>}
    >
      <Poster as="h2" lines={["9:30 PM"]} />
    </Band>
  ),
  Low: () => (
    <Band
      low
      heading="h2"
      paint="accent"
      sign={<Users />}
      name="Players"
      fact="29"
      action={
        <IconButton label="Roster settings">
          <Settings aria-hidden />
        </IconButton>
      }
    />
  ),
  "Too long": () => (
    <Band
      low
      heading="h2"
      paint="steel"
      name="Lakeside Thursday night development skaters"
      fact="129"
      action={<Button>Add a player</Button>}
    />
  ),
};
