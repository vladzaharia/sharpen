import {
  Button,
  type Command,
  CommandPalette,
  Shortcut,
  type ShortcutBinding,
  useShortcut,
} from "@sharpen/ui";
import { useState } from "react";

const binding: ShortcutBinding = { modifier: "Mod", key: "K" };

export default function BenchCommands() {
  const [open, show] = useState(false);
  const [period, setPeriod] = useState("Warm-up");
  const shortcut = useShortcut(binding, () => show(true), !open);
  const commands: Command[] = ["First", "Second", "Third", "Overtime"].map(
    (name, index) => ({
      id: name,
      label: name,
      keywords: [String(index + 1), name === "Overtime" ? "OT" : "period"],
      disabled: period === name,
      onSelect: () => setPeriod(name),
    }),
  );
  return (
    <div className="actions">
      <p role="status">{period}</p>
      <Button aria-keyshortcuts={shortcut} onClick={() => show(true)}>
        Change period <Shortcut binding={binding} aria-hidden />
      </Button>
      {open && (
        <CommandPalette
          title="Go to period"
          searchLabel="Find period"
          commands={commands}
          onClose={() => show(false)}
        />
      )}
    </div>
  );
}
