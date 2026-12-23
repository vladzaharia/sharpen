import { CalendarSync, Film, Video } from "lucide-react";
import { Facts } from "../../../../packages/ui/src";
import type { VideoUsage } from "../../../../src/team/coaching/video-api";
import { resetDay } from "../credit-view";

/** LiveBarn hands a recording out in parts of this many minutes. */
const part = 30;

/** What is left of the month's video. A team without such a limit sees nothing. */
export function Allowances({ usage }: { usage: VideoUsage }) {
  const { remaining, used, livebarn, month } = usage;
  if (!remaining) return null;
  const recordings =
    part *
    Math.min(remaining.downloads, Math.floor(remaining.downloadMinutes / part));
  return (
    <Facts
      items={[
        { icon: Film, text: `${remaining.footageMinutes} min of video left` },
        ...(livebarn || used.downloads > 0
          ? [{ icon: Video, text: `${recordings} min of LiveBarn left` }]
          : []),
        { icon: CalendarSync, text: `Until ${resetDay(month)}` },
      ]}
    />
  );
}
