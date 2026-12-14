import type { Example } from "../catalog";

export const examples = [
  {
    id: "practice-day",
    title: "Practice plan",
    file: "PracticeDay.tsx",
    usage:
      "Keep calendar dates local. Arrow keys move by day or week, Home and End reach the week edges, and Page Up or Page Down changes the month. Hold Shift for years. Open the heading to pick a month or year.",
    api: {
      Calendar:
        "Give the grid a label, a YYYY-MM-DD value and onValueChange. Use mode range with DateRange for two endpoints. Optional min, max and unavailableDates limit choices. Set firstDayOfWeek from 1 for Monday to 7 for Sunday. Pass locale, timeZone and an initialDate for an empty selection.",
      Agenda:
        "Supply a label and items. Entries sort by start and group by local date. Set timeZone, locale and empty to control presentation.",
    },
    types: {
      AgendaEntry:
        "Give each entry a unique string id, content and a start in epoch seconds. An optional end shows its date when the event crosses midnight.",
    },
  },
  {
    id: "road-trip",
    title: "Road trip",
    file: "RoadTrip.tsx",
    also: ["Agenda"],
    usage:
      "Choose either endpoint first. A range cannot cross a closed date. Applying commits both dates, while cancelling preserves the original values.",
    api: {
      DatePicker:
        "Use the Calendar selection props with required, disabled and an optional form name. In range mode, set names.start and names.end, startLabel and endLabel. A single selection closes immediately.",
    },
    types: {
      DateRange:
        "Inclusive start and end strings use YYYY-MM-DD. An empty string represents an unselected endpoint. Both dates are required once either is set.",
    },
  },
  {
    id: "ice-booking",
    title: "Pacific ice time",
    file: "IceBooking.tsx",
    also: ["DatePicker"],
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
  {
    id: "shift-clock",
    title: "Shift clock",
    file: "ShiftClock.tsx",
    usage:
      "Pass now in epoch seconds to drive both displays from one clock. Pausing the display keeps the original deadline. Resume to read the current time.",
    api: {
      Timer:
        "Pass label and either until for a countdown or since for elapsed time. The display uses localized minutes and seconds, stops at zero and keeps ticks out of live announcements.",
      RelativeTime:
        "Pass at in epoch seconds. Optional locale and timeZone control phrasing and day boundaries. Without now, the absolute time is available before hydration.",
    },
  },
] as const satisfies readonly Example[];
