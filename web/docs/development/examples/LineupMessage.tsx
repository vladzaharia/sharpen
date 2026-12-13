import {
  type EditorEmoji,
  MarkdownEditor,
  type MarkdownView,
} from "@sharpen/ui";
import { useState } from "react";

const emojis: EditorEmoji[] = [
  { name: "goal", label: "Goal", symbol: "🥅", keywords: ["net"] },
  { name: "goaltender", label: "Goalie", symbol: "🧤", disabled: true },
  { name: "gold", label: "Gold medal", symbol: "🥇" },
  {
    name: "hockey",
    label: "Hockey",
    symbol: "🏒",
    keywords: ["stick", "puck"],
  },
];
const note =
  "# Warmup\n**7 pm** at the west rink :hockey:\n\n- White jerseys\n- Dark socks";

export default function LineupMessage() {
  const [text, setText] = useState(note);
  const [mode, setMode] = useState<MarkdownView>("split");
  return (
    <MarkdownEditor
      label="Team note"
      name="note"
      value={text}
      onValueChange={setText}
      view={mode}
      onViewChange={setMode}
      emojis={emojis}
    />
  );
}
