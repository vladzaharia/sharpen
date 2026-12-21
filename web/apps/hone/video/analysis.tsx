import { useRef } from "react";
import {
  Button,
  DescriptionList,
  KeyValue,
  Modal,
} from "../../../../packages/ui/src";
import { creditWords } from "../../../../src/credits/catalog";
import type {
  RunRequest,
  VideoCheck,
  VideoUsage,
} from "../../../../src/team/coaching/video-api";
import { plural } from "../../../team/format";
import { type Analysis, totals } from "./review";
import { levels } from "./status";

export function Activity({ usage }: { usage: VideoUsage }) {
  const month = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${usage.month}-01T00:00Z`));
  return (
    <section className="hv-stack hv-usage">
      <h2>{month}</h2>
      <DescriptionList>
        <KeyValue label="Video left">
          {usage.remaining.footageMinutes} min
        </KeyValue>
        {(usage.livebarn || usage.used.downloads > 0) && (
          <>
            <KeyValue label="LiveBarn blocks left">
              {usage.remaining.downloads}
            </KeyValue>
            <KeyValue label="Recording time left">
              {usage.remaining.downloadMinutes} min
            </KeyValue>
          </>
        )}
      </DescriptionList>
    </section>
  );
}

function detail(request: RunRequest, game: VideoCheck, batch: boolean) {
  if (game.upgrade)
    return batch
      ? `Up to ${plural(game.clips, "additional clip")}`
      : "Additional clips";
  const source = request.recording;
  return [
    source && [source.venue, source.surface].join(" · "),
    request.feeds.length > 0 && plural(request.feeds.length, "upload"),
    batch && `Up to ${plural(game.clips, "clip")}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ReviewAnalysis({
  analysis: { items, review },
  busy,
  close,
  run,
}: {
  analysis: Analysis;
  busy: boolean;
  close: () => void;
  run: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const { sum, active } = totals(review.games);
  const level = active[0]?.level;
  const downloads = sum("downloads");
  return (
    <Modal
      title={level ? "Review analysis" : "Already requested"}
      initialFocus={cancel}
      onClose={close}
      busy={busy}
      footer={
        <>
          <Button ref={cancel} disabled={busy} onClick={close}>
            {level ? "Cancel" : "Close"}
          </Button>
          {level && (
            <Button
              type="button"
              variant="primary"
              disabled={busy}
              onClick={run}
            >
              {level === "own" ? "Start analysis" : "Update both teams"}
            </Button>
          )}
        </>
      }
    >
      {level && <strong>{levels[level]}</strong>}
      <DescriptionList stacked className="hv-review-games">
        {items.map(({ request, title }, i) => {
          const game = review.games[i];
          if (!game) return null;
          return (
            <KeyValue key={request.id} label={title}>
              {game.duplicate
                ? level
                  ? "Already requested"
                  : levels[game.level]
                : detail(request, game, items.length > 1)}
              {items.length > 1 &&
                !game.duplicate &&
                ` · ${creditWords(game.credits)}`}
            </KeyValue>
          );
        })}
      </DescriptionList>
      {level && (
        <p className="hv-review-total">
          <strong>{creditWords(sum("credits"), review.payer)}</strong>
          <span>
            Up to {plural(sum("clips"), "clip")}
            {sum("footageMinutes") > 0 &&
              ` · ${sum("footageMinutes")} min of video`}
          </span>
          {downloads > 0 && (
            <span>
              {plural(downloads, "LiveBarn block")} ({sum("downloadMinutes")}{" "}
              min)
            </span>
          )}
        </p>
      )}
    </Modal>
  );
}
