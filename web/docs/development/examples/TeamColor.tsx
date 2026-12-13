import { Button, Field, Modal, Options, palette } from "@sharpen/ui";
import { useEffect, useState } from "react";

export default function TeamColor() {
  const [color, setColor] = useState("#123664");
  const [applied, setApplied] = useState("");
  const [preview, setPreview] = useState(false);
  const tokens = palette(color);

  // Portals for sheets, dialogs and lists also inherit the document palette.
  useEffect(() => {
    if (!applied) return;
    const style = document.documentElement.style;
    const restore = Object.entries(palette(applied)).map(([name, value]) => {
      const previous = style.getPropertyValue(name);
      style.setProperty(name, String(value));
      return () => style.setProperty(name, previous);
    });
    return () => {
      for (const reset of restore) reset();
    };
  }, [applied]);

  return (
    <div className="stack" style={tokens}>
      <div className="inline-form">
        <Field label="Accent">
          <Options
            value={color}
            onChange={(event) => setColor(event.target.value)}
            options={[
              { id: "#123664", name: "Harbor" },
              { id: "#ffbc64", name: "Ice Owls" },
              { id: "#c9fa3d", name: "Lime" },
              { id: "#169b88", name: "Teal" },
            ]}
          />
        </Field>
        <Button onClick={() => setPreview(true)}>Preview dialog</Button>
        <Button variant="primary" onClick={() => setApplied(color)}>
          Apply to page
        </Button>
        <Button
          aria-disabled={!applied}
          onClick={applied ? () => setApplied("") : undefined}
        >
          Reset page
        </Button>
      </div>
      {preview && (
        <Modal title="Page accent" onClose={() => setPreview(false)}>
          <Button variant="primary" onClick={() => setPreview(false)}>
            Done
          </Button>
        </Modal>
      )}
      <div className="spread">
        <span>Primary {tokens["--primary"]}</span>
        <span>Ink {tokens["--primary-ink"]}</span>
        <span>Accent {tokens["--accent"]}</span>
        <span>Edge {tokens["--primary-edge"]}</span>
      </div>
    </div>
  );
}
