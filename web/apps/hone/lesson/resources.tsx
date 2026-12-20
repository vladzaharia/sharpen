import { ArrowUpRight, Play } from "lucide-react";
import { memo, useId } from "react";
import { encode } from "uqr";
import { QRCode } from "../../../../packages/ui/src";
import { motion, variants } from "../../../../src/training/motion";
import {
  effortLabels,
  levels,
  type Rating,
} from "../../../../src/training/platform";
import { peopleRange, ratingFor } from "../../../../src/training/practice";
import {
  cueTime,
  type Resource,
  resources,
} from "../../../../src/training/resources";
import { stopPlayback } from "./playback";
import { LessonStyles } from "./styles";

type Setup = { idKey: string };
type Selection = { i: number; x?: Setup };

function knownDrill(i: number, key = `d${i}`) {
  return (
    Number.isInteger(i) &&
    Object.hasOwn(motion, `d${i}`) &&
    (key === `d${i}` ||
      (Object.hasOwn(variants, key) && Number(key.slice(1)) === i))
  );
}

// No embeds or thumbnails. Only the chosen link leaves the app.
function safeLink(link: Resource) {
  if (!URL.canParse(link.url)) return false;
  const url = new URL(link.url);
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (!link.video) return true;
  return (
    url.hostname === "www.youtube.com" &&
    url.pathname === "/watch" &&
    /^[a-zA-Z0-9_-]{11}$/.test(url.searchParams.get("v") ?? "") &&
    (!link.seconds ||
      (Number.isInteger(link.seconds) &&
        link.seconds > 0 &&
        url.searchParams.get("t") === `${link.seconds}s`))
  );
}

function linksFor({ i, x }: Selection) {
  if (!knownDrill(i, x?.idKey)) return [];
  return resources(i, x?.idKey).filter(safeLink);
}

const PrintCode = memo(function PrintCode({
  url,
  label,
}: {
  url: string;
  label: string;
}) {
  return (
    <QRCode
      label={label}
      size={84}
      matrix={encode(url, { border: 0, ecc: "M" }).data}
    />
  );
});

function Reference({ link, primary }: { link: Resource; primary?: boolean }) {
  const { url, topic, source, watch, video, seconds } = link;
  const cue = useId();
  return (
    <div className="hone-reference">
      {primary && <PrintCode url={url} label={topic} />}
      <a
        href={url}
        rel="noopener noreferrer"
        target="_blank"
        onClick={stopPlayback}
        aria-describedby={cue}
      >
        <span>
          <strong>{topic}</strong>
          <small>
            {video && "YouTube · "}
            {source}
          </small>
        </span>
        {video ? (
          <span className="hone-watch">
            <Play size={14} aria-hidden fill="currentColor" />
            {seconds && <span className="sr-only">Watch from </span>}
            {seconds ? cueTime(seconds) : "Watch"}
          </span>
        ) : (
          <ArrowUpRight aria-hidden size={17} />
        )}
      </a>
      <p id={cue}>{watch}</p>
    </div>
  );
}

export function VideoShortcut(selection: Selection) {
  const video = linksFor(selection).find((link) => link.video);
  if (!video) return null;
  const jump = video.seconds ? ` ${cueTime(video.seconds)}` : "";
  return (
    <a
      className="hone-shortcut"
      href={video.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Watch${jump} · ${video.topic} on YouTube`}
      onClick={stopPlayback}
    >
      <LessonStyles />
      Watch{jump}
      <ArrowUpRight size={16} aria-hidden />
    </a>
  );
}

export function References(selection: Selection) {
  const links = linksFor(selection);
  if (!links.length) return null;
  const [video, ...more] = links.filter((link) => link.video);
  return (
    <div className="hone-references">
      <LessonStyles />
      {video && <Reference link={video} primary />}
      {!!more.length && (
        <details key={video?.url}>
          <summary>
            {more.length === 1
              ? "Another demonstration"
              : "More demonstrations"}
          </summary>
          {more.map((link) => (
            <Reference key={link.url} link={link} />
          ))}
        </details>
      )}
      {links
        .filter((link) => !link.video)
        .map((link) => (
          <Reference key={link.url} link={link} primary />
        ))}
    </div>
  );
}

function Signal({
  name,
  labels,
  value,
}: {
  name: string;
  labels: readonly string[];
  value: Rating["intensity"];
}) {
  const text = labels[value];
  return (
    <span className="hone-stat" title={`${name} · ${text}`}>
      <span>{name}</span>
      <strong>
        <span
          className="hone-bars"
          role="img"
          aria-label={`${text}, ${value} of 3`}
          data-rank={value}
        >
          {[1, 2, 3].map((n) => (
            <i key={n} data-filled={n <= value || undefined} />
          ))}
        </span>
        <span aria-hidden>{text}</span>
      </strong>
    </span>
  );
}

export function DrillStats({
  i,
  x,
  detail = false,
}: {
  i: number;
  x: Setup;
  detail?: boolean;
}) {
  if (!knownDrill(i, x.idKey)) return null;
  return (
    <TrainingStats
      rating={ratingFor(x)}
      people={peopleRange(i)}
      detail={detail}
    />
  );
}

export function TrainingStats({
  rating: { intensity, difficulty },
  people,
  detail,
}: {
  rating: Rating;
  people?: string;
  detail?: boolean;
}) {
  return (
    <span className="hone-stats" data-detail={detail || undefined}>
      <LessonStyles />
      <span className="hone-ratings">
        <Signal name="Intensity" value={intensity} labels={effortLabels} />
        <Signal name="Difficulty" value={difficulty} labels={levels} />
        {people && (
          <span className="hone-stat">
            <span>People</span>
            <strong>{people}</strong>
          </span>
        )}
      </span>
    </span>
  );
}
