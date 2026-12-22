import {
  Button,
  ConfirmDialog,
  clearToasts,
  Field,
  Form,
  Modal,
  Sheet,
  toast,
} from "@sharpen/ui";
import { useEffect, useId, useState } from "react";

const original = "Bring light and dark jerseys.";

export default function TeamNote() {
  const form = useId();
  const [note, setNote] = useState(original);
  const [layer, setLayer] = useState<"edit" | "preview" | "reset">();
  const close = () => setLayer(undefined);
  useEffect(() => () => clearToasts("note"), []);

  return (
    <div className="stack">
      <p role="status">{note}</p>
      <div className="actions">
        <Button onClick={() => setLayer("edit")}>Edit note</Button>
        <Button onClick={() => setLayer("preview")}>Preview</Button>
        <Button onClick={() => setLayer("reset")}>Reset note</Button>
      </div>
      {layer === "edit" && (
        <Modal
          title="Edit note"
          onClose={close}
          footer={
            <Button type="submit" form={form} variant="primary">
              Save note
            </Button>
          }
        >
          <Form
            id={form}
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
          </Form>
        </Modal>
      )}
      {layer === "preview" && (
        <Sheet title="Ice Owls" paint="snow" fact="Tonight" onClose={close}>
          <p>{note}</p>
        </Sheet>
      )}
      {layer === "reset" && (
        <ConfirmDialog
          title="Reset note?"
          confirm="Reset"
          cancel="Keep note"
          tone="danger"
          onClose={close}
          onConfirm={() => {
            setNote(original);
            close();
            toast("Note reset", "success", {
              scope: "note",
              undo: () => setNote(note),
            });
          }}
        >
          Restore the original note for the Ice Owls.
        </ConfirmDialog>
      )}
    </div>
  );
}
