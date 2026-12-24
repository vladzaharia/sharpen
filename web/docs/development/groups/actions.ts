import type { Example } from "../catalog";

export const examples = [
  {
    id: "game-actions",
    title: "Game actions",
    file: "GameActions.tsx",
    usage:
      "Install lucide-react as a direct dependency for the icons. Press Running late, then choose the minutes. Calling is blocked and says why.",
    api: {
      Actions:
        "Holds up to four quiet actions beside the main one. Native div props apply.",
      Action:
        "Pass a decorative sign and the word as children, with native button props. Set href for a link, or blocked to the reason it cannot be used.",
      AddButton:
        "Pass the word Add and the thing as text, with the props of Button. The plus is always there.",
      AddAction:
        "Pass the word Add and the thing as text, with native button props, or blocked.",
      Foot: "Holds the one thing to press and then Actions. They share one line in a wide block and stand one below the other elsewhere. Native div props apply.",
      LatePick:
        "Pass value and onChange. The value is 0 for on time, 5, 10, 15, 20 or 30 minutes, where 30 stands for half an hour or more. Use null before an answer. Optional props are label, pending and blocked.",
    },
    types: { LateMinutes: "One of 0, 5, 10, 15, 20 and 30." },
  },
  {
    id: "final-score",
    title: "Final score",
    file: "FinalScore.tsx",
    usage:
      "Press plus, type a number or turn the wheel over a focused digit. The first goal lights both sides. Save the score to see who won.",
    api: {
      ScoreEntry:
        "Pass home, away, value and onChange. A value of null leaves the digits unlit. Set readOnly once the score stands: the winner grows. Set --tall in CSS for another height and ref for the element.",
    },
    types: {
      Score: "The goals of home and away, from 0 to 99.",
      ScoreTeam:
        "A CrestTeam with paint: a named color, or team as a hex color with an optional second color for the text on it.",
    },
  },
  {
    id: "jersey-number",
    title: "Jersey number",
    file: "JerseyNumber.tsx",
    usage:
      "Press the digits, or focus the pad and type. Escape clears the number.",
    api: {
      Keypad:
        "Pass label, value, onChange and length, the most digits it takes. The value is text, so 0 and 00 differ. A digit after the last one begins a new number. Show the value beside the pad.",
    },
  },
  {
    id: "rink-directory",
    title: "Locker assignments",
    file: "RinkDirectory.tsx",
    usage:
      "Follow the row to the locker assignment or open the entrance separately. The two controls have independent focus targets.",
    api: {
      ActionLink:
        "Set href and native anchor props. Use the default inline style in prose or a Button variant such as primary or quiet for a larger destination.",
    },
  },
  {
    id: "line-export",
    title: "Share a line",
    file: "LineExport.tsx",
    usage: "Choose a jersey color and copy its line.",
    api: {
      CopyButton:
        "Set text, an optional button label as children and onCopied for a successful write. If clipboard permission fails, a read-only field offers manual copying.",
    },
  },
] as const satisfies readonly Example[];
