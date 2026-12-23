import {
  Avatar,
  Button,
  Clock,
  Plate,
  Sweater,
  SweaterNumber,
  Versus,
} from "@sharpen/ui";
import { useState } from "react";

const owls = { primary: "#12304f", secondary: "#7fd6f7" };
const wolves = { primary: "#e6ebee", secondary: "#1c2127" };

export default function Faceoff() {
  const [left, setLeft] = useState(65);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <div className="stack">
      <Versus
        home={{ name: "Ice Owls", colour: owls.secondary }}
        away={{ name: "Wolves", colour: wolves.secondary }}
      />
      <div className="actions">
        <Sweater
          number="8"
          name="Bo"
          colors={owls}
          label="Ice Owls sweater, Bo, 8"
        />
        <Sweater
          number="10"
          name="Max"
          colors={wolves}
          label="Wolves sweater, Max, 10"
        />
        <SweaterNumber number="8" colors={owls} label="8" />
      </div>
      <div className="actions">
        <Plate number="19" letter="C" />
        Kim
        <Plate number="12" state="late" />
        Moe, late
        <Avatar name="Robin Vale" />
        Robin
      </div>
      <div className="actions" style={{ fontSize: "3rem" }}>
        <Clock time={time} running unlit />
      </div>
      <div className="actions">
        <Button onClick={() => setLeft(Math.max(0, left - 1))}>
          One second
        </Button>
        <Button onClick={() => setLeft(65)}>Start again</Button>
      </div>
    </div>
  );
}
