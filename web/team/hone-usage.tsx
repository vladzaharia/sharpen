import { RotateCw } from "lucide-react";
import { DescriptionList, KeyValue } from "../../packages/ui/src";
import type {
  VideoJob,
  VideoMeters,
  VideoUsage,
} from "../../src/team/coaching/video-api";
import { levels, outcome } from "../apps/hone/video/status";
import { ListRow, RowList } from "../list";
import { Empty, IconButton, Notice } from "../ui";
import { stamp } from "./format";

const month = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
function RecentUsage({ jobs }: { jobs: VideoJob[] }) {
  if (!jobs.length) return <Empty>No analysis yet.</Empty>;
  const recent = jobs.toSorted((a, b) => b.created - a.created).slice(0, 8);
  return (
    <section>
      <h3>Recent analysis</h3>
      <RowList label="Recent analysis" cells={{ badge: true }}>
        {recent.map((job) => (
          <ListRow
            key={job.id}
            name={levels[job.level]}
            meta={`${stamp(job.created)} PT`}
            badge={outcome(job.state)}
          />
        ))}
      </RowList>
    </section>
  );
}

function MonthlyUsage({ usage }: { usage: VideoUsage }) {
  const { enabled, upload, livebarn, used, remaining } = usage;
  const sources = [upload && "Uploads", livebarn && "LiveBarn"]
    .filter(Boolean)
    .join(" and ");

  function activity(key: keyof VideoMeters) {
    const unit = key === "downloads" ? "" : " min";
    const format = (value: number) => value.toLocaleString("en-US") + unit;
    return `${format(used[key])} used · ${format(remaining[key])} left`;
  }

  return (
    <>
      {!enabled ? (
        <Notice tone="warning">Video analysis is off.</Notice>
      ) : (
        !sources && <Notice tone="warning">No video sources available.</Notice>
      )}
      <DescriptionList>
        {enabled && sources && (
          <KeyValue label="Video sources">{sources}</KeyValue>
        )}
        <KeyValue label="Video time">{activity("footageMinutes")}</KeyValue>
        <KeyValue label="Recording blocks">{activity("downloads")}</KeyValue>
        <KeyValue label="Recording time">
          {activity("downloadMinutes")}
        </KeyValue>
      </DescriptionList>
    </>
  );
}

export function HoneUsage({
  usage,
  jobs,
  refreshing,
  refresh,
}: {
  usage?: VideoUsage;
  jobs?: VideoJob[];
  refreshing: boolean;
  refresh: () => void;
}) {
  return (
    <div className="stack hone-usage">
      <div className="spread">
        <h3>
          {usage
            ? `${month.format(new Date(`${usage.month}-01T00:00Z`))} · PT`
            : "Video analysis"}
        </h3>
        <IconButton
          label="Refresh"
          variant="quiet"
          disabled={refreshing}
          onClick={refresh}
        >
          <RotateCw size={16} aria-hidden />
        </IconButton>
      </div>
      {usage ? (
        <MonthlyUsage usage={usage} />
      ) : (
        <Empty>Monthly usage unavailable.</Empty>
      )}
      {usage && jobs && <RecentUsage jobs={jobs} />}
    </div>
  );
}
