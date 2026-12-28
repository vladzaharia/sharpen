import { ExternalLink, LockKeyhole, Mail } from "lucide-react";
import { Children } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dayOfDate } from "../../src/core/game-clock";
import { hollowLabel } from "../../src/hollows";
import samples from "./discord-examples.json" with { type: "json" };
import plusSamples from "./discord-examples-plus.json" with { type: "json" };

type Message = {
  sent: string;
  accent?: number;
  hollow?: string;
  lines: string[];
  rows: { label: string; style: number; disabled?: boolean }[][];
};
const listed: Record<string, Message> = samples;
// Only the unlisted Hone+ pages may show these.
const unlisted: Record<string, Message> = { ...samples, ...plusSamples };

// The Guide displays only the small markdown subset used by our builders.
// React escapes player names and labels before the shared emoji pass.
function text(line: string) {
  return line
    .replace(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|December) (\d{1,2})\b/g,
      "$1\u00a0$2",
    )
    .replace(/\b(in|Locker room|Rink) (\d+)\b/g, "$1\u00a0$2")
    .replace(/(\{\{e:number_\d+\}\}) /g, "$1\u00a0")
    .replace(/ (\{\{e:rank_[ca]\}\})/g, "\u00a0$1")
    .split(
      /(\*\*[^*]+\*\*|@Ice Owls|@[\w]+|\{\{e:(?:number_\d+|rank_[ca])\}\})/g,
    )
    .map((part, index) => {
      const key = `${part}-${index}`;
      if (part.startsWith("**"))
        return <b key={key}>{text(part.slice(2, -2))}</b>;
      if (part.startsWith("@"))
        return (
          <span className="mention" key={key}>
            {part}
          </span>
        );
      const badge = /^\{\{e:(number_(\d+)|rank_[ca])\}\}$/.exec(part);
      if (badge)
        return (
          <span key={key}>
            {part}
            <span className="sr">
              {badge[2]
                ? `Number ${Number(badge[2])}`
                : badge[1] === "rank_c"
                  ? "Captain"
                  : "Alternate"}
            </span>
          </span>
        );
      return part;
    });
}

function Caption({ destination }: { destination: string }) {
  if (destination === "dm")
    return (
      <>
        <Mail size={17} aria-hidden />
        Direct message
      </>
    );
  if (destination === "captains")
    return (
      <>
        <LockKeyhole size={17} aria-hidden />
        Ice Owls, Captains
      </>
    );
  return (
    <>
      <span className="hash">#</span>
      {destination}
    </>
  );
}

const accents: Record<number, string> = {
  14388796: "amber",
  7634829: "grey",
  14242639: "err",
};
const buttons: Record<number, string> = {
  1: "blurple",
  3: "green",
  4: "red",
  5: "link",
};

function Preview({
  message,
  name,
  destination,
}: {
  message: Message;
  name: string;
  destination: string;
}) {
  const { sent, hollow, lines, rows, accent } = message;
  const start = lines.findIndex((line) => line.startsWith("#"));
  const body = Math.max(0, start);
  return (
    <figure className="dc example" data-message={name}>
      <figcaption className="dc-head">
        <Caption destination={destination} />
      </figcaption>
      <div className="dc-body">
        <div className="msg">
          <svg className="av" viewBox="0 0 64 64" aria-hidden="true">
            <use href="#bot" width="64" height="64" />
          </svg>
          <div className="mb">
            <p className="meta">
              <span className="name">Sharpen</span>
              <span className="app">APP</span>
              <span className="when">{sent}</span>
            </p>
            {lines.slice(0, body).map((line) => (
              <p key={line}>{text(line)}</p>
            ))}
            <div className={`card ${accents[accent ?? 0] ?? ""}`.trim()}>
              {hollow && (
                <img
                  className="dc-ring"
                  src={`/ring-icons/${hollow}.webp`}
                  alt={`${hollowLabel(hollow)} ring`}
                  width="60"
                  height="60"
                  loading="lazy"
                />
              )}
              {Children.map(lines.slice(body), (line) => (
                <p
                  className={
                    line.startsWith("#")
                      ? "title"
                      : line.startsWith("-#")
                        ? "when"
                        : undefined
                  }
                >
                  {text(line.replace(/^(?:#{1,3}|-#) /, ""))}
                </p>
              ))}
              {rows.map((row) => (
                <div
                  className="btns"
                  key={row.map((entry) => entry.label).join("-")}
                >
                  {row.map(({ label, style, disabled }) => (
                    <span
                      key={label}
                      className={`btn ${buttons[style] ?? ""}${disabled ? " disabled" : ""}`.trim()}
                    >
                      {text(label)}
                      {style === 5 && <ExternalLink size={15} aria-hidden />}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}

/** "12/10/2026 9:31 PM" above a message written by hand, as every other date. */
const sentTimes = (html: string) =>
  html.replace(
    /(<span class="when">)(\d+)\/(\d+)\/(\d{4}) (\d+:\d\d\s[AP]M)(?=<\/span>)/g,
    (_, open, month, day, year, time) => {
      const date = [year, month.padStart(2, "0"), day.padStart(2, "0")];
      return `${open}${dayOfDate(date.join("-"), null)}, ${time}`;
    },
  );

export function messageExamples(html: string, plus = false) {
  const messages = plus ? unlisted : listed;
  return sentTimes(html).replace(
    /\{\{post:([A-Za-z]+):([a-z-]+)\}\}/g,
    (_match, name: string, destination: string) => {
      const message = Object.hasOwn(messages, name)
        ? messages[name]
        : undefined;
      if (!message) throw new Error(`Missing Discord example ${name}`);
      return renderToStaticMarkup(
        <Preview message={message} name={name} destination={destination} />,
      );
    },
  );
}
