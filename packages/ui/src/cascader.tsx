import { useRef } from "react";
import { Fieldset } from "./choices.js";
import {
  type BranchOption,
  type FieldProps,
  type Many,
  Values,
} from "./choose-items.js";
import { Field } from "./forms.js";
import { useChoice } from "./input-state.js";

type Props = FieldProps &
  Many & {
    options: readonly BranchOption[];
    levels: readonly string[];
    required?: boolean;
  };

/** Each change replaces the remaining path. Only a full path is submitted. */
export function Cascader(props: Props) {
  const { label, levels, options, form, disabled, required, error } = props;
  const field = useRef<HTMLFieldSetElement>(null);
  const [path, change] = useChoice<readonly string[]>(
    field,
    {
      value: props.value,
      defaultValue: props.defaultValue,
      onValueChange: (next) => props.onValueChange?.([...next]),
    },
    [],
  );
  const steps = [];
  let items: readonly BranchOption[] | undefined = options;
  let complete = false;
  for (let depth = 0; items?.length; depth++) {
    const level = levels[depth] ?? `Level ${depth + 1}`;
    const selected: BranchOption | undefined = items.find(
      (item) => item.value === path[depth] && !item.disabled,
    );
    steps.push(
      <Field key={depth + 1} label={level}>
        <select
          value={selected?.value ?? ""}
          form={form}
          disabled={disabled}
          required={required || depth > 0}
          onChange={(event) => {
            const choice = event.currentTarget.value;
            const prefix = path.slice(0, depth);
            change(choice ? [...prefix, choice] : prefix);
          }}
        >
          <option value="">Choose…</option>
          {items.map((item) => (
            <option
              key={item.value}
              value={item.value}
              disabled={item.disabled}
            >
              {item.label}
            </option>
          ))}
        </select>
      </Field>,
    );
    complete = Boolean(selected && !selected.children?.length);
    items = selected?.children;
  }
  return (
    <Fieldset
      ref={field}
      label={label}
      disabled={disabled}
      form={form}
      error={error}
    >
      {steps.length ? (
        <div className="ui-cascade">{steps}</div>
      ) : (
        <p role="status" className="ui-choice-empty">
          No choices.
        </p>
      )}
      <Values {...props} items={complete ? path.slice(0, steps.length) : []} />
    </Fieldset>
  );
}
