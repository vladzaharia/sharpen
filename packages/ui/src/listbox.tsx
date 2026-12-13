import { Check } from "lucide-react";
import { type Ref, useImperativeHandle, useRef } from "react";
import { Fieldset } from "./choices.js";
import {
  checked,
  type FieldProps,
  type Many,
  type SelectionOption,
  useCursor,
  useValues,
  Values,
} from "./choose-items.js";

type Single = {
  multiple?: false;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
};
type Props = FieldProps & {
  options: readonly SelectionOption[];
  empty?: string;
  ref?: Ref<HTMLDivElement>;
} & (Single | (Many & { multiple: true }));

function single(value?: string) {
  return value === undefined ? undefined : value === "" ? [] : [value];
}

/** Groups hold peers together for arrow navigation and reading. */
export function Listbox(props: Props) {
  const {
    options,
    label,
    error,
    disabled,
    form,
    empty = "No choices.",
  } = props;
  const field = useRef<HTMLFieldSetElement>(null);
  const node = useRef<HTMLDivElement>(null);
  // A transfer can remove the entire list and later restore it. Refresh the
  // public ref on either transition, before the parent moves focus.
  useImperativeHandle(props.ref, () => node.current as HTMLDivElement);
  const [values, change] = useValues(
    field,
    props.multiple
      ? props
      : {
          value: single(props.value),
          defaultValue: single(props.defaultValue),
          onValueChange: (next) => props.onValueChange?.(next[0] ?? ""),
        },
  );
  const selected = new Set(values);
  const groups = new Map<string, SelectionOption[]>();
  for (const item of options) {
    const group = item.group ?? "";
    const list = groups.get(group) ?? [];
    list.push(item);
    groups.set(group, list);
  }
  const rows = Array.from(groups.values()).flat();
  const cursor = useCursor(
    node,
    rows,
    rows.find((row) => selected.has(row.value) && !row.disabled)?.value,
    disabled,
  );
  function choose(item?: SelectionOption) {
    if (
      !item ||
      item.disabled ||
      disabled ||
      field.current?.matches(":disabled")
    )
      return;
    cursor.move(item);
    if (props.multiple)
      change(checked(values, [item.value], !selected.has(item.value)));
    else if (!selected.has(item.value)) change([item.value]);
  }
  function row(item: SelectionOption, index: number) {
    const picked = selected.has(item.value);
    return (
      <div
        key={item.value}
        role="option"
        tabIndex={-1}
        id={cursor.itemId(index)}
        aria-label={item.content != null ? item.label : undefined}
        aria-disabled={disabled || item.disabled}
        aria-selected={picked}
        data-active={cursor.active === item || undefined}
        data-index={index}
      >
        <div className="ui-choice-row">
          <span>{item.content ?? item.label}</span>
          {picked && <Check aria-hidden size={17} />}
        </div>
      </div>
    );
  }
  let index = 0;
  return (
    <Fieldset
      label={label}
      disabled={disabled}
      form={form}
      ref={field}
      error={error}
    >
      {rows.length ? (
        <div
          {...cursor.props}
          role="listbox"
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-multiselectable={props.multiple}
          className="ui-choice-list"
          onKeyDown={(event) => {
            if (
              disabled ||
              field.current?.matches(":disabled") ||
              event.nativeEvent.isComposing
            )
              return;
            if (
              props.multiple &&
              (event.metaKey || event.ctrlKey) &&
              event.key.toLowerCase() === "a"
            ) {
              event.preventDefault();
              const keys = rows
                .filter((item) => !item.disabled)
                .map((item) => item.value);
              if (!event.repeat)
                change(
                  checked(
                    values,
                    keys,
                    !keys.every((key) => selected.has(key)),
                  ),
                );
            } else if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              if (!event.repeat) choose(cursor.active);
            } else cursor.navigate(event);
          }}
          onClick={(event) => {
            const hit =
              event.target instanceof Element
                ? event.target.closest<HTMLElement>("[data-index]")
                : null;
            const item = hit && rows[Number(hit.dataset.index)];
            if (
              !item ||
              disabled ||
              item.disabled ||
              field.current?.matches(":disabled")
            )
              return;
            event.currentTarget.focus({ preventScroll: true });
            choose(item);
          }}
        >
          {Array.from(groups, ([group, items]) => {
            const start = index;
            index += items.length;
            const children = items.map((item, i) => row(item, start + i));
            return group ? (
              <fieldset aria-label={group} key={group}>
                <div className="ui-choice-heading" aria-hidden>
                  {group}
                </div>
                {children}
              </fieldset>
            ) : (
              children
            );
          })}
        </div>
      ) : (
        <p role="status" className="ui-choice-empty">
          {empty}
        </p>
      )}
      <Values {...props} items={values} />
    </Fieldset>
  );
}
