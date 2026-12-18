import { useRef } from "react";
import {
  Button,
  DescriptionList,
  KeyValue,
  Meter,
  Modal,
  Panel,
} from "../../../../packages/ui/src";
import type {
  BudgetSnapshot,
  BudgetUsage,
} from "../../../../src/team/coaching/budget";
import { plural } from "../../../team/format";
import type { Offer } from "./model";
import { totals } from "./payment";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});
export const money = (micros: number) => usd.format(micros / 1_000_000);

function Costs({
  usage,
}: {
  usage: Pick<
    BudgetUsage,
    | "openaiMicros"
    | "anthropicMicros"
    | "processingMicros"
    | "recordingMicros"
    | "attemptMicros"
  >;
}) {
  return (
    <>
      <KeyValue label="Recordings">{money(usage.recordingMicros)}</KeyValue>
      <KeyValue label="Processing">{money(usage.processingMicros)}</KeyValue>
      <KeyValue label="OpenAI">{money(usage.openaiMicros)}</KeyValue>
      <KeyValue label="Anthropic">{money(usage.anthropicMicros)}</KeyValue>
      <KeyValue label="Delivery">{money(usage.attemptMicros)}</KeyValue>
    </>
  );
}

export function Budget({ budget: b }: { budget: BudgetSnapshot }) {
  const month = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${b.month}-01T00:00Z`));
  return (
    <section className="hv-stack">
      <h2>{month} budget</h2>
      <Panel>
        <Meter
          label="Spent · USD"
          max={b.limitMicros}
          value={b.spentMicros}
          valueText={`${money(b.spentMicros)} of ${money(b.limitMicros)}`}
        />
        <DescriptionList>
          <KeyValue label="On hold">{money(b.heldMicros)}</KeyValue>
          <KeyValue label="Protected">{money(b.reserveMicros)}</KeyValue>
          <KeyValue label="Team film left">
            {money(b.own.availableMicros)}
          </KeyValue>
          <KeyValue label="Scouting left">
            {money(b.scout.availableMicros)}
          </KeyValue>
          <KeyValue label="Available">
            <strong>{money(b.availableMicros)}</strong>
          </KeyValue>
        </DescriptionList>
        <details>
          <summary>Costs and allowances</summary>
          <DescriptionList>
            <KeyValue label="Fixed costs">{money(b.fixedMicros)}</KeyValue>
            <KeyValue label="LiveBarn subscription">
              {money(b.subscriptionMicros)}
            </KeyValue>
            <Costs usage={b.spent} />
            <KeyValue label="LiveBarn blocks left">
              {b.remaining.downloads}
            </KeyValue>
            <KeyValue label="Recording time left">
              {b.remaining.downloadMinutes} min
            </KeyValue>
            <KeyValue label="Video left">
              {b.remaining.footageMinutes} min
            </KeyValue>
          </DescriptionList>
        </details>
      </Panel>
    </section>
  );
}

export function Price({
  offers,
  busy,
  close,
  run,
}: {
  offers: Offer[];
  busy: boolean;
  close: () => void;
  run: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const { sum, active } = totals(offers);
  const level = offers[0]?.request.level;
  const scout = level !== "own";
  const cost = money(sum("totalMicros"));
  return (
    <Modal
      title={active.length ? "Review cost" : "Already requested"}
      initialFocus={cancel}
      onClose={close}
      busy={busy}
      footer={
        <>
          <Button ref={cancel} disabled={busy} onClick={close}>
            {active.length ? "Cancel" : "Close"}
          </Button>
          {active.length > 0 && (
            <Button
              type="button"
              variant="primary"
              disabled={busy}
              onClick={run}
            >
              {scout ? "Update both teams" : "Start analysis"}
            </Button>
          )}
        </>
      }
    >
      {active.length > 0 && scout && (
        <strong>
          {level === "deep" ? "Deep scouting" : "Medium scouting"}
        </strong>
      )}
      <DescriptionList>
        {offers.map(({ request, quote, title }) => (
          <KeyValue key={request.id} label={title}>
            {quote.duplicate ? (
              "No new charge"
            ) : (
              <>
                {quote.upgrade && "Upgrade · "}
                {money(quote.totalMicros)}
              </>
            )}
          </KeyValue>
        ))}
      </DescriptionList>
      {active.length > 0 && (
        <>
          <p>
            {plural(sum("clips"), "clip")} · {sum("footageMinutes")} min of
            video
            {sum("downloads") > 0 &&
              ` · ${plural(sum("downloads"), "LiveBarn block")} (${sum("downloadMinutes")} min)`}
          </p>
          <DescriptionList>
            <Costs
              usage={{
                openaiMicros: sum("openaiMicros"),
                anthropicMicros: sum("anthropicMicros"),
                processingMicros: sum("processingMicros"),
                recordingMicros: sum("recordingMicros"),
                attemptMicros: sum("attemptMicros"),
              }}
            />
            <KeyValue label="Maximum new spend">
              <strong>{cost} USD</strong>
            </KeyValue>
          </DescriptionList>
        </>
      )}
    </Modal>
  );
}
