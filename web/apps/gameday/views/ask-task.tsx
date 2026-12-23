import { ArrowUpDown, Phone, Send, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import {
  Facts,
  Foot,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  ASK_AGAIN,
  ASK_ALL,
  ASK_CLASH,
  ASK_CLOSED,
  ASK_MODE_LABEL,
  ASK_NOBODY,
  ASK_ORDER,
  ASK_REQUESTS_OFF,
  ASK_START,
  ASK_STOP,
  askAvailable,
  askedOf,
  NEXT_FIRST,
  SOMEONE_ELSE,
  SUB_ACCEPTED,
  SUB_ANSWER,
  SUB_ASK_ENDED,
  SUB_NEXT,
  SUB_NOT_SAVED,
  SUB_SERVER_LIST,
  SUB_SKIPPED,
  SUB_TEAM_LIST,
  SUB_UP_NOW,
  SUB_WAITLIST,
  subFree,
} from "../../../../src/copy";
import { Task } from "../../../shell/side";
import { clock } from "../../../team/format";
import { Badge, Button, Empty } from "../../../ui";
import { firstName } from "../day/words";
import { useContact } from "../phone";
import { askingNow, whenWords } from "../sub-parts";
import type { AskedPerson, AskLine, Candidate } from "../sub-queue";

export type AskMode = "all" | "order";
const SOURCE = {
  waitlist: SUB_WAITLIST,
  team: SUB_TEAM_LIST,
  server: SUB_SERVER_LIST,
} as const;

type Props = {
  title: string;
  /** Without it the task is a page of its own. */
  onClose?: () => void;
  kind: "skater" | "goalie";
  position: string | null;
  zone: string;
  now: number;
  /** One turn, the last moment to ask and its words. */
  step: number;
  stops: number;
  until: string;
  closed: boolean;
  mode: AskMode;
  setMode: (mode: AskMode) => void;
  guild: string;
  team: string;
  /** Who can be asked, first to last, and who wants no requests. */
  askable: readonly Candidate[];
  off: readonly Candidate[];
  /** Put on by hand for this ask. */
  added: ReadonlySet<string>;
  available: readonly Candidate[];
  numeral: Map<string, string>;
  asking: AskLine | null;
  accepted?: AskLine;
  ended: AskLine | null;
  starting: boolean;
  stopping: boolean;
  busy: boolean;
  /** Whether the tour may point at what is here. */
  tour: boolean;
  start: (availableOnly?: boolean) => void;
  /** Asks those who did not answer once more. */
  again?: () => void;
  /** The second in line before the first. */
  swap?: () => void;
  someoneElse?: () => void;
  stop: (ask: AskLine) => void;
  /** What to do with somebody who said yes. */
  next: ReactNode;
  /** Changes that did not reach the server. */
  children: ReactNode;
};

/** Holds the line of the fact, so the title stands still when the time to ask by is read. */
export const NO_FACT = "\u00a0";

/** Ask for a sub: how, whom and in what order, and then how each answered. Beside the page, or as a page of its own. */
export function AskTask(props: Props) {
  const { accepted, asking, closed, until, mode, onClose } = props;
  const shown = accepted ?? asking;
  const { askable, off, available } = props;
  const frozen = props.busy || props.starting;
  const fact = closed || accepted ? NO_FACT : `By ${until}`;
  const foot = (
    <Foot className="gd-ask-foot">
      <AskFoot {...props} />
    </Foot>
  );
  const body = (
    <div className="gd-ask">
      {shown ? (
        <Answers {...props} ask={shown} />
      ) : (
        <>
          {!closed && askable.length > 0 && (
            <div
              data-tour={
                props.tour
                  ? mode === "order"
                    ? "gd-goalie-order"
                    : "gd-goalie-mode"
                  : undefined
              }
            >
              <Slab<AskMode>
                label={ASK_MODE_LABEL}
                value={mode}
                options={[
                  { value: "order", label: ASK_ORDER },
                  { value: "all", label: ASK_ALL },
                ]}
                disabled={props.starting}
                onChange={props.setMode}
              />
            </div>
          )}
          {askable.length === 0 && <Empty>{ASK_NOBODY}</Empty>}
          {askable.length > 0 && <Pool {...props} />}
          {!closed &&
            available.length > 0 &&
            available.length < askable.length &&
            // The server asks those who are free together, never in turn.
            (mode === "all" || available.length === 1) && (
              <Button wide disabled={frozen} onClick={() => props.start(true)}>
                {askAvailable(available.length)}
              </Button>
            )}
          {!closed && askable.length > 0 && (
            <div className="gd-ask-two">
              {mode === "order" && askable.length > 1 && (
                <Button disabled={frozen} onClick={props.swap}>
                  <ArrowUpDown aria-hidden />
                  {NEXT_FIRST}
                </Button>
              )}
              {props.someoneElse && (
                <Button
                  disabled={frozen}
                  aria-haspopup="dialog"
                  onClick={props.someoneElse}
                >
                  <UserPlus aria-hidden />
                  {SOMEONE_ELSE}
                </Button>
              )}
            </div>
          )}
          {off.length > 0 && <Pool {...props} quiet />}
        </>
      )}
      {props.children}
    </div>
  );
  return onClose ? (
    <Task
      title={props.title}
      paint="trouble"
      fact={fact}
      onClose={onClose}
      footer={foot}
    >
      {body}
    </Task>
  ) : (
    <AskPage title={props.title} fact={fact} tour={props.tour}>
      {body}
      {foot}
    </AskPage>
  );
}

/** The same task as a page: the seat it is for, and until when it can be asked. */
export const AskPage = ({
  title,
  fact,
  tour,
  children,
}: {
  title: string;
  fact?: string;
  tour?: boolean;
  children: ReactNode;
}) => (
  <section className="gd-ask-page">
    <header>
      <h2 data-tour={tour ? "gd-goalie-gap" : undefined}>{title}</h2>
      {fact && <span>{fact}</span>}
    </header>
    {children}
  </section>
);

/** The plate of a person, after his turn when they are asked in order. */
const Lead = ({
  number,
  turn,
  off,
}: {
  number?: string;
  turn?: number;
  off?: boolean;
}) => (
  <span className="gd-ask-lead">
    {turn !== undefined && <b>{turn}</b>}
    <Plate number={number} size={36} state={off ? "out" : undefined} />
  </span>
);

/** Calls him, where the Captain may see the number. */
function RowCall({
  guild,
  team,
  who,
}: Pick<Props, "guild" | "team"> & { who: Candidate }) {
  const { contact } = useContact(guild, team, who.personId);
  if (!contact?.phone) return null;
  return (
    <a
      className={buttonClass({ variant: "quiet" })}
      href={`tel:${contact.phone}`}
      aria-label={`Call ${firstName(who.name)}`}
    >
      <Phone aria-hidden />
    </a>
  );
}

/** Everyone by the list they stand on, in the order they are asked; those who want no requests by themselves. */
function Pool({
  askable,
  off,
  added,
  guild,
  team,
  mode,
  closed,
  kind,
  available,
  numeral,
  zone,
  now,
  step,
  stops,
  tour,
  quiet = false,
}: Props & { quiet?: boolean }) {
  const runs: { label: string; from: number; people: Candidate[] }[] = [];
  for (const [at, who] of (quiet ? off : askable).entries()) {
    const label = quiet
      ? ASK_REQUESTS_OFF
      : added.has(who.personId)
        ? SOMEONE_ELSE
        : SOURCE[who.source];
    const last = runs.at(-1);
    if (last?.label === label) last.people.push(who);
    else runs.push({ label, from: at, people: [who] });
  }
  const row = (who: Candidate, at: number) => {
    const ordered = mode === "order" && !quiet;
    const from = now + step * at;
    const fact = who.clash ? (
      <Badge tone="warning">{ASK_CLASH}</Badge>
    ) : quiet ? (
      ASK_REQUESTS_OFF
    ) : (
      ordered &&
      !closed &&
      from < stops &&
      `until ${clock(Math.min(from + step, stops), zone).replace(/\s?[AP]M$/, "")}`
    );
    return (
      <ListRow
        key={who.personId}
        tour={tour && !quiet && at === 0 ? "gd-goalie-options" : undefined}
        data-off={quiet || undefined}
        lead={
          <Lead
            number={numeral.get(who.personId)}
            turn={ordered ? at + 1 : undefined}
            off={quiet}
          />
        }
        name={who.name}
        meta={[
          kind === "skater" && who.position,
          who.availableUntil &&
            available.includes(who) &&
            subFree(whenWords(who.availableUntil, zone, now)),
        ]
          .filter(Boolean)
          .join(" · ")}
        fact={
          <span className="gd-ask-fact">
            {fact}
            {!quiet && <RowCall guild={guild} team={team} who={who} />}
          </span>
        }
      />
    );
  };
  return runs.map(({ label, from, people }) => (
    <div key={from} className="gd-ask-list">
      {!quiet && <p aria-hidden>{label}</p>}
      <RowList label={label} cells={{ lead: true, fact: true }}>
        {people.map((who, at) => row(who, from + at))}
      </RowList>
    </div>
  ));
}

/** Who was asked and how each answered, who is up and next, and who was passed over. */
function Answers({ ask, title, numeral, zone, now }: Props & { ask: AskLine }) {
  const up = (who: { personId: string }) =>
    who.personId === ask.upPersonId && !!ask.current && ask.current.until > now;
  const said = (who: AskedPerson) => {
    if (ask.acceptedBy?.personId === who.personId)
      return (
        <span
          data-tour={ask.kind === "goalie" ? "gd-goalie-filled" : undefined}
        >
          <Badge tone="success">{SUB_ACCEPTED}</Badge>
        </span>
      );
    return up(who) ? SUB_UP_NOW : SUB_ANSWER[who.state];
  };
  const rows = [
    ...ask.askedPeople.map((who) => ({
      who,
      fact: said(who) as ReactNode,
      meta: who.at ? whenWords(who.at, zone, now) : undefined,
    })),
    ...ask.next.map((who, at) => ({
      who,
      fact: at === 0 ? SUB_NEXT : undefined,
      meta: undefined,
    })),
    ...ask.skipped.map((who) => ({ who, fact: SUB_SKIPPED, meta: undefined })),
  ];
  return (
    <RowList label={title} cells={{ lead: true, fact: true }}>
      {rows.map(({ who, fact, meta }) => (
        <ListRow
          key={who.personId}
          data-up={up(who) || undefined}
          lead={<Lead number={who.numeral || numeral.get(who.personId)} />}
          name={who.name}
          meta={[who.positions[0], meta].filter(Boolean).join(" · ")}
          fact={fact}
        />
      ))}
    </RowList>
  );
}

function AskFoot({
  accepted,
  asking,
  ended,
  closed,
  starting,
  stopping,
  busy,
  askable,
  kind,
  position,
  stops,
  zone,
  now,
  start,
  again,
  someoneElse,
  stop,
  next,
}: Props) {
  const other = someoneElse && (
    <Button
      variant={accepted || again ? undefined : "primary"}
      size="big"
      wide
      disabled={closed || busy}
      aria-haspopup="dialog"
      onClick={someoneElse}
    >
      <UserPlus aria-hidden />
      {SOMEONE_ELSE}
    </Button>
  );
  if (accepted)
    return (
      <>
        {next}
        {!closed && other}
      </>
    );
  if (asking)
    return (
      <>
        <Facts
          items={[
            { text: askingNow(asking, stops, zone, now) },
            {
              text: stopping
                ? SUB_NOT_SAVED
                : askedOf(asking.asked, asking.of, kind, position),
            },
          ]}
        />
        <Button
          size="big"
          wide
          disabled={stopping}
          onClick={() => stop(asking)}
        >
          {ASK_STOP}
        </Button>
      </>
    );
  const said = starting
    ? SUB_NOT_SAVED
    : closed
      ? ASK_CLOSED
      : ended &&
        `${SUB_ASK_ENDED[ended.state as "stopped" | "ended"]} · ${askedOf(ended.asked, ended.of, kind, position)}`;
  if (askable.length === 0 && !closed && !starting && other)
    return (
      <>
        {said && <Facts items={[{ text: said }]} />}
        <div className="gd-ask-two">
          {other}
          {again && (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={busy}
              onClick={again}
            >
              {ASK_AGAIN}
            </Button>
          )}
        </div>
      </>
    );
  return (
    <>
      {said && <Facts items={[{ text: said }]} />}
      <Button
        variant="primary"
        size="big"
        wide
        disabled={closed || askable.length === 0 || busy || starting}
        onClick={() => start()}
      >
        <Send aria-hidden />
        {ASK_START}
      </Button>
    </>
  );
}
