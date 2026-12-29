import {
  ArrowRight,
  Check,
  ChevronDown,
  Coins,
  Eye,
  MapPin,
  Play,
  Shirt,
  Upload,
  Users,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Band,
  Button,
  Cost,
  Foot,
  Group,
  InFlight,
  ListRow,
  Modal,
  Notice,
  Poster,
  RowList,
  Sweater,
} from "../../../../packages/ui/src";
import {
  ANALYZE,
  OPEN_ICE,
  UPLOAD_GOALIE_CLIP,
  YOUR_CREDITS,
} from "../../../../src/copy";
import { dayAndTime, length } from "../../../../src/core/game-clock";
import { gameSheet } from "../../../../src/core/rink-guides";
import { features } from "../../../../src/credits/catalog";
import { longSession } from "../../../../src/team/coaching/budget-pricing";
import {
  type IcePrint,
  type IceSession,
  iceHighlights,
  iceJumps,
} from "../../../../src/team/coaching/ice-api";
import { sampleTime } from "../../../../src/team/coaching/time";
import { useRinkBrowser } from "../../../rinks/browse";
import { eventVenue } from "../../../rinks/place";
import { Choose, CostSheet, type CostSheetProps } from "../cost-sheet";
import { FilmStill, plusPaint } from "../film";
import { PlusMark } from "../mark";
import { replayClock } from "../replay/clock";
import {
  approval,
  canStart,
  jerseyCloth,
  jerseyKey,
  jerseyName,
  jerseys,
  type Review,
  recording,
  type Standing,
  standing,
  went,
} from "./model";
import { IceSheet } from "./sheet";

const COACHING_SEEN =
  "Only you, your Captain and Alternates see your coaching.";
const PLAYER_SEEN =
  "Only the matched player, you and Alternates see that player’s coaching.";

type Details = {
  event: IceSession;
  busy: boolean;
  checking: boolean;
  staff?: boolean;
  /** The team everyone of which sees the recording. */
  club?: string;
  /** Credits of the one who would pay. */
  left?: number;
  /** Where the reader may say who pays. */
  payers?: CostSheetProps["payers"];
  /** Set when the answer was that someone has ordered it before. */
  already?: () => void;
  /** What the last press led to: a refusal, or the wait for it. */
  /** Opens the other sessions, where the list is not beside this one. */
  onName?: () => void;
  news?: ReactNode;
  analyze: () => void;
  camera: () => void;
  match: (print: IcePrint) => void;
  play: (print?: IcePrint, start?: number) => void;
};

/** How large the big line may stand, as a share of the screen's height. */
const caps: Record<Standing["state"], number> = {
  new: 0.15,
  starting: 0.23,
  reviewing: 0.24,
  held: 0.24,
  failed: 0.15,
  off: 0.2,
  goalie: 0.26,
  match: 0.24,
  done: 0.3,
  unclear: 0.24,
};

function Picture({
  event,
  state,
}: {
  event: IceSession;
  state: Standing["state"] | "already";
}) {
  const minutes = length(Math.round((event.endsAt - event.startsAt) / 60));
  const look = ["starting", "reviewing", "already"].includes(state)
    ? "read"
    : ["held", "failed", "off"].includes(state)
      ? "dim"
      : undefined;
  const at =
    iceHighlights(event)[0]?.example?.start ??
    jerseys(event).find((p) => p.mine)?.at ??
    jerseys(event)[0]?.at ??
    0;
  return (
    <div className="hone-ice__picture" data-look={look}>
      {event.replay ? (
        <FilmStill
          film={{ id: event.replay }}
          at={at}
          label="the session"
          draws
          bleed
        >
          {minutes}
        </FilmStill>
      ) : (
        <IceSheet>{minutes}</IceSheet>
      )}
    </div>
  );
}

/** The sweaters that were read in the film, on their rail. */
function Rail({
  prints,
  chosen,
  busy,
  label,
  choose,
}: {
  prints: IcePrint[];
  chosen?: IcePrint;
  busy: boolean;
  label: string;
  choose: (print: IcePrint) => void;
}) {
  return (
    <div className="hone-ice__rail">
      <fieldset
        disabled={busy}
        style={{ "--count": prints.length } as CSSProperties}
      >
        <legend className="sr-only">{label}</legend>
        {prints.map((print, index) => (
          <label
            key={jerseyKey(print)}
            data-taken={print.taken ? "" : undefined}
            style={{ "--i": index } as CSSProperties}
          >
            <input
              type="radio"
              name="jersey"
              value={jerseyKey(print)}
              checked={!!chosen && jerseyKey(chosen) === jerseyKey(print)}
              onChange={() => choose(print)}
            />
            <Sweater
              number={String(print.number)}
              colors={jerseyCloth(print)}
            />
            <b>{jerseyName(print)}</b>
            {print.taken && <small>Taken</small>}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/** The seconds of the film where this sweater was read. */
function Jumps({
  event,
  print,
  busy,
  play,
}: Pick<Details, "event" | "busy" | "play"> & { print: IcePrint }) {
  const { replay } = event;
  if (!replay) return null;
  return (
    <ul className="hone-ice__jumps" aria-label={jerseyName(print)}>
      {iceJumps(print, event.endsAt - event.startsAt).map((at, index) => (
        <li key={at} style={{ "--i": index } as CSSProperties}>
          <button
            type="button"
            disabled={busy}
            aria-label={`Watch ${replayClock(at)}`}
            onClick={() => play(print, at)}
          >
            <FilmStill film={{ id: replay }} at={at} draws follows>
              {replayClock(at)}
            </FilmStill>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Where({ event, busy }: Pick<Details, "event" | "busy">) {
  const browser = useRinkBrowser();
  const { venue: rink, surface } = event;
  const guide = eventVenue({ rink, surface });
  const sheet = guide && gameSheet(guide, rink, surface);
  return (
    <ListRow
      lead={<MapPin aria-hidden />}
      name={recording(event).rink}
      meta={guide && "Rink guide"}
      open={
        guide && (
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={() => browser.show(guide.id, sheet)}
          />
        )
      }
    />
  );
}

function Figures({ event, staff }: Pick<Details, "event" | "staff">) {
  const { reviewed, reviewedSeconds, observations, personal } = event;
  const figures = [
    ["Clips", reviewed],
    [
      "Reviewed",
      reviewedSeconds !== undefined && sampleTime(reviewedSeconds * 1000),
    ],
    ["Plays", observations],
    ["Yours", !staff && jerseys(event).some((p) => p.mine) && personal],
  ].filter(([, value]) => value !== undefined && value !== false);
  if (!figures.length) return null;
  return (
    <dl className="hone-ice__figures">
      {figures.map(([name, value]) => (
        <div key={String(name)}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const paidBy = ({ paid }: IceSession) =>
  paid === "team" ? "Team credits" : YOUR_CREDITS;

export function Session(props: Details) {
  const { event, busy, checking, staff, club, left, payers, already, news } =
    props;
  const now = Date.now() / 1000;
  const { kind } = recording(event);
  const stands = standing(event, staff);
  const state = already ? "already" : stands.state;
  const lines = already ? ["Already", "requested"] : stands.lines;
  const trouble = state === "held" || state === "failed";
  const requestable = !already && canStart(event);
  const name = props.onName ? (
    <button
      type="button"
      className="hone-ice__name"
      aria-haspopup="dialog"
      onClick={props.onName}
    >
      {kind}
      <ChevronDown aria-hidden />
    </button>
  ) : (
    kind
  );
  const priced = requestable && !event.long;
  const prints = already ? [] : jerseys(event);
  const mine = prints.find((p) => p.mine);
  const [choice, choose] = useState("");
  const [rail, open] = useState(false);
  const chosen = prints.find((p) => jerseyKey(p) === choice);
  const asks = state === "match";
  const shown = asks || rail;
  const matchable =
    !mine && !!event.version && prints.some((p) => !p.taken) && shown;
  const highlights = already ? [] : iceHighlights(event);
  const best = state === "done" ? highlights[0] : undefined;
  // Every row has its picture, or none has.
  const pictured = highlights.every((h) => h.example)
    ? event.replay
    : undefined;
  const attended = went(event, now);
  const price = features[event.kind === "drop-in" ? "dropIn" : "stickPuck"];

  const watch = event.replay && !already;
  // Under an answer the way to the film stands with it, not at the foot.
  const answered = state === "done" && !requestable;
  const film = (
    <>
      {event.goalieCamera && !already && (
        <Button
          variant={requestable || matchable || watch ? undefined : "primary"}
          disabled={busy}
          onClick={props.camera}
        >
          <Upload aria-hidden />
          {event.goalieCamera === "upload"
            ? UPLOAD_GOALIE_CLIP
            : "Goalie clips"}
        </Button>
      )}
      {watch && (
        <Button
          variant={matchable || requestable ? undefined : "primary"}
          disabled={busy}
          onClick={() => props.play()}
        >
          <Play aria-hidden />
          Watch replay
        </Button>
      )}
    </>
  );
  const sweaters = shown && (
    <>
      <Rail
        prints={prints}
        chosen={chosen ?? (asks ? undefined : mine)}
        busy={busy}
        label={mine || !matchable ? "Jersey to watch" : "Jersey"}
        choose={(print) => choose(jerseyKey(print))}
      />
      {chosen && !chosen.mine && (
        <div className="hone-ice__chosen">
          <p className="hone-ice__when">
            <b>{jerseyName(chosen)}</b>
          </p>
          <Jumps {...props} print={chosen} />
        </div>
      )}
    </>
  );
  return (
    <div className="hone-ice__poster" data-state={state}>
      {trouble ? (
        <div className="hone-ice__trouble">
          <h2>{name}</h2>
        </div>
      ) : (
        <Band paint={plusPaint} sign={<PlusMark />} name={name} heading="h2" />
      )}
      {!asks && <Picture event={event} state={state} />}
      <div className="hone-ice__body">
        <div className="hone-ice__state" key={lines.join()}>
          <Poster
            lede={best?.name}
            lines={
              best ? [best.example?.total ?? `Session ${lines[0]}`] : lines
            }
            cap={caps[stands.state]}
            width={best || lines.length > 1 ? 1 : 0.86}
          />
        </div>
        {mine && <Jumps {...props} print={mine} />}
        {answered && <div className="hone-ice__actions">{film}</div>}
        {asks && sweaters}
        <p className="hone-ice__when">
          <b>{dayAndTime(event.startsAt, now)}</b>
          {attended && (
            <span>
              <Check aria-hidden />
              {attended}
            </span>
          )}
        </p>
        {!already && event.partial && lines[0] !== "Partly" && (
          <p className="hone-ice__none">Partly reviewed</p>
        )}
        {!already && !!event.reviewed && (
          <Figures event={event} staff={staff} />
        )}
        {!asks && sweaters}
        {highlights.length > 0 && (
          <Group name="Session review">
            <RowList
              label="Session review"
              cells={{ lead: !!pictured, fact: true }}
            >
              {highlights.map(({ key, name, total, example }) => (
                <ListRow
                  key={key}
                  lead={
                    pictured && (
                      <FilmStill
                        film={{ id: pictured }}
                        at={example?.start ?? 0}
                        draws
                        follows
                      >
                        {replayClock(example?.start ?? 0)}
                      </FilmStill>
                    )
                  }
                  name={name}
                  meta={example ? total : undefined}
                  fact={
                    <>
                      <b>{example?.total ?? total}</b>
                      {example && (
                        <Play className="hone-ice__reviewed" aria-hidden />
                      )}
                    </>
                  }
                  open={
                    example && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Watch ${replayClock(example.start)}, ${name}`}
                        onClick={() =>
                          props.play(example.wearer, example.start)
                        }
                      />
                    )
                  }
                />
              ))}
            </RowList>
          </Group>
        )}
        {mine && (
          <Group name="My jersey">
            <div className="hone-ice__mine">
              <Sweater
                number={String(mine.number)}
                colors={jerseyCloth(mine)}
              />
              <div>
                <b>{jerseyName(mine)}</b>
                {event.personal !== undefined && (
                  <span>{`${event.personal} of your plays`}</span>
                )}
              </div>
              {event.version && (
                <Button
                  disabled={busy}
                  aria-haspopup="dialog"
                  onClick={() => props.match(mine)}
                >
                  Remove match
                </Button>
              )}
            </div>
          </Group>
        )}
        <RowList
          label="Session"
          cells={{ lead: true, fact: !!already, last: true }}
        >
          {!already && <Where event={event} busy={busy} />}
          {!asks && prints.length > (mine ? 1 : 0) && (
            <ListRow
              lead={<Shirt aria-hidden />}
              name={mine ? "Other jerseys" : "What you wore"}
              open={
                <button
                  type="button"
                  disabled={busy}
                  aria-expanded={rail}
                  onClick={() => open(!rail)}
                />
              }
            />
          )}
          {event.paid && event.status && (
            <ListRow lead={<Coins aria-hidden />} name={paidBy(event)} />
          )}
          {already && (
            <ListRow
              lead={<Coins aria-hidden />}
              name="No credits used"
              meta={
                payers &&
                (payers.value === "team" ? "Team credits" : YOUR_CREDITS)
              }
              fact={left !== undefined && <b>{left} left</b>}
            />
          )}
        </RowList>
        {event.replay &&
          event.prints &&
          !prints.length &&
          !already &&
          state !== "unclear" && (
            <p className="hone-ice__none">No clear jersey matches</p>
          )}
      </div>
      <Foot className="hone-ice__foot" data-priced={priced ? "" : undefined}>
        {news}
        {requestable && event.long && (
          <p className="hone-ice__none">{longSession}</p>
        )}
        {priced && (
          <ul className="hone-ice__seen">
            <li>
              <Users aria-hidden />
              Everyone on {club ?? "your team"} sees the recording and the
              shared review.
            </li>
            <li>
              <Eye aria-hidden />
              {staff ? PLAYER_SEEN : COACHING_SEEN}
            </li>
          </ul>
        )}
        {matchable && (
          <ul className="hone-ice__seen">
            <li>
              <Eye aria-hidden />
              {staff ? PLAYER_SEEN : COACHING_SEEN}
            </li>
          </ul>
        )}
        {priced && (
          <div className="hone-ice__fare">
            <Cost
              price={
                <>
                  {price.credits} <small>credits</small>
                </>
              }
              left={
                checking ? (
                  <InFlight>Checking video</InFlight>
                ) : (
                  !payers &&
                  left !== undefined &&
                  (left < price.credits ? (
                    `${left} left`
                  ) : (
                    <>
                      {left}
                      <ArrowRight aria-label="to" />
                      {left - price.credits} left
                    </>
                  ))
                )
              }
            />
            {payers && (
              <Choose
                payers={payers}
                cost={price.credits}
                spent
                disabled={busy}
              />
            )}
          </div>
        )}
        <div className="hone-ice__actions">
          {matchable && (
            <Button
              variant="primary"
              disabled={busy || !chosen || !!chosen.taken}
              aria-haspopup="dialog"
              onClick={() => chosen && !chosen.taken && props.match(chosen)}
            >
              Match my jersey
            </Button>
          )}
          {requestable && (
            <Button
              variant="primary"
              aria-haspopup="dialog"
              aria-label="Analyze session"
              disabled={busy || event.long}
              onClick={props.analyze}
            >
              {event.status ? "Analyze session again" : ANALYZE}
            </Button>
          )}
          {already && (
            <Button variant="primary" onClick={already}>
              Open session
            </Button>
          )}
          {!answered && film}
        </div>
      </Foot>
    </div>
  );
}

/** Nothing on the calendar was on the ice lately: a bare sheet and the way to one. */
export function NoSessions({ children }: { children: ReactNode }) {
  return (
    <div className="hone-ice__poster" data-state="none">
      <Band paint={plusPaint} sign={<PlusMark />} name={OPEN_ICE} />
      <div className="hone-ice__picture">
        <IceSheet />
      </div>
      <div className="hone-ice__body">
        <div className="hone-ice__state">
          <Poster as="h2" lines={["No recent", "sessions"]} cap={0.26} />
        </div>
      </div>
      <Foot className="hone-ice__foot">
        <div className="hone-ice__actions">{children}</div>
      </Foot>
    </div>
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
  const stale = !approval(review, current);
  const [expired, expire] = useState(false);
  useLayoutEffect(() => {
    if (stale) expire(true);
  }, [stale]);
  if (preview)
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
  const title = print?.mine ? "Remove this match?" : "Is this your jersey?";
  return (
    <Modal
      title={title}
      initialFocus={cancel}
      busy={busy}
      onClose={close}
      footer={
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
      }
    >
      {print && (
        <div className="hone-ice__confirm">
          <Sweater number={String(print.number)} colors={jerseyCloth(print)} />
          <strong>{jerseyName(print)}</strong>
        </div>
      )}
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
            ? `This session leaves your coaching. ${club?.name ?? "Your team"} keeps the replay.`
            : COACHING_SEEN}
        </p>
      ) : null}
    </Modal>
  );
}
