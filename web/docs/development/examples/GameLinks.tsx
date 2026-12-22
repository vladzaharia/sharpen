import { Climb, Strip } from "@sharpen/ui";
import { useState } from "react";

export default function GameLinks() {
  const [bench, setBench] = useState("Home");

  return (
    <div>
      <Climb wide>
        <strong>Friday</strong>
        <span>8:45 PM</span>
      </Climb>
      <Strip
        paint="accent"
        name="Bench"
        fact={bench}
        onPress={() => setBench(bench === "Home" ? "Visitors" : "Home")}
      />
      <Strip paint="snow" name="Game jobs" href="#game-jobs" />
    </div>
  );
}
