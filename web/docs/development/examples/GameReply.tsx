import { AnswerControl, JerseyDisc, Panel } from "@sharpen/ui";
import { useState } from "react";

export default function GameReply() {
  const [reply, setReply] = useState("In");

  return (
    <Panel>
      <div className="spread">
        <h3>Ice Owls vs Northshore</h3>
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
    </Panel>
  );
}
