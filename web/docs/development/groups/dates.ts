import type { Example } from "../catalog";

export const examples = [
  {
    id: "ice-booking",
    title: "Pacific ice time",
    file: "IceBooking.tsx",
    usage:
      "Validate in the club’s zone before converting. The default zone is America/Los_Angeles. Changing the date rechecks both times.",
    api: {
      DateField:
        "Use date or time as type. Pass label, value and onValueChange. Link a time to date to flag skipped and repeated minutes separately. Set timeZone, min, max, required, disabled, name, tour or a custom error. Times use minute precision.",
      DateTimeField:
        "Supply a group label, value and onValueChange. Pass names for form submission and dateLabel or timeLabel to change the labels. The pair validates both parts in timeZone and accepts a shared error.",
      localSeconds:
        "localSeconds(date, time, timeZone) converts a local YYYY-MM-DD and HH:mm to epoch seconds. Invalid, repeated or missing times return null.",
    },
    types: {
      LocalDateTime:
        "Keep date (YYYY-MM-DD) and time (HH:mm) separate as the user edits. An optional pair requires both parts once either has a value.",
    },
  },
] as const satisfies readonly Example[];
