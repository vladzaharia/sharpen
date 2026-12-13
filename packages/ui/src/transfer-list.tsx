import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./buttons.js";
import { Fieldset } from "./choices.js";
import {
  checked,
  type FieldProps,
  type Many,
  type SelectionOption,
  useValues,
  Values,
} from "./choose-items.js";
import { useFormReset } from "./input-state.js";
import { Listbox } from "./listbox.js";

type Props = FieldProps &
  Many & {
    options: readonly SelectionOption[];
    sourceLabel: string;
    targetLabel: string;
    addLabel?: string;
    removeLabel?: string;
  };

export function TransferList(props: Props) {
  const {
    label,
    error,
    disabled,
    form,
    options,
    sourceLabel,
    targetLabel,
    addLabel = "Add",
    removeLabel = "Remove",
  } = props;
  const field = useRef<HTMLFieldSetElement>(null);
  const source = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const [values, change] = useValues(field, props);
  const [from, setFrom] = useState<string[]>([]);
  const [to, setTo] = useState<string[]>([]);
  const transferred = new Set(values);
  const pending = useRef<{
    add: boolean;
    keys: string[];
    button: HTMLButtonElement;
  } | null>(null);
  useFormReset(field, () => {
    pending.current = null;
    setFrom([]);
    setTo([]);
  });
  useLayoutEffect(() => {
    const task = pending.current;
    if (!task?.keys.every((key) => transferred.has(key) === task.add)) return;
    pending.current = null;
    const doc = task.button.ownerDocument;
    if (doc.activeElement !== task.button && doc.activeElement !== doc.body)
      return;
    const first = task.add ? source.current : target.current;
    const backup = task.add ? target.current : source.current;
    (first?.tabIndex === 0 ? first : backup)?.focus();
  });
  function side(add: boolean) {
    const items = options.filter((item) => transferred.has(item.value) !== add);
    const enabled = new Set(
      items.filter((item) => !item.disabled).map((item) => item.value),
    );
    const keys = (add ? from : to).filter((key) => enabled.has(key));
    const mark = add ? setFrom : setTo;
    return (
      <div className="ui-transfer-side">
        <Listbox
          multiple
          ref={add ? source : target}
          label={add ? sourceLabel : targetLabel}
          options={items}
          disabled={disabled}
          value={keys}
          onValueChange={mark}
          empty="None."
        />
        <Button
          disabled={disabled || !keys.length}
          onClick={(event) => {
            const button = event.currentTarget;
            button.focus({ preventScroll: true });
            pending.current = { add, keys, button };
            mark([]);
            change(checked(values, keys, add));
          }}
        >
          {add ? addLabel : removeLabel}
        </Button>
      </div>
    );
  }
  return (
    <Fieldset
      label={label}
      ref={field}
      error={error}
      disabled={disabled}
      form={form}
    >
      <div className="ui-transfer">
        {side(true)}
        {side(false)}
      </div>
      <span role="status" className="sr-only">
        {targetLabel} · {values.length}
      </span>
      <Values {...props} items={values} />
    </Fieldset>
  );
}
