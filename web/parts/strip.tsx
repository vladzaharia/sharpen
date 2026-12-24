import { Users } from "lucide-react";
import { Strip } from "../../packages/ui/src";
import type { States } from "./main";
import { crests, teams } from "./pages";

const nothing = () => {};
export const states: States = {
  "In a row": () => (
    <div>
      <Strip
        paint={teams.barn}
        sign={crests.barn}
        name="Can you sub?"
        fact="Sun 7:15"
        onPress={nothing}
      />
      <Strip
        paint={teams.hawks}
        sign={crests.hawks}
        name="Fog Hawks, in or out?"
        fact="Wed 23"
        onPress={nothing}
      />
      <Strip
        paint="trouble"
        sign={<Users />}
        name="No goalie"
        fact="8 min to ask"
        onPress={nothing}
      />
    </div>
  ),
  "A link": () => (
    <Strip
      paint="snow"
      sign={<Users />}
      name="Line 2, left wing"
      href="#line"
    />
  ),
  "Two facts, one under the other": () => (
    <Strip
      paint={teams.owls}
      sign={crests.owls}
      name="Dolo"
      fact={
        <>
          5/8″<small>8:50 PM</small>
        </>
      }
      onPress={nothing}
    />
  ),
  "With a picture": () => (
    <Strip
      paint="accent"
      sign={<Users />}
      name="Your goal, Sunday"
      art={<div className="parts-pages__rink" />}
      onPress={nothing}
    />
  ),
  "Too long": () => (
    <Strip
      paint={teams.north}
      sign={crests.north}
      name="Northshore Community Hockey Association, away"
      fact="Wednesday Dec 23"
      onPress={nothing}
    />
  ),
  "Without a sign": () => (
    <Strip paint="steel" name="3 done" fact="2 sharpened" onPress={nothing} />
  ),
};
