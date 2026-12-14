import {
  AnswerControl,
  CapacityTicks,
  HeadcountBar,
  Heading,
  JerseyDisc,
  Panel,
} from "@sharpen/ui";
import { useState } from "react";

export default function GameReply({ level = 3 }: { level?: 1 | 3 }) {
  const [reply, setReply] = useState("In");
  const counts = {
    in: 13 + Number(reply === "In"),
    maybe: Number(reply === "Maybe"),
    out: 2 + Number(reply === "Out"),
    noReply: 1,
  };

  return (
    <Panel className="stack">
      <div className="spread">
        <Heading level={level} size="md">
          Ice Owls vs Northshore
        </Heading>
        <div className="actions">
          <JerseyDisc number="7" variant="me" size={40} />
          <strong>Sam</strong>
        </div>
      </div>
      <AnswerControl
        label="Your reply"
        options={[
          { label: "In", value: "In" },
          { label: "Maybe", value: "Maybe" },
          { label: "Out", value: "Out" },
        ]}
        value={reply}
        onChange={setReply}
      />
      <HeadcountBar counts={counts} roll />
      <CapacityTicks label="Skaters" filled={counts.in} capacity={15} />
    </Panel>
  );
}
