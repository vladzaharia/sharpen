import { Globe } from "lucide-react";
import { hereTime } from "./words";

/** The hour where the reader is, while they are away from the plan's zone. */
export function hereFact(startsAt: number, timeZone: string) {
  const { timeZone: reader } = Intl.DateTimeFormat().resolvedOptions();
  const text = hereTime(startsAt, timeZone, reader);
  return text ? [{ icon: Globe, text }] : [];
}
