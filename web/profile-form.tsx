import {
  type ComponentType,
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useId,
} from "react";
import styles from "./profile-form.css?url";
import { Button, Form, Modal, Sheet } from "./ui";

export function ProfileFormStyles() {
  return <link rel="stylesheet" href={styles} precedence="profile-form" />;
}

export type FormLayerProps = {
  title: string;
  onClose: () => void;
  busy?: boolean;
  footer?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
};
/** A place that draws its editors itself, such as a pane beside a list. It closes by its own
 * control, so no Cancel is drawn there. */
export const FormLayer = createContext<
  ComponentType<FormLayerProps> | undefined
>(undefined);

/** One explicit commit for an editor, with Cancel and the field controls in the same layer. */
export function ProfileForm({
  title,
  initialFocus,
  sheet,
  busy,
  disabled,
  onSave,
  onClose,
  children,
}: {
  title: string;
  initialFocus?: RefObject<HTMLElement | null>;
  sheet?: boolean;
  busy: boolean;
  disabled: boolean;
  onSave: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const form = useId();
  const Own = useContext(FormLayer);
  const Layer = Own ?? (sheet ? Sheet : Modal);
  const footer = (
    <>
      {!Own && (
        <Button disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      )}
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
