import { Bell, BellRing, ClipboardCheck } from "lucide-react";
import { MESSAGE_CHOICE, OPEN_IN_DISCORD } from "../../../src/copy";
import { Crest, emojiCrest } from "../../brand";
import { stamp } from "../../team/format";
import { toValues } from "../../team/messages";
import type { TeamData } from "./team-data";

const DAYS = [7, 6, 5, 4, 3, 2, 1, 0];
const MARKS = {
  card: { label: MESSAGE_CHOICE.openDays, Icon: ClipboardCheck },
  nudge: { label: MESSAGE_CHOICE.nudge, Icon: BellRing },
  reminder: { label: MESSAGE_CHOICE.gameday, Icon: Bell },
};
type Mark = keyof typeof MARKS;

/** What one team posts on a day before its game; 0 is game day. */
function marksOn(page: TeamData, day: number): Mark[] {
  const settings = page.messages?.settings;
  if (!settings) return [];
  const marks: Mark[] = [];
  if (Math.min(settings.open_days, 7) === day) marks.push("card");
  if (
    toValues(settings).nudge !== "off" &&
    Math.min(Math.floor(settings.nudge_minutes / 1440), 7) === day
  )
    marks.push("nudge");
  if (day === 0 && settings.gameday !== "off") marks.push("reminder");
  return marks;
}

/** Each team's posts on one week, so the teams can be compared. */
export function Lanes({
  pages,
  onPick,
}: {
  pages: TeamData[];
  onPick: (teamId: string) => void;
}) {
  const used = new Set(
    pages.flatMap((page) => DAYS.flatMap((day) => marksOn(page, day))),
  );
  return (
    <section
      className="office-messages__panel"
      aria-labelledby="office-messages-lanes"
    >
      <h2 id="office-messages-lanes">{MESSAGE_CHOICE.timedGroup}</h2>
      <div className="office-messages__cut">
        <div className="office-messages__scroll">
          <table className="office-messages__lanes">
            <thead>
              <tr>
                <th scope="col">Days</th>
                {DAYS.map((day) => (
                  <th scope="col" key={day}>
                    {day || "Game day"}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pages.map((page) => (
                <tr key={page.team.id}>
                  <th scope="row">
                    <button type="button" onClick={() => onPick(page.team.id)}>
                      <Crest
                        team={emojiCrest(page.team)}
                        size={24}
                        decorative
                      />
                      <span>{page.team.name}</span>
                    </button>
                  </th>
                  {DAYS.map((day) => (
                    <td key={day}>
                      {marksOn(page, day).map((mark) => {
                        const { label, Icon } = MARKS[mark];
                        return (
                          <span
                            className={`office-messages__mark is-${mark}`}
                            key={mark}
                          >
                            <Icon aria-hidden="true" />
                            <span className="sr-only">{label}</span>
                          </span>
                        );
                      })}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ul className="office-messages__legend" aria-hidden="true">
        {(Object.keys(MARKS) as Mark[])
          .filter((mark) => used.has(mark))
          .map((mark) => {
            const { label, Icon } = MARKS[mark];
            return (
              <li key={mark}>
                <span className={`office-messages__mark is-${mark}`}>
                  <Icon />
                </span>
                {label}
              </li>
            );
          })}
      </ul>
    </section>
  );
}

/** The posts of every team's next game, in the order they leave. */
export function GoesOut({ pages }: { pages: TeamData[] }) {
  const posts = pages
    .flatMap((page) =>
      (page.messages?.next?.times ?? []).flatMap((time) =>
        time.at === null ? [] : [{ ...time, at: time.at, page }],
      ),
    )
    .sort((a, b) => a.at - b.at);
  if (!posts.length) return null;
  return (
    <section
      className="office-messages__panel office-messages__out"
      aria-labelledby="office-messages-out"
    >
      <h2 id="office-messages-out">Goes out</h2>
      <ul className="office-messages__times">
        {posts.map(({ key, label, at, channelId, messageId, page }) => (
          <li key={`${page.team.id}:${key}`}>
            <Crest team={emojiCrest(page.team)} size={28} decorative />
            <span className="office-messages__post">
              <strong>
                {page.team.name}
                {page.messages?.next?.opponent
                  ? ` vs ${page.messages.next.opponent}`
                  : ""}
              </strong>
              <small>
                {label} · {messageId ? "Sent " : ""}
                {stamp(at, Date.now() / 1000, page.timeZone)}
              </small>
            </span>
            {page.guildId && channelId && messageId && (
              <a
                className="button"
                href={`https://discord.com/channels/${page.guildId}/${channelId}/${messageId}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`${OPEN_IN_DISCORD}: ${page.team.name}, ${label}`}
              >
                {OPEN_IN_DISCORD}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
