import { Autocomplete } from "@base-ui/react/autocomplete";
import { X } from "lucide-react";
import { IconButton } from "./buttons.js";
import { Modal } from "./layers.js";

export type Command = {
  id: string;
  label: string;
  keywords?: readonly string[];
  disabled?: boolean;
  onSelect: () => void;
};

/** Mount only while open. The search field keeps focus as the active option
 * moves. Base UI shares selection between Enter and pointer activation. */
export function CommandPalette({
  title,
  commands,
  onClose,
  searchLabel = "Search actions",
  empty = "No matching actions.",
}: {
  title: string;
  commands: readonly Command[];
  onClose: () => void;
  searchLabel?: string;
  empty?: string;
}) {
  return (
    <Modal className="ui-command-palette" title={title} onClose={onClose}>
      <Autocomplete.Root
        inline
        open
        items={commands}
        itemToStringValue={(command) => command.label}
        autoHighlight="always"
        keepHighlight
        filter={(item, search) => {
          const text = [item.label, ...(item.keywords ?? [])]
            .join(" ")
            .toLocaleLowerCase();
          return search
            .toLocaleLowerCase()
            .split(/\s+/)
            .every((word) => text.includes(word));
        }}
      >
        <div className="ui-command-search">
          <Autocomplete.Input
            aria-label={searchLabel}
            placeholder={searchLabel}
          />
          <Autocomplete.Clear
            render={
              <IconButton label="Clear search" variant="quiet">
                <X size={18} aria-hidden />
              </IconButton>
            }
          />
        </div>
        <Autocomplete.Empty className="ui-command-empty">
          {empty}
        </Autocomplete.Empty>
        <Autocomplete.List aria-label={title} className="ui-commands">
          {(command: Command) => (
            <Autocomplete.Item
              key={command.id}
              value={command}
              disabled={command.disabled}
              className="ui-command"
              onClick={() => {
                onClose();
                command.onSelect();
              }}
            >
              {command.label}
            </Autocomplete.Item>
          )}
        </Autocomplete.List>
      </Autocomplete.Root>
    </Modal>
  );
}
