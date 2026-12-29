import { Play, Users } from "lucide-react";
import type { ReactNode } from "react";
import {
  Action,
  Block,
  Button,
  Climb,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import { REVIEWS } from "../../../../src/copy";
import { comparePlays } from "../../../../src/team/coaching/scrimmage-review";
import {
  type Scrimmage,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import { PageBack } from "../../../shell/back";
import { useTop } from "../../../shell/stage";
import { Styles } from "../../../shell/styles";
import { plural } from "../../../team/format";
import { clubDay } from "../club-zone";
import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import { CompareObservations } from "../observations";
import { useHonePages } from "../pages";
import prep from "../prep.css?url";
import { BareIce } from "../prep-rink";
import { replayClock } from "../replay/clock";
import { useOrigin } from "../return";
import { GamePicker } from "../review/personal";
import { TeamLesson } from "../team-lesson";
import { Dates, type FilmProps, Replays } from "./recordings";
import styles from "./recordings.css?url";
import type { Props } from "./types";

/** What the team's scrimmages show, one date at a time, with every other
 * date and recording under it. */
export function TeamFilm({
  props,
  title,
  head,
}: {
  props: Props;
  title: string;
  head?: ReactNode;
}) {
  const { data, staff, busy, filters, change, go, jump, onBack } = props;
  const pages = useHonePages();
  const ref = useOrigin(props.origin);
  useTop(plusPaint);
  const sessions = [...(data.scrimmages?.sessions ?? [])].sort(
    (a, b) => b.startsAt - a.startsAt,
  );
  const replays = [...(data.replays ?? [])].sort(
    (a, b) => b.startsAt - a.startsAt,
  );
  const session =
    sessions.find((s) => scrimmageKey(s.date) === filters.game) ?? sessions[0];
  const last = replays[0];
  return (
    <div className="hone-prep" ref={ref} tabIndex={-1}>
      <Styles href={prep} />
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-recordings" />
      )}
      <fieldset className="hone-prep__field" disabled={busy}>
        <PageBack onBack={onBack} disabled={busy} listed={pages?.fromHome} />
        <h1 className="sr-only">{title}</h1>
        {session ? (
          <TeamLesson
            key={session.date}
            session={session}
            guide={data.learning}
            name={title}
            fact={clubDay(session.startsAt)}
            head={head}
            busy={busy}
            whose={
              !staff && session.myNumber !== undefined ? "your" : undefined
            }
            games={
              sessions.length > 1 && (
                <GamePicker
                  games={sessions.map((s) => ({
                    id: scrimmageKey(s.date),
                    title: s.opponent,
                    at: s.startsAt,
                  }))}
                  game={scrimmageKey(session.date)}
                  change={(game) => change({ subject: "recordings", game })}
                />
              )
            }
            learn={(id) => go("focus", id)}
            watch={jump && ((item) => jump(item.jump, item.card.id))}
            replay={
              jump &&
              (() =>
                jump({ kind: "replay", id: scrimmageKey(session.date), at: 0 }))
            }
            actions={
              <Action
                sign={<Users />}
                disabled={busy}
                onClick={() => go("team", scrimmageKey(session.date))}
              >
                {REVIEWS}
              </Action>
            }
          />
        ) : (
          last && (
            <Block
              id="film"
              paint={plusPaint}
              shut={{
                sign: <PlusMark label="Hone+" />,
                name: title,
                fact: clubDay(last.startsAt),
              }}
            >
              {head && <div className="hone-prep__pick">{head}</div>}
              <BareIce
                lines={
                  last.kind === "scrimmage"
                    ? ["Scrimmage"]
                    : ["vs", last.opponent]
                }
              >
                <div className="hone-prep__duo">
                  <Button
                    variant="primary"
                    size="big"
                    disabled={busy}
                    onClick={() => go("replays", last.id)}
                  >
                    <Play aria-hidden /> Watch replay
                  </Button>
                </div>
              </BareIce>
            </Block>
          )
        )}
        <section className="hone-prep__list">
          {sessions.length > 0 && (
            <section className="hone-prep__clips">
              <Climb as="h2">
                {sessions.length === 1 ? "Scrimmage" : "Scrimmages"}
              </Climb>
              <Dates sessions={sessions} props={props} watch />
            </section>
          )}
          <Compare sessions={sessions} props={props} />
          <CompareObservations sessions={sessions} actions={props} />
          <Replays games={replays} busy={busy} go={go} />
        </section>
      </fieldset>
    </div>
  );
}

function Compare({
  sessions,
  props: { data, jump, busy },
}: {
  sessions: Scrimmage[];
  props: FilmProps;
}) {
  const comparison = jump && comparePlays(sessions, data.learning);
  return (
    comparison && (
      <section className="hone-prep__clips">
        <Climb as="h2">
          {comparison.focus}{" "}
          <small>{plural(comparison.matches.length, "scrimmage")}</small>
        </Climb>
        <RowList label={`Compare ${comparison.focus}`} cells={{ last: true }}>
          {comparison.matches.map(({ session, item: { jump: at, card } }) => (
            <ListRow
              key={card.id}
              item={card.id}
              name={`${clubDay(session.startsAt)}, ${replayClock(at.at)}`}
              meta={card.title}
              open={
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => jump(at, card.id)}
                />
              }
            />
          ))}
        </RowList>
      </section>
    )
  );
}
