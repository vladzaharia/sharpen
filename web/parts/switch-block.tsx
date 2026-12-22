import { Clock, Eye, Hand } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import {
  Crest,
  Field,
  SwitchBlock,
  SwitchBlockValue,
  SwitchHalves,
  type SwitchMessage,
} from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import type { States } from "./main";

/** As wide as the panel it stands in: a phone, or the side of a page. */
const Panel = ({ children }: { children: ReactNode }) => (
  <div
    style={
      {
        inlineSize: "min(25.5rem, 100vw)",
        marginInline: "calc(var(--pad) * -1)",
        "--pad": "16px",
      } as CSSProperties
    }
  >
    {children}
  </div>
);

type Look = {
  name?: string;
  on?: boolean;
  message?: SwitchMessage;
  pending?: boolean;
  fact?: string;
  blocked?: string;
  paint?: Paint;
};

function Sub({ name = "Available to sub", on = false, ...look }: Look) {
  const [value, setValue] = useState(on);
  const [open, setOpen] = useState(false);
  return (
    <SwitchBlock
      name={name}
      sign={<Hand />}
      value={value}
      onChange={setValue}
      note="For captains and alternates who list you as a sub"
      {...look}
    >
      <SwitchBlockValue
        sign={<Clock />}
        label="Puck drop before"
        value={open ? "9:15" : "8:00"}
        unit="PM"
        open={open}
        onOpen={() => setOpen(!open)}
      />
    </SwitchBlock>
  );
}

function Clips({ name = "Clips for goalies", on = false, ...look }: Look) {
  const [value, setValue] = useState(on);
  return (
    <SwitchBlock
      name={name}
      sign={<Eye />}
      paint="snow"
      value={value}
      onChange={setValue}
      {...look}
    />
  );
}

const owls = { name: "Ice Owls", initials: "IO", colour: "#7fd6f7" };
const barn = { name: "Barn Owls", initials: "BO", colour: "#c0342b" };
function Halves({
  message,
  pending,
  third,
}: {
  message?: SwitchMessage;
  pending?: boolean;
  third?: boolean;
}) {
  const [on, setOn] = useState<Record<string, boolean>>({ barn: true });
  return (
    <SwitchHalves
      name="Clips for goalies"
      sign={<Eye />}
      paint="snow"
      halves={[
        { id: "owls", ...owls, pending },
        { id: "barn", pending: false, ...barn },
        ...(third
          ? [
              {
                id: "fog",
                pending: false,
                name: "Fog Hawks",
                initials: "FH",
                colour: "#55bb88",
              },
            ]
          : []),
      ].map(({ id, name, pending, ...team }) => ({
        id,
        name,
        pending,
        sign: <Crest team={{ name, ...team }} size={32} decorative />,
        value: !!on[id],
      }))}
      onChange={(id, value) => setOn({ ...on, [id]: value })}
      message={message}
    />
  );
}

const waits = {
  tone: "waits",
  text: "Turns on when connected",
  action: "Cancel",
  onAction() {},
} as const;
const failed = {
  tone: "failed",
  text: "Couldn’t save.",
  action: "Try again",
  onAction() {},
} as const;

const paints: [string, Paint][] = [
  ["Accent", "accent"],
  ["Snow", "snow"],
  ["Steel", "steel"],
  ["Black", "black"],
  ["Trouble", "trouble"],
  ["Warning", "warning"],
  ["Ice Owls", { team: "#7fd6f7", second: "#12355f" }],
  ["Barn Owls", { team: "#c0342b", second: "#f7e6c4" }],
];

export const states: States = {
  "On, over one that is off": () => (
    <Panel>
      <Sub on />
      <Clips />
    </Panel>
  ),
  Off: () => (
    <Panel>
      <Sub fact="Off until Jan 4" />
      <Clips on />
    </Panel>
  ),
  Waiting: () => (
    <Panel>
      <Sub message={waits} />
      <Clips message={waits} />
    </Panel>
  ),
  "Not saved": () => (
    <Panel>
      <Sub on message={failed} />
      <Clips message={failed} />
    </Panel>
  ),
  "Two teams": () => (
    <Panel>
      <Sub on />
      <Halves />
    </Panel>
  ),
  "Two teams, one not saved": () => (
    <Panel>
      <Halves message={failed} pending />
      <Halves third />
    </Panel>
  ),
  "On its way": () => (
    <Panel>
      <Sub pending />
    </Panel>
  ),
  "With a field": () => {
    const [value, setValue] = useState(true);
    return (
      <Panel>
        <SwitchBlock
          name="Remind who has not answered"
          value={value}
          onChange={setValue}
          note="Goes to the team channel"
        >
          <Field label="Hours before">
            <input inputMode="numeric" defaultValue="24" />
          </Field>
        </SwitchBlock>
        <Clips
          name="Keep my calendar up to date with every change to the schedule"
          blocked="Ask a manager."
        />
      </Panel>
    );
  },
  "Every paint": () => (
    <Panel>
      {paints.map(([name, paint]) => (
        <Clips key={name} name={name} paint={paint} on />
      ))}
      {paints.map(([name, paint]) => (
        <Sub key={name} name={name} paint={paint} on />
      ))}
    </Panel>
  ),
};
