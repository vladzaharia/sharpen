import { type ComponentProps, useEffect } from "react";

export type ShortcutBinding = {
  key: string;
  modifier: "Alt" | "Control" | "Meta" | "Mod";
  shift?: boolean;
};

const names = {
  Alt: "Alt",
  Control: "Ctrl",
  Meta: "Cmd",
  Mod: "Ctrl/Cmd",
};

export function Shortcut({
  binding,
  ...props
}: ComponentProps<"kbd"> & { binding: ShortcutBinding }) {
  return (
    <kbd {...props} className={`ui-shortcut ${props.className ?? ""}`}>
      <kbd>{names[binding.modifier]}</kbd>
      {binding.shift && <kbd>Shift</kbd>}
      <kbd>{binding.key}</kbd>
    </kbd>
  );
}

/** Mod accepts Control or Meta. Keep a visible action with the returned
 * aria-keyshortcuts. Text editing, composition and open layers take priority. */
export function useShortcut(
  { key, modifier, shift = false }: ShortcutBinding,
  onPress: () => void,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled) return;
    function listen(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.shiftKey !== shift ||
        event.key.toLowerCase() !== (key === "Space" ? " " : key.toLowerCase())
      )
        return;
      const allowed =
        modifier === "Mod"
          ? event.ctrlKey || event.metaKey
          : event.getModifierState(modifier);
      if (
        !allowed ||
        Number(event.ctrlKey) + Number(event.metaKey) + Number(event.altKey) !==
          1
      )
        return;
      if (
        event
          .composedPath()
          .some(
            (node) =>
              node instanceof HTMLElement &&
              (node.isContentEditable ||
                node.matches(
                  'input, textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="dialog"]',
                )),
          )
      )
        return;
      event.preventDefault();
      onPress();
    }
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [enabled, key, modifier, onPress, shift]);
  if (!enabled) return;
  return (modifier === "Mod" ? ["Control", "Meta"] : [modifier])
    .map((name) => `${name}+${shift ? "Shift+" : ""}${key}`)
    .join(" ");
}
