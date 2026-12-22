import type { Example } from "../catalog";

export const examples = [
  {
    id: "game-reply",
    title: "Game reply",
    file: "GameReply.tsx",
    usage:
      "Arrow keys move between the replies and a press sends one. During a save, pass the last confirmed value and mark the new reply pending.",
    api: {
      Choice:
        "Pass label, value, onChange and two to five options. Add answer for a reply in green, amber and white, where arrow keys only move the focus. Without it the options are radio buttons. Set pending to the pressed value until it is confirmed. Set blocked to the reason it cannot change.",
      AnswerControl:
        "The former reply control, drawn by Choice. Its arrow keys change the reply. Pass label, value, onChange and two or three options. Each AnswerOption needs a value and label. Set pending to the proposed value and disabled to block changes.",
      HeadcountBar:
        "Show the available reply totals in counts. Set roll to animate a changed total in place.",
      CapacityTicks:
        "Give each group a label, filled count and capacity. Count confirmed places only. The text stays visible for large groups.",
      Panel:
        "Group related children. A title adds a heading with optional actions. Use className for layout.",
    },
    types: {
      Headcount:
        "Supply in, maybe, out and noReply. Include waitlist only when you have the count, even if it is zero.",
      ChoiceItem:
        "Each option has a value, a label and an optional decorative sign.",
      AnswerOption:
        "Each choice has a string value and label. Keep values unique within the group.",
    },
  },
  {
    id: "game-summary",
    title: "Game summary",
    file: "GameSummary.tsx",
    usage:
      "Keep the home club on the left and its goals first. Show the end date when a game crosses midnight in the club’s time zone.",
    api: {
      Matchup:
        "Pass left and right clubs or null for a practice opponent. Put a time, score or result label in children. Set tour to anchor a step to that reading. Use top and detail for the date and outcome.",
      SegmentTime:
        "Give time as local digits with an optional AM or PM, inline or in period. Keep the original instant in dateTime. One stroke per digit uses the page accent.",
      SegmentScore:
        "Set home and away to the recorded goals. A score of zero is distinct from a missing result.",
    },
    types: {
      MatchupProps:
        "Choose heading, headingId and compact. Add facts with an optional leading item, under for a note and won for a win. Change phase or readingKey to mark a change in play or time.",
      SegmentSize:
        "Use hero on a game page or compact beside a slot. Both keep the same selectable digits.",
    },
  },
  {
    id: "lineup",
    title: "Lineup",
    file: "Lineup.tsx",
    usage:
      "Give an organizer an action on an open spot. For a read-only lineup, omit onSelect.",
    api: {
      TacticalRink:
        "Pass a label and one entry per published position in slots. Only a spot with onSelect is a button. Narrow views keep the same order in a list.",
      LineDiagram:
        "Pair position with written text. W and D highlight both sides when the side is unknown. X or a missing position draws nothing.",
    },
    types: {
      RinkPosition:
        "Use LW, C or RW for forwards, LD or RD for defenders and G for the goalie.",
      RinkSlot:
        "Supply position and name. Use null for an opening with an optional openLabel. A player can have a number, mine and a delay such as 10 minutes late.",
    },
  },
  {
    id: "tables-and-jerseys",
    title: "Tables and jerseys",
    file: "RollCall.tsx",
    usage:
      "Keep jersey numbers as strings. A missing number and an open spot have different meanings.",
    api: {
      Table:
        "Pass label, headers and rows. Each row needs a key and cells in header order, with an optional className. Add empty, numeric, wide or widths as needed.",
      JerseyDisc:
        "All props are optional. Pass number, size (JerseySize of 24, 32, 40, 44, 48 or 92), variant (JerseyVariant of default, me or gap) and rollCall (RollCall of notMarked, here, late, noShow or excused).",
      Badge:
        "Pass the exception or outcome as children. Choose any Tone for tone and an optional neutral, warning or danger fill.",
      Pending: "Set page to reserve space for a page load.",
      Empty:
        "State the fact as children. Include a heading or action when useful.",
    },
    types: {
      JerseySize: "Choose 24, 32, 40, 44, 48 or 92 pixels.",
      JerseyVariant:
        "Use default for a player, me for yourself and gap for an open spot.",
      RollCall: "Use notMarked, here, late, noShow or excused.",
    },
  },
  {
    id: "skate-booking",
    title: "Sharpening reservation",
    file: "SkateBooking.tsx",
    usage:
      "Reserve the player’s slot only after they submit a hollow. A reservation does not count as completed work.",
    api: {
      SessionHero:
        "Set title and when for the whole session. Keep the player’s own appointment separate.",
      Crest:
        "Pass team and optional size. Use decorative when a nearby label already names the club. A missing or failed logo falls back to initials.",
      DayBlock:
        "Pass a short weekday and date. Set today from the club’s calendar.",
      FactsRow:
        "Supply items and optional leading content. Blank facts drop out and long names wrap.",
    },
    types: {
      SessionHeroProps:
        "Add heading, headingId, rink, staff, facts and actions as needed. Set compact inside a list. Staff can supply reviewed and total for the complete session.",
      CrestTeam:
        "Use name and an optional verified logoUrl, initials or six-digit hex colour.",
      CrestSize: "Choose 22, 32, 48 or 56 pixels.",
      Fact: "Pair a Lucide icon with text. The icon is decorative.",
    },
  },
] as const satisfies readonly Example[];
