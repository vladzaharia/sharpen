import { Smile } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { matches } from "./choose-items.js";
import { InFlight } from "./feedback.js";
import { SearchField } from "./input-fields.js";
import { Popover } from "./popups.js";

export type EditorEmoji = {
  name: string;
  label: string;
  symbol: string;
  keywords?: readonly string[];
  disabled?: boolean;
};

export function emojiIndex(emojis: readonly EditorEmoji[] = []) {
  const index = new Map<string, EditorEmoji>();
  for (const item of emojis) {
    if (/^[\w+-]{1,32}$/.test(item.name) && !index.has(item.name))
      index.set(item.name, item);
  }
  return index;
}

// Search and in-place completion share the same cursor. Leave native editing
// keys (including Shift+arrows, Home and End) in the text field.
export function useEmojiChoices(
  emojis: readonly EditorEmoji[] | undefined,
  query: string | null,
  choose: (item: EditorEmoji) => void,
) {
  const id = useId();
  const results = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ query: string; name: string }>();
  const rows =
    query === null
      ? []
      : [...emojiIndex(emojis).values()].filter((item) =>
          matches(
            {
              value: item.name,
              label: item.label,
              keywords: [item.name, ...(item.keywords ?? [])],
            },
            query,
          ),
        );
  const enabled = rows.filter((item) => !item.disabled);
  const active =
    enabled.find(
      (item) => cursor?.query === query && cursor?.name === item.name,
    ) ?? enabled[0];
  const optionId = (item: EditorEmoji) => `${id}-${item.name}`;
  const activeId = active && optionId(active);
  useLayoutEffect(() => {
    const list = results.current;
    const row = activeId && list?.ownerDocument.getElementById(activeId);
    if (!row || !list) return;
    const first = list.getBoundingClientRect().top;
    const bounds = row.getBoundingClientRect();
    if (bounds.top < first) list.scrollTop += bounds.top - first;
    else if (bounds.bottom > first + list.clientHeight)
      list.scrollTop += bounds.bottom - first - list.clientHeight;
  });
  function keyDown(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    if (
      query === null ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return;
    if (event.key === "Enter") {
      if (!active) return;
      event.preventDefault();
      if (!event.repeat) choose(active);
    } else if (
      active &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      event.preventDefault();
      const next =
        enabled[
          (enabled.indexOf(active) +
            (event.key === "ArrowUp" ? -1 : 1) +
            enabled.length) %
            enabled.length
        ];
      if (next) setCursor({ name: next.name, query });
    }
  }
  return {
    count: rows.length,
    keyDown,
    input: {
      "aria-controls": rows.length ? id : undefined,
      "aria-autocomplete": "list" as const,
      "aria-activedescendant": activeId,
    },
    list: rows.length ? (
      <div className="ui-editor-choices">
        <div role="listbox" aria-label="Emoji matches" ref={results} id={id}>
          {rows.map((item) => (
            <div
              key={item.name}
              className="ui-emoji-result"
              role="presentation"
            >
              <span className="ui-editor-symbol" aria-hidden>
                {item.symbol}
              </span>
              <button
                id={optionId(item)}
                type="button"
                role="option"
                aria-selected={item === active}
                disabled={item.disabled}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(item)}
              >
                {item.label}
              </button>
            </div>
          ))}
        </div>
      </div>
    ) : (
      <p role="status">No matches.</p>
    ),
  };
}

export function EmojiPicker({
  label = "Insert emoji",
  emojis,
  onSelect,
  disabled,
  returnFocus,
}: {
  label?: string;
  emojis: readonly EditorEmoji[];
  onSelect: (emoji: EditorEmoji) => void;
  disabled?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(false);
  const choices = useEmojiChoices(
    emojis,
    open && !disabled ? query : null,
    (item) => {
      if (disabled || item.disabled) return;
      setSelected(true);
      onSelect(item);
      setOpen(false);
    },
  );
  return (
    <Popover
      label={label}
      trigger={
        <Button
          className="ui-emoji-trigger"
          disabled={disabled}
          aria-label={label}
          title={label}
        >
          <Smile aria-hidden size={18} />
          <span>{label}</span>
        </Button>
      }
      className="ui-editor-picker"
      align="start"
      initialFocus={search}
      finalFocus={selected ? returnFocus : undefined}
      open={open && !disabled}
      onOpenChange={(next) => {
        if (next) {
          setSelected(false);
          setQuery("");
        }
        setOpen(next);
      }}
    >
      <SearchField
        {...choices.input}
        ref={search}
        label="Find emoji"
        hideLabel
        placeholder="Find emoji"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          choices.keyDown(event);
          if (event.key === "Enter" && !event.nativeEvent.isComposing)
            event.preventDefault();
        }}
      />
      {choices.list}
    </Popover>
  );
}

export function ReactionButton({
  emoji,
  count,
  pressed,
  onPressedChange,
  pending,
  disabled,
}: {
  emoji: EditorEmoji;
  count: number;
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  pending?: boolean;
  disabled?: boolean;
}) {
  const total = useId();
  return (
    <span className="ui-reaction">
      <span aria-hidden>{emoji.symbol}</span>
      <Button
        aria-label={emoji.label}
        aria-pressed={pressed}
        aria-describedby={total}
        disabled={disabled || emoji.disabled}
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        onClick={() => {
          if (!pending) onPressedChange(!pressed);
        }}
      >
        {emoji.label}{" "}
        <span id={total}>{pending ? <InFlight>{null}</InFlight> : count}</span>
      </Button>
    </span>
  );
}
