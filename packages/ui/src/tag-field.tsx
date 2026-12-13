import { LockKeyhole, Plus } from "lucide-react";
import { type Ref, type RefObject, useRef, useState } from "react";
import { IconButton } from "./buttons.js";
import {
  type FieldProps,
  type Many,
  type SelectionOption,
  useValues,
  Values,
} from "./choose-items.js";
import { InputGroup } from "./input-fields.js";
import { useControlRef, useFormReset } from "./input-state.js";
import { Tag, TagGroup } from "./tags.js";

export type TokenProps = FieldProps &
  Many & {
    id?: string;
    ref?: Ref<HTMLInputElement>;
    required?: boolean;
    "aria-describedby"?: string;
  };

export function Pills({
  node,
  list,
  items,
  label,
  disabled,
  remove,
}: {
  node: RefObject<HTMLInputElement | null>;
  list: RefObject<HTMLUListElement | null>;
  items: readonly SelectionOption[];
  label: string;
  disabled?: boolean;
  remove: (value: string) => void;
}) {
  return (
    <TagGroup
      className="ui-choice-tags"
      aria-live="polite"
      aria-relevant="additions removals"
      label={`Selected ${label}`}
      fallbackFocus={node}
      ref={list}
    >
      {items.map((item) =>
        item.disabled ? (
          <Tag key={item.value}>
            <LockKeyhole aria-hidden size={14} />
            {item.label}
            <span className="sr-only"> (locked)</span>
          </Tag>
        ) : (
          <Tag
            key={item.value}
            disabled={disabled}
            removeLabel={`Remove ${item.label}`}
            onRemove={() => remove(item.value)}
          >
            {item.label}
          </Tag>
        ),
      )}
    </TagGroup>
  );
}

/** First Backspace moves focus. A second key press explicitly removes. */
export function focusLast(list: HTMLUListElement | null) {
  const buttons = list?.querySelectorAll<HTMLButtonElement>("button:enabled");
  if (!buttons?.length) return false;
  buttons.item(buttons.length - 1).focus();
  return true;
}

type Props = TokenProps & {
  locked?: readonly string[];
  addLabel?: string;
};
export const delimiters = /[,;\n\r\t]+/;

export function TagField(props: Props) {
  const {
    id,
    label,
    error,
    form,
    disabled,
    required,
    locked = [],
    addLabel = "Add tag",
  } = props;
  const node = useControlRef(props.ref);
  const list = useRef<HTMLUListElement>(null);
  const [values, change] = useValues(node, props);
  const [draft, setDraft] = useState("");
  useFormReset(node, () => setDraft(""));
  function commit(text: string) {
    const seen = new Set(
      values.map((value) => value.trim().toLocaleLowerCase()),
    );
    const next = [...values];
    for (const part of text.split(delimiters)) {
      const tag = part.trim();
      const key = tag.toLocaleLowerCase();
      if (tag && !seen.has(key)) {
        next.push(tag);
        seen.add(key);
      }
    }
    setDraft("");
    node.current?.focus();
    if (next.length !== values.length) change(next);
  }
  return (
    <div className="ui-token-field">
      <InputGroup
        label={label}
        error={error}
        className="ui-combo"
        end={
          <IconButton
            variant="quiet"
            label={addLabel}
            disabled={disabled || !draft.trim()}
            onClick={() => commit(draft)}
          >
            <Plus aria-hidden size={18} />
          </IconButton>
        }
      >
        <input
          id={id}
          form={form}
          aria-describedby={props["aria-describedby"]}
          ref={node}
          value={draft}
          disabled={disabled}
          autoComplete="off"
          required={required && !values.length}
          pattern={draft ? "" : undefined}
          data-invalid="Add or clear the tag."
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.defaultPrevented) return;
            if (
              !draft &&
              event.key === "Backspace" &&
              !event.repeat &&
              focusLast(list.current)
            )
              event.preventDefault();
            else if (
              (draft && event.key === "Enter") ||
              event.key === "," ||
              event.key === ";"
            ) {
              event.preventDefault();
              commit(draft);
            }
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            if (!delimiters.test(text)) return;
            event.preventDefault();
            const input = event.currentTarget;
            commit(
              draft.slice(0, input.selectionStart ?? draft.length) +
                text +
                draft.slice(input.selectionEnd ?? draft.length),
            );
          }}
        />
      </InputGroup>
      <Pills
        list={list}
        node={node}
        label={label}
        disabled={disabled}
        items={values.map((value) => ({
          value,
          label: value,
          disabled: locked.includes(value),
        }))}
        remove={(key) => change(values.filter((value) => value !== key))}
      />
      <Values {...props} items={values} />
    </div>
  );
}
