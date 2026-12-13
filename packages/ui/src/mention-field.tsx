import { Autocomplete as Base } from "@base-ui/react/autocomplete";
import { type Ref, useLayoutEffect, useRef, useState } from "react";
import {
  type FieldProps,
  matches,
  type SelectionOption,
} from "./choose-items.js";
import { nameFocusGuards } from "./focus-guards.js";
import { Field } from "./forms.js";
import { useChoice, useControlRef, useFormReset } from "./input-state.js";

type Props = FieldProps & {
  id?: string;
  ref?: Ref<HTMLInputElement>;
  value?: string;
  defaultValue?: string;
  onValueChange?: (text: string) => void;
  options: readonly SelectionOption[];
  required?: boolean;
  "aria-describedby"?: string;
};

/** Suggestions replace the handle at the caret, including an unedited suffix.
 * An address or a selected run of text isn't a mention. */
function fragment(text: string, caret: number | null) {
  if (caret === null) return;
  const query = text
    .slice(0, caret)
    .match(/(?:^|[\s([{])@([\p{L}\p{N}_.-]*)$/u)?.[1];
  if (query === undefined) return;
  const start = caret - query.length - 1;
  const suffix = text.slice(caret).match(/^[\p{L}\p{N}_.-]*/u)?.[0] ?? "";
  const end = caret + suffix.replace(/\.+$/u, "").length;
  return { query, start, end };
}

export function MentionField(props: Props) {
  const { label, error, id, form, name, options, required, disabled } = props;
  const node = useControlRef(props.ref);
  const [text, change] = useChoice(node, props, "");
  const [caret, seek] = useState<number | null>(null);
  const [show, setShow] = useState(false);
  const pending = useRef<{ next: string; position: number } | null>(null);
  // setSelectionRange can fire a fresh select event in Firefox. A just
  // committed handle stays closed until the user edits or moves again.
  const [committed, setCommitted] = useState<{
    text: string;
    position: number;
  } | null>(null);
  const part =
    committed?.text === text && committed.position === caret
      ? undefined
      : fragment(text, caret);
  const open = Boolean(show && part && !disabled);
  const results = part
    ? options.filter((item) =>
        matches(
          { ...item, keywords: [item.value, ...(item.keywords ?? [])] },
          part.query,
        ),
      )
    : [];
  function locate(input: HTMLInputElement) {
    const at =
      input.selectionStart === input.selectionEnd ? input.selectionStart : null;
    if (at !== committed?.position) setCommitted(null);
    seek(at);
    setShow(Boolean(fragment(input.value, at)));
  }
  useFormReset(node, () => {
    setCommitted(null);
    seek(null);
    setShow(false);
  });
  useLayoutEffect(() => {
    if (disabled) setShow(false);
    const target = pending.current;
    if (!target || target.next !== text || !node.current) return;
    pending.current = null;
    const doc = node.current.ownerDocument;
    if (doc.activeElement !== doc.body && doc.activeElement !== node.current)
      return;
    node.current.focus();
    node.current.setSelectionRange(target.position, target.position);
  });
  return (
    <Base.Root
      mode="none"
      items={results}
      value={text}
      itemToStringValue={(item) => item.value}
      name={name}
      disabled={disabled}
      required={required}
      form={form}
      autoHighlight="always"
      modal={false}
      open={open}
      onOpenChange={(open) => setShow(open)}
      onValueChange={(value, details) => {
        if (details.reason === "item-press") {
          if (
            !part ||
            !results.some((item) => !item.disabled && item.value === value)
          )
            return;
          const before = text.slice(0, part.start);
          const after = text.slice(part.end);
          const prefix = `${before}@${value}${after ? "" : " "}`;
          const next = prefix + after;
          pending.current = { next, position: prefix.length };
          setCommitted({ text: next, position: prefix.length });
          seek(prefix.length);
          setShow(false);
          change(next);
        } else if (
          details.reason === "input-change" ||
          details.reason === "input-clear"
        ) {
          pending.current = null;
          setCommitted(null);
          change(value);
          if (node.current) locate(node.current);
        }
      }}
    >
      <Field label={label} error={error}>
        <Base.Input
          id={id}
          ref={node}
          aria-describedby={props["aria-describedby"]}
          onSelect={(event) => locate(event.currentTarget)}
          onClick={(event) => {
            setCommitted(null);
            locate(event.currentTarget);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventBaseUIHandler();
              event.preventDefault();
              event.stopPropagation();
              setShow(false);
            } else if (
              event.key === "Enter" &&
              open &&
              !event.nativeEvent.isComposing &&
              !event.currentTarget.hasAttribute("aria-activedescendant")
            ) {
              event.preventBaseUIHandler();
              event.preventDefault();
            }
          }}
        />
      </Field>
      <Base.Portal role="region" aria-label={`${label} mentions`}>
        <Base.Positioner
          className="select-positioner"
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
            <Base.List aria-label={`${label} mentions`}>
              {(item: SelectionOption) => (
                <Base.Item
                  className="select-item"
                  value={item}
                  disabled={item.disabled}
                  key={item.value}
                >
                  <span>
                    {item.content ?? item.label}{" "}
                    <span className="ui-mention-handle">
                      {"@"}
                      {item.value}
                    </span>
                  </span>
                </Base.Item>
              )}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
