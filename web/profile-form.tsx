import {
  type ComponentType,
  type ReactNode,
  type RefObject,
  useId,
} from "react";
import styles from "./profile-form.css?url";
import { Button, Form, Modal, Sheet } from "./ui";

export function ProfileFormStyles() {
  return <link rel="stylesheet" href={styles} precedence="profile-form" />;
}

/** What a form stands in, when it is neither a sheet nor a dialog of its own. */
export type FormLayer = ComponentType<{
  title: string;
  onClose: () => void;
  busy: boolean;
  footer: ReactNode;
  children: ReactNode;
}>;

/** One explicit commit for an editor, with Cancel and the field controls in the same layer. */
export function ProfileForm({
  title,
  initialFocus,
  sheet,
  layer,
  busy,
  disabled,
  onSave,
  onClose,
  children,
}: {
  title: string;
  initialFocus?: RefObject<HTMLElement | null>;
  sheet?: boolean;
  layer?: FormLayer;
  busy: boolean;
  disabled: boolean;
  onSave: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const form = useId();
  const Layer = layer ?? (sheet ? Sheet : Modal);
  const footer = (
    <>
      <Button disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button
        variant="primary"
        type="submit"
        form={form}
        disabled={disabled || busy}
      >
        Save
      </Button>
    </>
  );
  return (
    <Layer
      initialFocus={initialFocus}
      title={title}
      onClose={onClose}
      busy={busy}
      footer={footer}
    >
      <Form
        id={form}
        className="profile-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !disabled) onSave();
        }}
      >
        {children}
      </Form>
    </Layer>
  );
}
