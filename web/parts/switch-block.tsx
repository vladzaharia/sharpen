import { Hand } from "lucide-react";
import { useState } from "react";
import { Field, SwitchBlock, type SwitchMessage } from "../../packages/ui/src";
import type { States } from "./main";

function Block({
  name = "Available to sub",
  on = false,
  message,
  pending,
  fact,
  blocked,
}: {
  name?: string;
  on?: boolean;
  message?: SwitchMessage;
  pending?: boolean;
  fact?: string;
  blocked?: string;
}) {
  const [value, setValue] = useState(on);
  return (
    <SwitchBlock
      name={name}
      sign={<Hand size={24} />}
      value={value}
      onChange={setValue}
      message={message}
      pending={pending}
      fact={fact}
      blocked={blocked}
    >
      <Field label="Puck drop before">
        <input type="time" defaultValue="22:00" />
      </Field>
    </SwitchBlock>
  );
}

const retry = () => {};

export const states: States = {
  Off: () => <Block fact="Off until Jan 4" />,
  On: () => <Block on />,
  Waiting: () => (
    <Block
      message={{
        tone: "waits",
        text: "Turns on when connected",
        action: "Cancel",
        onAction: retry,
      }}
    />
  ),
  Failed: () => (
    <Block
      on
      message={{
        tone: "failed",
        text: "Couldn’t save.",
        action: "Try again",
        onAction: retry,
      }}
    />
  ),
  Pending: () => <Block pending />,
  "Long name, blocked": () => (
    <Block
      name="Keep my calendar up to date with every change to the schedule"
      blocked="Ask a manager."
    />
  ),
};
