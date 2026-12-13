import { Combobox as Base } from "@base-ui/react/combobox";
import { Check, ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "./buttons.js";
import {
  matches,
  type SelectionOption,
  useValues,
  Values,
} from "./choose-items.js";
import { nameFocusGuards } from "./focus-guards.js";
import { InputGroup } from "./input-fields.js";
import { useControlRef, useFormReset } from "./input-state.js";
import { delimiters, focusLast, Pills, type TokenProps } from "./tag-field.js";

type Props = TokenProps & {
  options: readonly SelectionOption[];
  unknown?: string;
};

/** Names are for filtering. A saved choice can remain selected even when
 * its option has disappeared, without displaying a stored identifier. */
export function MultiSelect(props: Props) {
  const {
    id,
    form,
    label,
    options,
    error,
    required,
    disabled,
    unknown = "Unknown",
  } = props;
  const node = useControlRef(props.ref);
  const list = useRef<HTMLUListElement>(null);
  const [values, change] = useValues(node, props);
  const [query, search] = useState("");
  const [open, setOpen] = useState(false);
  const selected = values.map(
    (value) =>
      options.find((item) => item.value === value) ?? {
        label: unknown,
        value,
        disabled: true,
      },
  );
  function close() {
    setOpen(false);
    search("");
  }
  useFormReset(node, close);
  useLayoutEffect(() => {
    if (disabled) {
      setOpen(false);
      search("");
    }
  }, [disabled]);
  return (
    <div className="ui-token-field">
      <Base.Root<SelectionOption, true>
        multiple
        items={options}
        value={selected}
        filter={matches}
        isItemEqualToValue={(a, b) => a.value === b.value}
        onValueChange={(next) => {
          const keys = new Set(
            next.filter((item) => !item.disabled).map((item) => item.value),
          );
          const kept = selected
            .filter((item) => item.disabled || keys.has(item.value))
            .map((item) => item.value);
          const added = next
            .filter((item) => !item.disabled && !values.includes(item.value))
            .map((item) => item.value);
          change([...kept, ...added]);
          search("");
        }}
        open={open && !disabled}
        onOpenChange={(active) => (active ? setOpen(true) : close())}
        disabled={disabled}
        modal={false}
        form={form}
        autoHighlight
        // Filtering can move the list out from beneath a stationary pointer.
        // A hover change must not clear the current keyboard choice.
        highlightItemOnHover={false}
        openOnInputClick
        inputValue={query}
        onInputValueChange={search}
      >
        <InputGroup
          label={label}
          error={error}
          className="ui-combo"
          end={
            <Base.Trigger
              render={
                <IconButton label={`Show ${label} choices`} variant="quiet" />
              }
            >
              <ChevronDown size={18} aria-hidden />
            </Base.Trigger>
          }
        >
          <Base.Input
            id={id}
            ref={node}
            aria-describedby={props["aria-describedby"]}
            required={required && !values.length}
            aria-required={required}
            pattern={query ? "" : undefined}
            data-invalid="Choose an option or clear the search."
            onPaste={(event) => {
              // A batch is atomic. Ambiguous, unknown or locked labels leave
              // the paste in the search input for review.
              if (query) return;
              const text = event.clipboardData.getData("text/plain");
              if (!delimiters.test(text)) return;
              const keys = new Set(values);
              for (const part of text.split(delimiters)) {
                const token = part.trim().toLocaleLowerCase();
                if (!token) continue;
                const found = options.filter(
                  (item) => item.label.toLocaleLowerCase() === token,
                );
                const [item] = found;
                if (!item || item.disabled || found.length !== 1) return;
                keys.add(item.value);
              }
              event.preventDefault();
              if (keys.size !== values.length) change([...keys]);
              close();
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (!query && event.key === "Backspace") {
                event.preventDefault();
                event.preventBaseUIHandler();
                if (!event.repeat && focusLast(list.current)) close();
              }
              if (
                open &&
                event.key === "Enter" &&
                !event.currentTarget.hasAttribute("aria-activedescendant")
              ) {
                event.preventDefault();
                event.preventBaseUIHandler();
              }
            }}
          />
        </InputGroup>
        <Base.Portal role="region" aria-label={`${label} choices`}>
          <Base.Positioner
            className="select-positioner"
            anchor={() => node.current?.parentElement ?? null}
            align="start"
            sideOffset={4}
          >
            <Base.Popup
              className="select-popup ui-combo-popup ui-multi-popup"
              ref={(popup) =>
                nameFocusGuards(popup, `Return to ${label}`, node.current)
              }
            >
              <Base.Empty className="ui-combo-empty">No matches.</Base.Empty>
              <Base.List aria-label={label}>
                {(item: SelectionOption) => (
                  <Base.Item
                    className="select-item"
                    key={item.value}
                    value={item}
                    disabled={item.disabled}
                    aria-label={item.content != null ? item.label : undefined}
                  >
                    <span>{item.content ?? item.label}</span>
                    <Base.ItemIndicator>
                      <Check aria-hidden size={16} />
                    </Base.ItemIndicator>
                  </Base.Item>
                )}
              </Base.List>
            </Base.Popup>
          </Base.Positioner>
        </Base.Portal>
      </Base.Root>
      <Pills
        list={list}
        node={node}
        items={selected}
        label={label}
        disabled={disabled}
        remove={(key) => change(values.filter((value) => value !== key))}
      />
      <Values {...props} items={values} />
    </div>
  );
}
