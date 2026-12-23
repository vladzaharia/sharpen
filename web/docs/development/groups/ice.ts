import type { Example } from "../catalog";

export const examples = [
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
    id: "line-change",
    title: "Line change",
    file: "LineChange.tsx",
    usage:
      "Drag a player, or press Space, choose a place with the arrow keys and press Enter. Escape puts the player back.",
    api: {
      Board:
        "Pass a label with lines of places, or your own places as children. Set size to big for a roll call. onPress receives the place. Add onMove to let people move, and refuse to return why a player cannot stand there.",
      BoardSlot:
        "One place inside a Board. Set name to null for an open one and write its position on it. pressed marks a choice, blocked keeps the place in view and says the reason.",
      Iced: "Pass the places of one line and the team’s sweater colors. A place that is left out is not drawn. Give places an id to use them inside a Board. Set under below a slanted head, or boards for the whole ice.",
    },
    types: {
      BoardPlace:
        "Supply a unique id and a name or null. Add place in words, number, letter, state, me, pressed and blocked as needed.",
      BoardProps:
        "Use lines or children. Every callback receives the id of a place.",
      IcedPlace:
        "Set position and name. Optional are number, letter, state, me, colors for a borrowed player, note, openLabel, place, id, blocked and onSelect.",
      IcedProps:
        "Set line and optional name, colors, label, under, boards and ref.",
      SweaterColors:
        "Supply primary for the cloth and secondary for the trim, both as six-digit hex.",
    },
  },
  {
    id: "faceoff",
    title: "Faceoff",
    file: "Faceoff.tsx",
    usage:
      "Keep numbers as strings. The drawings are decorative beside a name. Set label where one stands alone.",
    api: {
      Plate:
        "Pass number, letter and state. An open state shows position. Set team to use its colors, size in pixels and label when no words stand beside it.",
      Sweater:
        "Pass number and colors. The name goes over the number. Set side to front for a letter and a crest. Any pair of colors stays readable.",
      SweaterNumber:
        "The number of a sweater by itself, with an optional name over it.",
      Clock:
        "Pass time as local digits with an optional suffix. running turns the digits and says the time in units. unlit shows the dark segments. A null time lights none.",
      Versus:
        "Pass home and away. With ours only the other club is written, after vs at home and at away.",
      Avatar:
        "Pass name and optional src and size. Without a picture it shows initials. Write the name beside it.",
    },
    types: {
      PlateProps:
        "Everything is optional: number, letter, state, me, position, team, size, label, className and ref.",
      PlateState: "Use here, late, out, excused, asked, open or unmarked.",
      SweaterProps:
        "Set number, colors, side, name, letter, crest, label and className as needed.",
      ClockProps:
        "Set time and optional suffix, running, unlit, dateTime, label and className.",
    },
  },
] as const satisfies readonly Example[];
