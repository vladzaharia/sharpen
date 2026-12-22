import type { Example } from "../catalog";

export const examples = [
  {
    id: "attendance",
    title: "Motion",
    file: "Attendance.tsx",
    usage:
      "Animate the changed value in place. Reduced motion keeps the same result without movement.",
    api: {
      useChangeMotion:
        "useChangeMotion(value, kind) returns a ref for the changed element. Use count, pop, receipt or ice.",
      useReducedMotion:
        "Read the current system preference, including changes while the page is open. Returns true during server rendering.",
    },
  },
  {
    id: "new-time",
    title: "New time",
    file: "NewTime.tsx",
    usage:
      "Strike out the old time once and turn the digits of the new one. Screen readers hear only the final value.",
    api: {
      Roll: "Pass a number or a string such as 8:45. Changed digits turn from the right, up when the value grows.",
      WasNow:
        "Pass now, and was once something replaced it. The line is drawn when was arrives, not on the first render.",
    },
  },
  {
    id: "shift-change",
    title: "Shift change",
    file: "ShiftChange.tsx",
    usage:
      "Change the lines with the button or by dragging the list sideways. Everything keeps working while it moves, and a press ends the wait after the last goal.",
    api: {
      move: "move(element, to, { from, ms, spring, delay }) animates to a keyframe or through several, starting where the element is seen. Let the element's own style be its final place. One that ends elsewhere stays out until you remove it.",
      flip: "flip(elements, change, options) measures, runs change and moves each element from its old place. Wrap React state in flushSync inside change.",
      drag: "drag(element, { axis, start, move, end }) follows a finger or the mouse and returns its cleanup. Return false from start to leave the gesture to the browser. end(0, 0) means cancelled. The outer 24 pixels stay with the phone. Offer a button for the same action.",
      celly:
        "celly(element, { kind, colors }) throws strips of confetti from an element, once for an outcome. Never use it for a save.",
      outcome:
        "Await outcome(element, { kind, colors, hold }) to hold the moment before what comes next. Any press or key ends the wait.",
      useMotion:
        "Returns still, true while motion is reduced and during server rendering, and the volume of the page: loud, working or calm.",
    },
    types: {
      Motion:
        "finished resolves at the end, also after an interruption. stop() goes to the end at once.",
      MoveOptions:
        "Set from, ms, delay in milliseconds or a spring: settle, hop, digit or pop.",
      DragOptions:
        "delta counts pixels from the element's place, velocity pixels per millisecond.",
      CellyKind:
        "Choose win, mvp, goalie, best, lineup, sub, target or here. Each has its own size and origin.",
      CellyOptions:
        "Set kind. Without colors the strips take the accent and the light colors of the page.",
    },
  },
] as const satisfies readonly Example[];
