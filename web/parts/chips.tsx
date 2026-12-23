import { Shield } from "lucide-react";
import { useState } from "react";
import { Chips, Toggle } from "../../packages/ui/src";
import type { States } from "./main";
import { OnPaints } from "./shared/paints";

const kinds = [
  { value: "games", label: "Games" },
  { value: "practices", label: "Practices" },
  { value: "ice", label: "Open ice" },
  { value: "goalie", label: "Goalie spots", sign: <Shield aria-hidden /> },
] as const;
type Kind = (typeof kinds)[number]["value"];

function Any({ blocked }: { blocked?: string }) {
  const [value, setValue] = useState<Kind[]>(["games", "practices"]);
  return (
    <Chips
      label="Show"
      options={kinds}
      value={value}
      onChange={setValue}
      blocked={blocked}
    />
  );
}
export const states: States = {
  "Any number": () => <Any />,
  "One at most": () => {
    const [value, setValue] = useState<Kind[]>(["ice"]);
    return (
      <Chips
        single
        label="Only"
        options={kinds}
        value={value}
        onChange={setValue}
      />
    );
  },
  "An empty value": () => {
    const [value, setValue] = useState([""]);
    return (
      <Chips
        single
        label="Muscle"
        options={[
          { value: "", label: "Any" },
          { value: "legs", label: "Legs" },
        ]}
        value={value}
        onChange={setValue}
      />
    );
  },
  Blocked: () => <Any blocked="Filters need a signal" />,
  "One by itself": () => <Toggle defaultPressed>Basics</Toggle>,
  "Long label": () => (
    <Chips
      label="Teams"
      options={[
        {
          value: "a",
          label:
            "Northshore Thunderbirds Women’s Development Squad, Tuesday group",
        },
      ]}
      value={[]}
      onChange={() => {}}
    />
  ),
  "On every paint": () => (
    <OnPaints>
      <Any />
    </OnPaints>
  ),
};
