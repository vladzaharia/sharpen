import { type ChatSource, Citation, Message, Sources } from "@sharpen/ui";
import { useId } from "react";

export default function ScoutNotes() {
  const door = useId();
  const ice = useId();
  const notice: ChatSource = { title: "Rink notice", href: `#${door}` };
  const plan: ChatSource = { title: "Practice plan", href: `#${ice}` };

  return (
    <div className="stack">
      <Message author="Rink staff">
        <span id={door} tabIndex={-1}>
          Doors open at 6 pm.
        </span>
      </Message>
      <Message author="Coach">
        <span id={ice} tabIndex={-1}>
          We skate at 7 pm.
        </span>
      </Message>
      <p>
        One hour to dress. <Citation number={1} source={notice} />{" "}
        <Citation number={2} source={plan} />
      </p>
      <Sources items={[notice, plan]} />
    </div>
  );
}
