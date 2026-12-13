import {
  Bold,
  Code,
  Heading,
  Italic,
  List,
  Quote,
  Strikethrough,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Toolbar } from "./action-collections.js";
import { Segmented } from "./choices.js";
import {
  type EditorEmoji,
  EmojiPicker,
  useEmojiChoices,
} from "./editor-emoji.js";
import { TextArea } from "./input-fields.js";
import { Markdown } from "./markdown.js";

export type MarkdownView = "write" | "preview" | "split";
type Edit = { text: string; start: number; end: number };

const tools = [
  ["**", "Bold", Bold],
  ["_", "Italic", Italic],
  ["~~", "Strikethrough", Strikethrough],
  ["`", "Inline code", Code],
  ["# ", "Heading", Heading],
  ["- ", "Bulleted list", List],
  ["> ", "Quote", Quote],
] as const;

function wrap(text: string, start: number, end: number, mark: string): Edit {
  const width = mark.length;
  const phrase = text.slice(start, end);
  if (phrase.includes("\n")) {
    const pieces = phrase.split("\n");
    const remove = pieces.every(
      (piece) =>
        !piece ||
        (piece.length >= 2 * width &&
          piece.startsWith(mark) &&
          piece.endsWith(mark)),
    );
    const styled = pieces
      .map((piece) =>
        !piece ? "" : remove ? piece.slice(width, -width) : mark + piece + mark,
      )
      .join("\n");
    return {
      text: text.slice(0, start) + styled + text.slice(end),
      start,
      end: start + styled.length,
    };
  }
  if (
    phrase.length >= 2 * width &&
    phrase.startsWith(mark) &&
    phrase.endsWith(mark)
  ) {
    return {
      text:
        text.slice(0, start) + phrase.slice(width, -width) + text.slice(end),
      start,
      end: end - 2 * width,
    };
  }
  if (
    start >= width &&
    text.slice(start - width, start) === mark &&
    text.startsWith(mark, end)
  ) {
    return {
      text:
        text.slice(0, start - width) +
        text.slice(start, end) +
        text.slice(end + width),
      start: start - width,
      end: end - width,
    };
  }
  return {
    text:
      text.slice(0, start) +
      mark +
      text.slice(start, end) +
      mark +
      text.slice(end),
    start: start + width,
    end: end + width,
  };
}

// Select whole lines for block styles, except a final unselected line.
function prefix(text: string, start: number, end: number, mark: string): Edit {
  const first = text.slice(0, start).lastIndexOf("\n") + 1;
  const next = text.indexOf(
    "\n",
    end > start && text[end - 1] === "\n" ? end - 1 : end,
  );
  const last = next < 0 ? text.length : next;
  const lines = text.slice(first, last).split("\n");
  const remove = lines.every((line) => line.startsWith(mark));
  const styled = lines
    .map((line) =>
      remove
        ? line.slice(mark.length)
        : mark + line.replace(/^(?:#{1,3}|>|[-*]|\d{1,9}\.) +/, ""),
    )
    .join("\n");
  const out =
    start === end
      ? Math.max(first, start + styled.length - (last - first))
      : first + styled.length;
  return {
    text: text.slice(0, first) + styled + text.slice(last),
    start: start === end ? out : first,
    end: out,
  };
}

// Match a shortcode being typed at a word boundary, never a URL or time.
function shortcode(input: HTMLTextAreaElement) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  if (start !== end) return null;
  const token = /(?:^|[\s(])(:[\w+-]{1,32})$/.exec(
    value.slice(Math.max(0, start - 34), start),
  )?.[1];
  if (!token) return null;
  const suffix = /^[\w+-]*:?/.exec(value.slice(start))?.[0] ?? "";
  return {
    text: value,
    start: start - token.length,
    end: end + suffix.length,
    query: token.slice(1),
  };
}

export function MarkdownEditor({
  label,
  value,
  onValueChange,
  name,
  emojis,
  view,
  defaultView = "write",
  onViewChange,
  rows = 6,
  placeholder,
  disabled,
  error,
}: {
  label: string;
  value: string;
  onValueChange: (text: string) => void;
  name?: string;
  emojis?: readonly EditorEmoji[];
  view?: MarkdownView;
  defaultView?: MarkdownView;
  onViewChange?: (view: MarkdownView) => void;
  rows?: number;
  placeholder?: string;
  disabled?: boolean;
  error?: string | null;
}) {
  const [mode, setMode] = useState(defaultView);
  const current = view ?? mode;
  const writing = current !== "preview";
  const field = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<(Edit & { fromPicker: boolean }) | null>(null);
  const [completion, setCompletion] =
    useState<ReturnType<typeof shortcode>>(null);
  const token =
    writing && !disabled && completion?.text === value ? completion : null;
  function edit(change: Edit, fromPicker = false) {
    if (disabled || !writing || field.current?.matches(":disabled")) return;
    selection.current = { ...change, fromPicker };
    setCompletion(null);
    onValueChange(change.text);
  }
  useLayoutEffect(() => {
    const change = selection.current;
    selection.current = null;
    if (change?.text !== value || !field.current || disabled) return;
    // Popover owns focus return after a pick. Focusing twice here would
    // undo a quick Tab into the next field as the portal unmounts.
    if (change.fromPicker) field.current.scrollIntoView({ block: "nearest" });
    else field.current.focus();
    field.current.setSelectionRange(change.start, change.end);
  });
  function format(mark: string) {
    const input = field.current;
    if (!input) return;
    const style = mark.endsWith(" ") ? prefix : wrap;
    edit(style(input.value, input.selectionStart, input.selectionEnd, mark));
  }
  function insert(emoji: EditorEmoji, range?: Edit) {
    const input = field.current;
    if (!input || emoji.disabled) return;
    const start = range?.start ?? input.selectionStart;
    const end = range?.end ?? input.selectionEnd;
    const code = `:${emoji.name}:`;
    edit(
      {
        text: input.value.slice(0, start) + code + input.value.slice(end),
        start: start + code.length,
        end: start + code.length,
      },
      range === undefined,
    );
  }
  const available = tools.map(([mark, title, Icon]) => ({
    id: title,
    label: title,
    icon: <Icon size={18} />,
    disabled,
    onSelect: () => format(mark),
  }));
  const choices = useEmojiChoices(emojis, token?.query ?? null, (emoji) => {
    if (token) insert(emoji, token);
  });
  return (
    <div className="ui-editor">
      <Segmented
        label={`${label} view`}
        hideLabel
        value={current}
        options={[
          { value: "write", label: "Write" },
          { value: "preview", label: "Preview" },
          { value: "split", label: "Split" },
        ]}
        onValueChange={(next) => {
          if (next !== "write" && next !== "preview" && next !== "split")
            return;
          setCompletion(null);
          if (view === undefined) setMode(next);
          onViewChange?.(next);
        }}
      />
      {writing && (
        <div className="ui-editor-format">
          <Toolbar
            label={`Text styles for ${label}`}
            items={available.slice(0, 4)}
          />
          <div className="ui-editor-block">
            <Toolbar
              label={`Block styles for ${label}`}
              items={available.slice(4)}
            />
            {emojis?.length ? (
              <EmojiPicker
                emojis={emojis}
                disabled={disabled}
                returnFocus={field}
                onSelect={(emoji) => insert(emoji)}
              />
            ) : null}
          </div>
        </div>
      )}
      <div className="ui-editor-panes">
        {writing ? (
          <div>
            <TextArea
              label={label}
              rows={rows}
              placeholder={placeholder}
              name={name}
              error={error}
              value={value}
              ref={field}
              disabled={disabled}
              {...(emojis?.length ? choices.input : {})}
              onChange={(event) => {
                const input = event.currentTarget;
                setCompletion(
                  emojis?.length &&
                    !(event.nativeEvent as InputEvent).isComposing
                    ? shortcode(input)
                    : null,
                );
                onValueChange(input.value);
              }}
              onBlur={() => setCompletion(null)}
              onSelect={(event) => {
                if (token) setCompletion(shortcode(event.currentTarget));
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (
                  (event.ctrlKey || event.metaKey) &&
                  !event.altKey &&
                  !event.shiftKey &&
                  ["b", "i"].includes(event.key.toLowerCase())
                ) {
                  event.preventDefault();
                  if (!event.repeat)
                    format(event.key.toLowerCase() === "b" ? "**" : "_");
                } else if (choices.count && event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setCompletion(null);
                } else choices.keyDown(event);
              }}
            />
            {choices.count > 0 && choices.list}
          </div>
        ) : name ? (
          <input type="hidden" name={name} value={value} disabled={disabled} />
        ) : null}
        {current !== "write" && (
          <Markdown label={`${label} preview`} emojis={emojis}>
            {value}
          </Markdown>
        )}
      </div>
      {!writing && error && <p className="field-error">{error}</p>}
    </div>
  );
}
