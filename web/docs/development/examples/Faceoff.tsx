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
          number="18"
          name="Moreau"
          colors={owls}
          label="Ice Owls sweater, Moreau, 18"
        />
        <Sweater
          number="9"
          name="Stahl"
          colors={wolves}
          label="Wolves sweater, Stahl, 9"
        />
        <SweaterNumber number="18" colors={owls} label="18" />
      </div>
      <div className="actions">
        <Plate number="24" letter="C" />
        Hollander
        <Plate number="69" state="late" />
        Shoresy, late
        <Avatar name="Julie Gaffney" />
        Gaffney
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
