import { useId, useState } from "react";
import { DiscordSetting, ValueRow } from "../settings/controls";
import {
  type ControlProps,
  fieldSummary,
  rendererOf,
} from "../settings/fields";
import { Button, Form, Modal } from "../ui";

/** Keep each choice staged until Done, then save the page on Continue. */
export function SetupEditor(props: ControlProps) {
  const { label, field, disabled } = props;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(props.draft);
  const id = useId();
  const renderer = rendererOf(field);
  if (!renderer) return null;
  if (field.slot) return <DiscordSetting {...props} />;
  const close = () => setOpen(false);
  return (
    <>
      <ValueRow
        label={label}
        value={fieldSummary(props)}
        disabled={disabled}
        onClick={() => {
          setDraft(props.draft);
          setOpen(true);
        }}
      />
      {open && (
        <Modal
          title={label}
          onClose={close}
          footer={
            <>
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" form={id} type="submit">
                Done
              </Button>
            </>
          }
        >
          <Form
            id={id}
            onSubmit={(event) => {
              event.stopPropagation();
              event.preventDefault();
              props.onChange(draft);
              close();
            }}
          >
            <renderer.Control {...props} draft={draft} onChange={setDraft} />
          </Form>
        </Modal>
      )}
    </>
  );
}
