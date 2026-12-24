import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Empty,
  Field,
  InFlight,
  ListRow,
  Modal,
  Notice,
  RowList,
  SearchField,
} from "../../../../packages/ui/src";
import { ANALYZE, GOING, UPLOAD_GOALIE_CLIP } from "../../../../src/copy";
import {
  type IcePrint,
  type IceSession,
  iceHighlights,
  iceJumps,
} from "../../../../src/team/coaching/ice-api";
import { RinkPlace } from "../../../rinks/place";
import { plural } from "../../../team/format";
import { CostSheet, type CostSheetProps } from "../cost-sheet";
import { replayClock } from "../replay/clock";
import { outcome } from "../video/status";
import {
  approval,
  canStart,
  jerseyKey,
  jerseyName,
  jerseys,
  type Review,
  recording,
  reviewSummary,
} from "./model";

export function Sessions({
  events,
  selected,
  busy,
  select,
}: {
  events: IceSession[];
  selected?: string;
  busy: boolean;
  select: (id: string) => void;
}) {
  const [filter, search] = useState("");
  const [all, expand] = useState(false);
  const rows = useMemo(
    () =>
      events.map((event) => ({
        event,
        ...recording(event),
      })),
    [events],
  );
  const words = filter
    .trim()
    .toLowerCase()
    .split(/[\s&-]+/);
  const matches = rows.filter(({ label, event }) => {
    const text = (label + (event.replay ? " Replay" : "")).toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const visible = all ? matches : matches.slice(0, 24);
  return (
    <section className="hi-sessions">
      <div className="hi-line">
        <h2>Sessions</h2>
        {(events.length > 6 || filter) && (
          <SearchField
            label="Search sessions"
            hideLabel
            placeholder="Search sessions"
            value={filter}
            disabled={busy}
            onChange={(e) => search(e.currentTarget.value)}
          />
        )}
      </div>
      {matches.length ? (
        <RowList ordered label="Sessions">
          {visible.map(({ event, label, kind, time, rink }) => (
            <ListRow
              key={event.id}
              name={
                <span className="hi-line">
                  <span>{kind}</span>
                  {event.going && <span className="hi-going">{GOING}</span>}
                </span>
              }
              meta={
                <>
                  <span>{time}</span>
                  <span>{rink}</span>
                  {(event.replay || event.status) && (
                    <span className="hi-state">
                      {event.replay && "Replay"}
                      {event.status && outcome(event.status)}
                    </span>
                  )}
                </>
              }
              open={
                <button
                  type="button"
                  disabled={busy}
                  aria-label={label}
                  aria-current={event.id === selected || undefined}
                  onClick={() => select(event.id)}
                />
              }
            />
          ))}
        </RowList>
      ) : (
        <Empty
          action={<Button onClick={() => search("")}>Clear search</Button>}
        >
          No matching sessions.
        </Empty>
      )}
      {matches.length > visible.length && (
        <Button variant="quiet" disabled={busy} onClick={() => expand(true)}>
          Show all {matches.length} sessions
        </Button>
      )}
    </section>
  );
}

type Details = {
  event: IceSession;
  busy: boolean;
  checking: boolean;
  analyze: () => void;
  camera: () => void;
  match: (print: IcePrint) => void;
  play: (print?: IcePrint, start?: number) => void;
};

function Jersey({
  event,
  busy,
  match,
  play,
}: Omit<Details, "analyze" | "checking" | "camera">) {
  const prints = jerseys(event);
  const mine = prints.find((p) => p.mine);
  const [choice, choose] = useState("");
  if (!prints.length)
    return event.replay && event.prints ? (
      <Empty>No clear jersey matches.</Empty>
    ) : null;
  const selected = choice ? prints.find((p) => jerseyKey(p) === choice) : mine;
  const available = prints.some((p) => !p.taken);
  return (
    <section className="hi-jersey">
      {mine && (
        <>
          <div className="hi-line">
            <h3>My jersey · {jerseyName(mine)}</h3>
            {event.version && (
              <Button
                variant="quiet"
                disabled={busy}
                aria-haspopup="dialog"
                onClick={() => match(mine)}
              >
                Remove match
              </Button>
            )}
          </div>
          <p className="hi-info">
            {[
              mine.mine === "auto" && "Matched automatically",
              event.personal !== undefined &&
                plural(event.personal, "personal observation"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </>
      )}
      {(!mine || prints.length > 1) && (
        <Field label={mine || !available ? "Jersey to watch" : "Jersey"}>
          <select
            disabled={busy}
            value={selected ? jerseyKey(selected) : ""}
            onChange={(e) => choose(e.currentTarget.value)}
          >
            {!mine && <option value="">Choose</option>}
            {prints.map((p) => (
              <option key={jerseyKey(p)} value={jerseyKey(p)}>
                {jerseyName(p)}
                {p.taken ? " · Taken" : ""}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="hi-actions">
        {!mine && available && event.version && (
          <Button
            disabled={busy || !selected || !!selected.taken}
            aria-haspopup="dialog"
            onClick={() => selected && !selected.taken && match(selected)}
          >
            Match my jersey
          </Button>
        )}
        {selected &&
          event.replay &&
          iceJumps(selected, event.endsAt - event.startsAt).map((at) => (
            <Button
              key={at}
              variant="quiet"
              disabled={busy}
              onClick={() => play(selected, at)}
            >
              Watch {replayClock(at)}
            </Button>
          ))}
      </div>
    </section>
  );
}

const paidBy = ({ paid }: IceSession) =>
  paid === "team" ? "Team credits" : "Your credits";

export function Session(props: Details) {
  const { event, busy, checking, analyze, play } = props;
  const { kind, time, rink } = recording(event);
  const summary = reviewSummary(event);
  const requestable = canStart(event);
  const highlights = iceHighlights(event);
  return (
    <>
      <div className="hi-line">
        <h2>{kind}</h2>
        {checking ? (
          <InFlight>Checking video</InFlight>
        ) : (
          event.status && outcome(event.status)
        )}
      </div>
      <p>{time}</p>
      <p className="hi-info">
        {busy ? (
          rink
        ) : (
          <RinkPlace rink={event.venue} surface={event.surface}>
            {rink}
          </RinkPlace>
        )}
        {event.going && ` · ${GOING}`}
      </p>
      {summary && <p>{summary}</p>}
      {event.paid && event.status && <p className="hi-info">{paidBy(event)}</p>}
      {!requestable &&
        !event.replay &&
        !event.status &&
        !event.goalieCamera && <p className="hi-info">Analysis unavailable.</p>}
      <div className="hi-actions">
        {event.replay && (
          <Button variant="primary" disabled={busy} onClick={() => play()}>
            Watch replay
          </Button>
        )}
        {(requestable ||
          (!event.status && !event.replay && !event.goalieCamera)) && (
          <Button
            variant={event.replay ? "secondary" : "primary"}
            aria-haspopup="dialog"
            disabled={busy || !requestable}
            onClick={analyze}
          >
            Analyze session
          </Button>
        )}
        {event.goalieCamera && (
          <Button disabled={busy} onClick={props.camera}>
            {event.goalieCamera === "upload"
              ? UPLOAD_GOALIE_CLIP
              : "Goalie clips"}
          </Button>
        )}
      </div>
      {requestable && (
        <p className="hi-info">
          Your team can watch. Only you, your Captain and Alternates see your
          coaching.
        </p>
      )}
      <Jersey
        key={JSON.stringify([event.id, event.replay, event.version])}
        {...props}
      />
      {highlights.length > 0 && (
        <section className="hi-reads">
          <h3>Session review</h3>
          <ul>
            {highlights.map(({ key, name, total, example }) => (
              <li key={key} className="hi-line">
                <div>
                  <strong>{name}</strong>
                  <p className="hi-info">
                    {total}
                    {example && ` · ${example.total}`}
                  </p>
                </div>
                {example && (
                  <Button
                    disabled={busy}
                    aria-label={`Watch ${replayClock(example.start)} · ${name}`}
                    onClick={() => play(example.wearer, example.start)}
                  >
                    Watch {replayClock(example.start)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function Confirm({
  review,
  current,
  busy,
  close,
  submit,
  account,
  club,
  offline,
  credits,
  payers,
}: Pick<
  CostSheetProps,
  "account" | "club" | "offline" | "credits" | "payers"
> & {
  review: Review;
  current?: IceSession;
  busy: boolean;
  close: () => void;
  submit: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const { kind, time, rink } = recording(review.event);
  const preview = "preview" in review ? review.preview : undefined;
  const print = "print" in review ? review.print : undefined;
  const duplicate = preview?.duplicate;
  const stale = !duplicate && !approval(review, current);
  const [expired, expire] = useState(false);
  useLayoutEffect(() => {
    if (stale) expire(true);
  }, [stale]);
  if (preview && !duplicate)
    return (
      <CostSheet
        title={kind}
        fact={time}
        cost={preview.credits}
        payer={preview.payer}
        payers={payers}
        account={account}
        club={club}
        action={ANALYZE}
        busy={busy}
        offline={offline}
        // The team's page of credits says nothing about a person's own.
        credits={payers && preview.payer === "player" ? undefined : credits}
        refusal={
          stale || expired ? "Session changed. Open it again." : undefined
        }
        onConfirm={submit}
        onClose={close}
      />
    );
  const title = duplicate
    ? "Already requested"
    : print?.mine
      ? "Remove this match?"
      : "Is this your jersey?";
  return (
    <Modal
      title={title}
      initialFocus={cancel}
      busy={busy}
      onClose={close}
      footer={
        !duplicate && (
          <>
            <Button ref={cancel} onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant={print?.mine ? "danger" : "primary"}
              disabled={busy || stale || expired}
              onClick={submit}
            >
              {print?.mine ? "Remove" : "Match jersey"}
            </Button>
          </>
        )
      }
    >
      <strong>{print ? jerseyName(print) : kind}</strong>
      <p>
        {time}
        <br />
        {rink}
      </p>
      {stale || expired ? (
        <Notice tone="warning">Session changed. Open it again.</Notice>
      ) : print ? (
        <p>
          {print.mine
            ? "Remove this session from your personal coaching. The team keeps the replay."
            : "Only you, your captain and alternates can see your personal coaching."}
        </p>
      ) : null}
    </Modal>
  );
}
