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
        "Pass label and one child that accepts id, aria-invalid and aria-describedby. Add error, suffix or className as needed.",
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
] as const satisfies readonly Example[];
