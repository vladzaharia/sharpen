import { useState } from "react";
import { Button, ConfirmDialog, Field } from "../../packages/ui/src";
import type { States } from "./main";

type Props = Partial<Parameters<typeof ConfirmDialog>[0]> & { title: string };
const wanted = new URLSearchParams(location.search).get("open");

const asks = (name: string, props: Props) => () => {
  const [open, setOpen] = useState(wanted === name);
  const close = () => setOpen(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Ask {name.toLowerCase()}</Button>
      {open && (
        <ConfirmDialog
          confirm="I’m out"
          cancel="Stay in"
          onClose={close}
          onConfirm={close}
          {...props}
        />
      )}
    </>
  );
};

const all: Record<string, Props> = {
  Question: {
    title: "Out tonight?",
    children: "Your spot on Line 2 opens up.",
  },
  "Gone for good": {
    title: "Delete Wolves?",
    confirm: "Delete game",
    cancel: "Keep game",
    tone: "danger",
    children: (
      <>
        <p>Its replies and lines go too.</p>
        <p className="muted">Nobody is told.</p>
      </>
    ),
  },
  "Team paint": {
    title: "Ask Barn Owls?",
    confirm: "Ask",
    cancel: "Not now",
    paint: { team: "#12355f", second: "#7fd6f7" },
  },
  "Not saved": {
    title: "Cancel tonight?",
    confirm: "Cancel game",
    cancel: "Keep game",
    children: (
      <Field label="Why">
        <input defaultValue="No ice" />
      </Field>
    ),
    error: new Error("Hollander changed this game."),
  },
  "Not yet possible": {
    title: "Merge the players?",
    confirm: "Merge",
    cancel: "Cancel",
    disabled: true,
    children: "Choose a second player first.",
  },
  "Long question": {
    title:
      "Turn off lineups for all upcoming games of Northshore Thunderbirds?",
    confirm: "Turn off lineups",
    cancel: "Keep them on",
  },
};

export const states: States = Object.fromEntries(
  Object.entries(all).map(([name, props]) => [name, asks(name, props)]),
);
