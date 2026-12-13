import {
  Button,
  ColorPicker,
  ColorSwatch,
  Form,
  formatColor,
  Inline,
  palette,
  parseColor,
} from "@sharpen/ui";
import { useState } from "react";

export default function JerseyColor() {
  const [saved, setSaved] = useState("#123664");
  const [draft, setDraft] = useState(() => parseColor(saved));
  return (
    <Form
      className="stack"
      onReset={() => setDraft(parseColor(saved))}
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(formatColor(draft));
      }}
    >
      <ColorPicker
        label="Jersey fill"
        hideLabel
        name="jersey"
        value={draft}
        onValueChange={setDraft}
      />
      <div className="spread">
        <Inline style={palette(formatColor(draft))}>
          <Button type="submit" variant="primary">
            Apply color
          </Button>
          <Button type="reset">Reset</Button>
        </Inline>
        <output className="actions">
          <ColorSwatch value={saved} label="Saved fill" />
          {saved}
        </output>
      </div>
    </Form>
  );
}
