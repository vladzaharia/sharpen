import { Hand } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Field,
  Form,
  Reveal,
  Sheet,
  Switch,
  SwitchBlock,
} from "../../packages/ui/src";
import type { States } from "./main";

function Nudge({ label = "Nudge who has not answered" }: { label?: string }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <Switch label={label} checked={on} onCheckedChange={setOn} />
      <Reveal when={on}>
        <Field label={`Hours before, ${label.toLowerCase()}`}>
          <input inputMode="numeric" defaultValue="24" required />
        </Field>
        <Field label="Channel">
          <input defaultValue="#ice-owls" />
        </Field>
      </Reveal>
    </>
  );
}

/** On a phone the sheet stands on its foot: it is the head that moves. */
function InSheet() {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Reminders</Button>
      {open && (
        <Sheet
          title="Reminders"
          onClose={() => setOpen(false)}
          footer={<Button variant="primary">Save</Button>}
        >
          <Nudge label="Game day" />
          <Nudge label="Lineup" />
          <SwitchBlock
            name="Available to sub"
            sign={<Hand />}
            value={sub}
            onChange={setSub}
            note="For captains and alternates who list you as a sub"
          >
            <Field label="Puck drop before">
              <input type="time" defaultValue="20:00" />
            </Field>
          </SwitchBlock>
        </Sheet>
      )}
    </>
  );
}

function SavedWhileClosing() {
  const [on, setOn] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <Form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(true);
      }}
    >
      <Switch label="Remind me" checked={on} onCheckedChange={setOn} />
      <Reveal when={on}>
        <Field label="Minutes before">
          <input inputMode="numeric" required />
        </Field>
      </Reveal>
      <Button type="submit">Save reminder</Button>
      <p role="status">{saved ? "Reminder saved" : ""}</p>
    </Form>
  );
}

function ClosedFromWithin() {
  const [on, setOn] = useState(true);
  return (
    <div className="stack">
      <Button onClick={() => setOn(true)}>Show the note</Button>
      <Button disabled>Unavailable</Button>
      <Reveal when={on}>
        <Button onClick={() => setOn(false)}>Done with the note</Button>
      </Reveal>
    </div>
  );
}

export const states: States = {
  "Off means closed": () => (
    <Form className="stack">
      <Nudge />
      <p>What stands under it.</p>
    </Form>
  ),
  "In a sheet": InSheet,
  "Saved while closing": SavedWhileClosing,
  "Closed from within": ClosedFromWithin,
};
