import { Check } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { type ChoiceOption, Fieldset } from "./choices.js";
import {
  checked,
  type FieldProps,
  type Many,
  useCursor,
  useValues,
  Values,
} from "./choose-items.js";
import { Empty } from "./feedback.js";

type Props = FieldProps & {
  items: readonly ChoiceOption[];
  columns?: number;
} & (
    | (Many & { multiple: true })
    | {
        multiple?: false;
        value?: string;
        defaultValue?: string;
        onValueChange?: (key: string) => void;
      }
  );
function one(value?: string) {
  return value === undefined ? undefined : value ? [value] : [];
}

export function GridList(props: Props) {
  const { label, form, items, disabled, error, columns = 3 } = props;
  const field = useRef<HTMLFieldSetElement>(null);
  const list = useRef<HTMLTableElement>(null);
  const [values, change] = useValues(
    field,
    props.multiple
      ? props
      : {
          value: one(props.value),
          defaultValue: one(props.defaultValue),
          onValueChange: (keys) => props.onValueChange?.(keys[0] ?? ""),
        },
  );
  const selected = new Set(values);
  const cursor = useCursor(
    list,
    items,
    items.find((item) => selected.has(item.value) && !item.disabled)?.value,
    disabled,
  );
  const [wide, fitColumns] = useState(1);
  const limit = Number.isSafeInteger(columns) && columns > 0 ? columns : 1;
  const count = Math.max(1, Math.min(limit, wide, items.length));
  const height = Math.ceil(items.length / count);
  const populated = height > 0;
  useLayoutEffect(() => {
    const root = list.current;
    if (!root || !populated) return;
    function measure() {
      if (root)
        fitColumns(
          Math.max(
            1,
            Math.floor(
              root.clientWidth /
                (Number.parseFloat(getComputedStyle(root).fontSize) * 7),
            ),
          ),
        );
    }
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(root);
    return () => observer.disconnect();
  }, [populated]);
  function choose(item?: ChoiceOption) {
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
    else change([item.value]);
  }
  function seek(start: number, step: number, min = 0, max = items.length) {
    for (let i = start; i >= min && i < max; i += step) {
      const item = items[i];
      if (item && !item.disabled) {
        cursor.move(item);
        return;
      }
    }
  }
  return (
    <Fieldset
      label={label}
      form={form}
      ref={field}
      disabled={disabled}
      error={error}
    >
      {height ? (
        <table
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: Arrow keys navigate this layout grid as a single tab stop.
          role="grid"
          aria-label={label}
          aria-multiselectable={props.multiple}
          {...cursor.props}
          ref={list}
          className="ui-grid-list"
          onClick={(event) => {
            if (!(event.target instanceof Element)) return;
            const target = event.target.closest<HTMLElement>("[data-pick]");
            if (!target) return;
            event.currentTarget.focus({ preventScroll: true });
            choose(items[Number(target.dataset.pick)]);
          }}
          onKeyDown={(event) => {
            const active = cursor.active;
            if (
              !active ||
              disabled ||
              event.nativeEvent.isComposing ||
              field.current?.matches(":disabled")
            )
              return;
            const index = items.indexOf(active);
            const start = Math.floor(index / count) * count;
            const end = Math.min(items.length, start + count);
            const all = event.metaKey || event.ctrlKey;
            const rtl =
              getComputedStyle(event.currentTarget).direction === "rtl";
            switch (event.key) {
              case "ArrowUp":
                seek(index - count, -count);
                break;
              case "ArrowDown":
                if (end < items.length)
                  seek(Math.min(items.length - 1, index + count), count);
                break;
              case "ArrowLeft":
              case "ArrowRight": {
                const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
                seek(index + step, step);
                break;
              }
              case "Home":
                seek(all ? 0 : start, 1, 0, all ? items.length : end);
                break;
              case "End":
                seek(all ? items.length - 1 : end - 1, -1, all ? 0 : start);
                break;
              case " ":
              case "Enter":
                if (!event.repeat) choose(active);
                break;
              default:
                if (
                  all &&
                  props.multiple &&
                  event.key.toLocaleLowerCase() === "a"
                ) {
                  const keys = items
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
                } else {
                  cursor.navigate(event);
                  return;
                }
            }
            event.preventDefault();
          }}
        >
          <tbody>
            {Array.from({ length: height }, (_, row) => {
              const start = row * count;
              const cells = items.slice(start, start + count);
              return (
                <tr
                  key={cells[0]?.value}
                  style={{
                    gridTemplateColumns: `repeat(${count},minmax(0,1fr))`,
                  }}
                >
                  {cells.map((item, i) => {
                    const chosen = selected.has(item.value);
                    return (
                      <td
                        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: The ARIA grid owns this selectable cell.
                        role="gridcell"
                        key={item.value}
                        aria-label={item.label}
                        id={cursor.itemId(start + i)}
                        data-pick={start + i}
                        tabIndex={-1}
                        aria-selected={chosen}
                        aria-disabled={disabled || item.disabled}
                        data-current={cursor.active === item || undefined}
                      >
                        <span>{item.content ?? item.label}</span>
                        {chosen && <Check aria-hidden size={16} />}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty>No choices.</Empty>
      )}
      <Values {...props} items={values} />
    </Fieldset>
  );
}
