import {
  type EditorEmoji,
  EmojiPicker,
  Inline,
  Markdown,
  ReactionButton,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const emojis: EditorEmoji[] = [
  { name: "goal", label: "Goal", symbol: "🥅" },
  { name: "hockey", label: "Hockey", symbol: "🏒" },
  { name: "glove", label: "Save", symbol: "🧤", disabled: true },
];

export default function BenchReaction() {
  const [mine, setMine] = useState("hockey");
  return (
    <Stack>
      <Markdown emojis={emojis}>
        {"**Mika** tied it in the last minute :goal:"}
      </Markdown>
      <Inline>
        {emojis.map((emoji) => (
          <ReactionButton
            key={emoji.name}
            emoji={emoji}
            pressed={mine === emoji.name}
            count={
              (emoji.name === "goal" ? 4 : 1) + Number(mine === emoji.name)
            }
            onPressedChange={(pressed) => setMine(pressed ? emoji.name : "")}
          />
        ))}
        <EmojiPicker
          label="Choose reaction"
          emojis={emojis}
          onSelect={(emoji) => setMine(emoji.name)}
        />
      </Inline>
    </Stack>
  );
}
