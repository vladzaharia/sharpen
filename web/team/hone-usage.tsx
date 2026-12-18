import { RotateCw } from "lucide-react";
import { DescriptionList, KeyValue, Meter } from "../../packages/ui/src";
import type { BudgetSnapshot } from "../../src/team/coaching/budget";
import type { VideoJob, VideoOptions } from "../../src/team/coaching/video-api";
import { money } from "../apps/hone/video/costs";
import { levels, outcome } from "../apps/hone/video/status";
import { ListRow, RowList } from "../list";
import { Empty, IconButton, Notice } from "../ui";
import { stamp } from "./format";

export type Finance = Pick<
  VideoOptions,
  "budget" | "billed" | "livebarn" | "upload"
>;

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
            meta={`${stamp(job.created)} PT · ${job.paidMicros === null ? `${money(job.heldMicros)} held` : money(job.paidMicros)}`}
            badge={outcome(job.state)}
          />
        ))}
      </RowList>
    </section>
  );
}

function Allowances({ budget: b }: { budget: BudgetSnapshot }) {
  // The server has already deducted settled and pending usage from each limit.
  function left(
    key: keyof BudgetSnapshot["remaining"],
    format: (value: number) => string,
  ) {
    const remaining = b.remaining[key];
    return `${format(remaining)} of ${format(remaining + b.spent[key] + b.held[key])}`;
  }
  const minutes = (value: number) => `${value.toLocaleString("en-US")} min`;
  return (
    <section>
      <h3>Remaining this month</h3>
      <DescriptionList>
        <KeyValue label="Team film">
          {money(b.own.availableMicros)} of {money(b.own.limitMicros)}
        </KeyValue>
        <KeyValue label="Scouting">
          {money(b.scout.availableMicros)} of {money(b.scout.limitMicros)}
        </KeyValue>
        <KeyValue label="OpenAI">{left("openaiMicros", money)}</KeyValue>
        <KeyValue label="Anthropic">{left("anthropicMicros", money)}</KeyValue>
        <KeyValue label="Video">{left("footageMinutes", minutes)}</KeyValue>
        <KeyValue label="LiveBarn blocks">{left("downloads", String)}</KeyValue>
        <KeyValue label="Recording time">
          {left("downloadMinutes", minutes)}
        </KeyValue>
      </DescriptionList>
    </section>
  );
}

function MonthlyBudget({ finance }: { finance: Finance }) {
  const { budget: b, billed, upload, livebarn } = finance;
  const funded = billed === true && b.configured === true;
  const sources = [upload && "Uploads", livebarn && "LiveBarn"]
    .filter(Boolean)
    .join(" and ");
  return (
    <>
      {!funded ? (
        <Notice tone="warning">Paid analysis needs operator approval.</Notice>
      ) : (
        !sources && <Notice tone="warning">No video sources available.</Notice>
      )}
      <Meter
        label="Confirmed · USD"
        value={b.spentMicros}
        max={b.limitMicros}
        valueText={`${money(b.spentMicros)} of ${money(b.limitMicros)}`}
      />
      <DescriptionList>
        <KeyValue label="Pending">{money(b.heldMicros)}</KeyValue>
        <KeyValue label="Protected buffer">{money(b.reserveMicros)}</KeyValue>
        {funded && (
          <KeyValue label="Available">{money(b.availableMicros)}</KeyValue>
        )}
        {funded && sources && (
          <KeyValue label="Video sources">{sources}</KeyValue>
        )}
      </DescriptionList>
      {(funded || b.heldMicros > 0 || b.spentMicros > 0) && (
        <Allowances budget={b} />
      )}
      {b.spentMicros > 0 && (
        <section>
          <h3>Confirmed costs</h3>
          <DescriptionList>
            <KeyValue label="Fixed costs">{money(b.fixedMicros)}</KeyValue>
            <KeyValue label="LiveBarn subscription">
              {money(b.subscriptionMicros)}
            </KeyValue>
            <KeyValue label="Recordings">
              {money(b.spent.recordingMicros)}
            </KeyValue>
            <KeyValue label="Processing">
              {money(b.spent.processingMicros)}
            </KeyValue>
            <KeyValue label="Delivery">{money(b.spent.attemptMicros)}</KeyValue>
            <KeyValue label="OpenAI">{money(b.spent.openaiMicros)}</KeyValue>
            <KeyValue label="Anthropic">
              {money(b.spent.anthropicMicros)}
            </KeyValue>
          </DescriptionList>
        </section>
      )}
    </>
  );
}

export function HoneUsage({
  finance,
  jobs,
  refreshing,
  refresh,
}: {
  finance?: Finance;
  jobs?: VideoJob[];
  refreshing: boolean;
  refresh: () => void;
}) {
  return (
    <div className="stack hone-usage">
      <div className="spread">
        <h3>
          {finance
            ? `${month.format(new Date(`${finance.budget.month}-01T00:00Z`))} · PT`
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
      {finance ? (
        <MonthlyBudget finance={finance} />
      ) : (
        <Empty>Monthly allocation unavailable.</Empty>
      )}
      {jobs && <RecentUsage jobs={jobs} />}
    </div>
  );
}
