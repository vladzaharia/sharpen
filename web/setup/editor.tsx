import { useId, useState } from "react";
import { FETCH_SCOPE_NAMES, hourName, WEEKDAY_NAMES } from "../../src/copy";
import { DEFAULT_TIMEZONE, zoneLabel } from "../../src/zones";
import { DiscordSetting, discordValue, ValueRow } from "../settings/controls";
import { type ControlProps, rendererOf } from "../settings/fields";
import { Button, Form, Modal } from "../ui";

export function fieldSummary(props: ControlProps) {
  const { field, draft } = props;
  const value = String(draft ?? "");
  if (field.slot) return discordValue(props);
  if (field.id === "timeZone") return zoneLabel(value || DEFAULT_TIMEZONE);
  if (field.id === "fetchScope")
    return FETCH_SCOPE_NAMES[value as keyof typeof FETCH_SCOPE_NAMES] ?? "None";
  if (!value) return "None";
  if (field.kind === "weekday") return WEEKDAY_NAMES[Number(value)] ?? "None";
  if (field.kind === "choices")
    return (
      props.options
        ?.filter((item) => Array.isArray(draft) && draft.includes(item.value))
        .map((item) => item.label)
        .join(", ") || "None"
    );
  if (field.id === "postHour") return hourName(Number(value));
  if (field.unit) return value + (field.unit === "%" ? "" : " ") + field.unit;
  return value;
}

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
