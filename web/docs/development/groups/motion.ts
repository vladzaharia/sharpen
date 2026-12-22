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
] as const satisfies readonly Example[];
