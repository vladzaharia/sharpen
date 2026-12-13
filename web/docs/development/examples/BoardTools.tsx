import { Toolbar } from "@sharpen/ui";
import { Bold, Italic, RemoveFormatting, Underline } from "lucide-react";
import { useState } from "react";

export default function BoardTools() {
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [line, setLine] = useState(false);
  const style = {
    fontWeight: bold ? 700 : undefined,
    fontStyle: italic ? "italic" : undefined,
    textDecoration: line ? "underline" : undefined,
  };
  return (
    <div className="stack">
      <Toolbar
        label="Format notice"
        items={[
          {
            id: "b",
            label: "Bold",
            icon: <Bold size={18} />,
            pressed: bold,
            onSelect: () => setBold(!bold),
          },
          {
            id: "i",
            label: "Italic",
            icon: <Italic size={18} />,
            pressed: italic,
            onSelect: () => setItalic(!italic),
          },
          {
            id: "u",
            label: "Underline",
            icon: <Underline size={18} />,
            pressed: line,
            onSelect: () => setLine(!line),
          },
          {
            id: "clear",
            label: "Clear formatting",
            icon: <RemoveFormatting size={18} />,
            disabled: !bold && !italic && !line,
            onSelect: () => {
              setBold(false);
              setItalic(false);
              setLine(false);
            },
          },
        ]}
      />
      <p style={style}>Bring both jerseys.</p>
    </div>
  );
}
