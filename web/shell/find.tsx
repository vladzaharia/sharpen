import { Search, X } from "lucide-react";
import type { KeyboardEventHandler, Ref } from "react";

/** The search of Everything: a field beside the page, and the words at poster size where it has
 * the screen to itself. */
export function Find({
  view,
  calm,
  value,
  list,
  active,
  onChange,
  onKeyDown,
  onClose,
  ref,
}: {
  view: "pane" | "page" | "wide";
  calm: boolean;
  value: string;
  /** The id of the results, while there are any. */
  list?: string;
  /** The id of the answer that Enter opens. */
  active?: string;
  onChange: (value: string) => void;
  onKeyDown: KeyboardEventHandler<HTMLInputElement>;
  onClose: () => void;
  ref: Ref<HTMLInputElement>;
}) {
  return (
    <search
      className="shell-find"
      data-view={view}
      data-calm={calm || undefined}
    >
      <Search className="shell-find__sign" aria-hidden="true" />
      <input
        ref={ref}
        className="shell-find__field"
        type="search"
        role="combobox"
        aria-label="Find anything"
        aria-autocomplete="list"
        aria-expanded={!!list}
        aria-controls={list}
        aria-activedescendant={active}
        aria-keyshortcuts="/ Meta+K Control+K"
        placeholder="Find anything"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {view === "pane" && value && (
        <button
          type="button"
          className="shell-find__clear"
          aria-label="Clear search"
          onClick={() => onChange("")}
        >
          <X aria-hidden="true" />
        </button>
      )}
      {view === "wide" && (
        <button
          type="button"
          className="shell-find__close"
          aria-label="Close search"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      )}
    </search>
  );
}
