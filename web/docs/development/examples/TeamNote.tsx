import { Button, ConfirmDialog, Field, Form, Modal, Sheet } from "@sharpen/ui";
import { useState } from "react";

const original = "Bring light and dark jerseys.";

export default function TeamNote() {
  const [note, setNote] = useState(original);
  const [layer, setLayer] = useState<"edit" | "preview" | "reset">();
  const close = () => setLayer(undefined);

  return (
    <div className="stack">
      <p role="status">{note}</p>
      <div className="actions">
        <Button onClick={() => setLayer("edit")}>Edit note</Button>
        <Button onClick={() => setLayer("preview")}>Preview</Button>
        <Button onClick={() => setLayer("reset")}>Reset note</Button>
      </div>
      {layer === "edit" && (
        <Modal title="Edit note" onClose={close}>
          <Form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setNote(String(data.get("note")));
              close();
            }}
          >
            <Field label="Note for the Ice Owls">
              <input name="note" required maxLength={60} defaultValue={note} />
            </Field>
            <Button type="submit" variant="primary">
              Save note
            </Button>
          </Form>
        </Modal>
      )}
      {layer === "preview" && (
        <Sheet title="Ice Owls" onClose={close}>
          <p>{note}</p>
        </Sheet>
      )}
      {layer === "reset" && (
        <ConfirmDialog
          title="Reset note?"
          confirm="Reset"
          tone="danger"
          onClose={close}
          onConfirm={() => {
            setNote(original);
            close();
          }}
        >
          Restore the original note for the Ice Owls.
        </ConfirmDialog>
      )}
    </div>
  );
}
