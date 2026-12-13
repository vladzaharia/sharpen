import { Combobox as Base } from "@base-ui/react/combobox";
import { Check, ChevronDown, X } from "lucide-react";
import { type ComponentProps, useLayoutEffect, useState } from "react";
import { IconButton } from "./buttons.js";
import type { ChoiceOption } from "./choices.js";
import { nameFocusGuards } from "./focus-guards.js";
import { InputGroup } from "./input-fields.js";
import { useChoice, useControlRef } from "./input-state.js";

/** The text filters options. Only an option value (or an explicit clear)
 * belongs to the form. Retain missing saved IDs without displaying them. */
export function Combobox({
  label,
  options,
  hideLabel,
  value,
  defaultValue,
  onValueChange,
  name,
  form,
  required,
  disabled,
  error,
  empty,
  unknown = "Unknown",
  className = "",
  ref,
  ...input
}: {
  label: string;
  options: readonly ChoiceOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  error?: string | null;
  empty?: string;
  unknown?: string;
  hideLabel?: boolean;
} & Pick<
  ComponentProps<"input">,
  | "id"
  | "ref"
  | "className"
  | "aria-describedby"
  | "disabled"
  | "required"
  | "name"
  | "form"
  | "inputMode"
  | "onBlur"
  | "onFocus"
>) {
  const node = useControlRef(ref);
  const [choice, change] = useChoice(
    node,
    { value, defaultValue, onValueChange },
    "",
  );
  const current = choice
    ? (options.find((item) => item.value === choice) ?? {
        value: choice,
        label: unknown,
      })
    : null;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const filtering = query !== "" && query !== current?.label;

  useLayoutEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <Base.Root<ChoiceOption>
      items={options}
      value={current}
      isItemEqualToValue={(a, b) => a.value === b.value}
      onValueChange={(item) => change(item?.value ?? "")}
      open={open && !disabled}
      onOpenChange={setOpen}
      onInputValueChange={setQuery}
      modal={false}
      name={name}
      form={form}
      disabled={disabled}
      openOnInputClick
    >
      <InputGroup
        label={label}
        error={error}
        hideLabel={hideLabel}
        className={`ui-combo ${className}`}
        end={
          current ? (
            <Base.Clear
              render={<IconButton label={`Clear ${label}`} variant="quiet" />}
            >
              <X size={18} aria-hidden />
            </Base.Clear>
          ) : (
            <Base.Trigger
              render={
                <IconButton label={`Show ${label} choices`} variant="quiet" />
              }
            >
              <ChevronDown size={18} aria-hidden />
            </Base.Trigger>
          )
        }
      >
        <Base.Input
          {...input}
          ref={node}
          placeholder={empty}
          required={required}
          aria-required={required}
          pattern={filtering ? "" : undefined}
          data-invalid="Choose an option."
          onKeyDown={(event) => {
            // Enter with no highlighted result must not submit an old choice.
            if (
              open &&
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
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
            className="select-popup ui-combo-popup"
            ref={(popup) =>
              nameFocusGuards(popup, `Return to ${label}`, node.current)
            }
          >
            <Base.Empty className="ui-combo-empty">No matches.</Base.Empty>
            <Base.List aria-label={label}>
              {(option: ChoiceOption) => (
                <Base.Item
                  className="select-item"
                  key={option.value}
                  value={option}
                  aria-label={option.content != null ? option.label : undefined}
                  disabled={option.disabled}
                >
                  <span>{option.content ?? option.label}</span>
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
  );
}
