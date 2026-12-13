import type { Example } from "../catalog";

export const examples = [
  {
    id: "sub-offers",
    title: "Sub offers",
    file: "SubOffer.tsx",
    usage:
      "Install lucide-react as a direct dependency for the reset icon. Choose a reply, then confirm it, fill the spot or simulate an error. Reset offer cancels the pending reply.",
    api: {
      Button:
        'Accepts native button props. The defaults are type="button" and variant="secondary". Other variants are primary, quiet, danger and ink. When a type="button" action disables itself, set aria-disabled="true" and omit onClick to keep focus.',
      IconButton: "Add a label to Button props and mark the icon decorative.",
      InFlight:
        "Pass the pending action as children. Keep its controls in place.",
      Failure:
        "Pass an Error as error. Supply a retry callback or a custom action that replaces Retry.",
      Notice:
        "Pass the message as children. The optional tone accepts any Tone (neutral, success, warning or error). Errors interrupt as alerts.",
    },
    types: {
      Tone: "Use neutral, success, warning or error. Reserve success for completed work.",
    },
  },
  {
    id: "forms",
    title: "Forms",
    file: "RosterEntry.tsx",
    usage:
      "Submit an empty number to focus the first invalid field. Use arrow keys and Enter to choose a position. Escape returns to the trigger.",
    api: {
      Form: "Native form props. Checks constraints before calling onSubmit.",
      Field:
        "Pass label and one child that accepts id, aria-invalid and aria-describedby. Field keeps the child’s ID and descriptions, and connects a suffix or error.",
      TextField:
        "Use label and native input props, including name, ref, inputMode, value or defaultValue. Set type for text, email, password, URL, phone or local date and time. Add error for a rejected edit.",
      Options:
        "Pass native select props and options with id and name. Set empty to label a blank choice.",
      SelectField:
        "Pass label, options, value and onValueChange. Each SelectOption takes value, label and optional content. Optional props include name, required, disabled, empty, hideLabel, renderValue and className.",
      toast:
        "toast(title, tone?, scope?). Use success, neutral or error and keep the same scope for retries.",
      clearToasts:
        "clearToasts(scope?) clears one operation or all notifications when omitted.",
    },
    types: {
      SelectOption: "Supply value and label. Add content for a richer choice.",
    },
  },
  {
    id: "module-access",
    title: "Module access",
    file: "ModuleAccess.tsx",
    usage:
      "Confirm a change, then complete it or simulate a failure. Keep the saved state on screen until the change succeeds.",
    api: {
      Switch:
        "Pass a stable label (text or an element), checked or defaultChecked and onCheckedChange. Use pending while saving to retain focus and block repeat changes. Native checkbox props include disabled, name, ref and onChange.",
    },
  },
  {
    id: "game-posts",
    title: "Game posts",
    file: "GamePosts.tsx",
    usage:
      "Type to filter, then use the arrow keys and Enter. Escape cancels a search. Pick #news to try a rejected save without losing the role.",
    api: {
      Combobox:
        "Pass label and options. Use value or defaultValue and onValueChange for one option ID. Clearing sends an empty string. Set empty for the placeholder, unknown for a missing choice and error for a failed save. Supports name, form, ref, disabled and required.",
    },
    types: {
      ChoiceOption:
        "Supply a unique nonempty string value, a searchable label and optional disabled or content. Keep each label meaningful when using custom content.",
    },
  },
  {
    id: "ice-time",
    title: "Ice time",
    file: "IceTime.tsx",
    usage:
      "Choose one event, step through even skater counts and add a note. Reset the entire draft in one action.",
    api: {
      Segmented:
        "Use label, name and options for one compact radio choice. Set value or defaultValue and onValueChange. Use links for destinations.",
      InputGroup:
        "Wrap a single native input. Add a label and optional start or end content. Strings describe the field. Mark decorative icons aria-hidden.",
      NumberField:
        'Pass label and native number input props. Use min, max and step for the increment buttons or step="any" for free entry. Read the native string in onChange to keep empty and invalid edits.',
      TextArea:
        "Use label and native textarea props, including rows, maxLength, ref and defaultValue. Set grow to fit the text until scrolling is needed.",
    },
  },
  {
    id: "invite-settings",
    title: "Invite settings",
    file: "InviteSettings.tsx",
    usage:
      "Select all positions or just a few. Turn reminders off to leave their timing out of the form.",
    api: {
      Fieldset:
        "Use label as the legend around related controls. Add disabled, error or hideLabel. Native fieldset props apply.",
      Checkbox:
        "Pass label, checked or defaultChecked and onCheckedChange. Set indeterminate when only some children are selected. Supports native checkbox props and error.",
      CheckboxGroup:
        "Provide label, name, options and an array through value or defaultValue. onValueChange returns the chosen values. Set required for at least one pick, or tiles for larger targets.",
      RadioGroup:
        "Provide label, name and options for one choice. Use value or defaultValue and onValueChange. Set tiles to give each option a larger target.",
      Slider:
        "Use label and native range props. Set min, max, step and defaultValue or value with onChange. Use format to name the displayed and spoken value.",
    },
  },
  {
    id: "find-subs",
    title: "Find subs",
    file: "FindSubs.tsx",
    usage:
      "Search by name and combine filters. Arrow keys move between positions and Space toggles one. Clear the search without changing the filters.",
    api: {
      SearchField:
        "Use label and native search props. The clear button and Escape clear the text, call onChange and keep focus in the field.",
      Toggle:
        "Pass a stable label as children. Use pressed or defaultPressed and onPressedChange for an independent on or off action.",
      ToggleGroup:
        "Use label and options for independent pressed buttons with one tab stop. Pass a string array to value or defaultValue and receive changes through onValueChange.",
    },
  },
] as const satisfies readonly Example[];
