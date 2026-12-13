import type { Example } from "../catalog";

export const examples = [
  {
    id: "shot-challenge",
    title: "Shot challenge",
    file: "ShotChallenge.tsx",
    usage:
      "Log three shots per round. Announce a change once, even when it updates several totals.",
    api: {
      Progress:
        "Supply a label and optional id. Use a positive max (100 by default) and a value from zero to max. Omit value for an indeterminate line or spinning ring. Set shape to ring for a circle and valueText for visible and spoken units.",
      ProgressSteps:
        "Pass a label and ordered steps. The first active step is current. Each result stays visible independently.",
    },
    types: {
      ProgressStep:
        "Give each step a unique label. Use waiting, active, complete, failed or skipped for state. Supply status to replace the default wording.",
    },
  },
  {
    id: "drop-in-ice",
    title: "Drop-in ice",
    file: "DropInIce.tsx",
    usage:
      "Choose a time with the arrow keys. The skater count and goalie availability follow the selected session.",
    api: {
      Tracker:
        "Group intervals by label and items. Supply value and onValueChange or start with defaultValue. Set name for forms. Use disabled for the whole group or a single item.",
      Meter:
        "Measure a quantity with label, value, min and max. The default range is 0 to 100. Set id, tone and valueText as needed. Use Progress for work in motion.",
      StatusIndicator:
        "Give the state in words as children. Add a supporting tone and set announce to read changes politely.",
    },
    types: {
      TrackerItem:
        "Each interval needs a unique value, a short label and a visible status. Add tone or disabled when appropriate.",
    },
  },
  {
    id: "team-bus",
    title: "Team bus",
    file: "TeamBus.tsx",
    usage:
      "Dismiss one message at a time. Toggle the bus off and on to restore both. Confirming a seat sends one receipt.",
    api: {
      Announcement:
        "Keep the component mounted with a string or null as children. The default variant is banner. Use inline for lighter treatment. Error tone alerts immediately. Supply action separately. For dismissal pass onDismiss, dismissLabel and a returnFocus ref to a stable control.",
    },
  },
  {
    id: "jersey-choices",
    title: "Jersey choices",
    file: "JerseyChoices.tsx",
    usage:
      "Check both choices, follow a link to the affected field and edit either number. Keep each message identical in the summary and its field.",
    api: {
      ErrorSummary:
        "Supply title and issues. Set focusOnMount and key the summary by submission to focus it only when requested. Links open disclosures and focus controls.",
      Result:
        "Name the outcome with title and tone. Put details in children and next steps in action. Use a ref to focus the result after replacing a submitted form.",
    },
    types: {
      FieldIssue:
        "Supply the control id, field label and the same message used for its inline error.",
    },
  },
  {
    id: "bench-updates",
    title: "Bench updates",
    file: "BenchUpdates.tsx",
    usage:
      "Refresh the captain, review or reject the request, then retry or cancel. The example keeps the last confirmed captain until approval.",
    api: {
      LoadingOverlay:
        "Pass loading and label. Children stay mounted and inert while busy. Supply fallback to cover them with placeholders and pendingFocus to direct focus from a blocked control to an outside action.",
      Skeleton:
        "Reserve space with shape set to text, avatar or block. Use lines for up to 20 text rows. Pair these decorative shapes with a named loading state.",
    },
  },
] as const satisfies readonly Example[];
