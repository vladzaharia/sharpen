import { Send } from "lucide-react";
import type { ReactNode } from "react";
import {
  Facts,
  Foot,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import {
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
  subUntil,
} from "../../../../src/copy";
import { Task } from "../../../shell/side";
import { clock } from "../../../team/format";
import { Badge, Button, Empty } from "../../../ui";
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
  pool: readonly Candidate[];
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
  stop: (ask: AskLine) => void;
  /** What to do with somebody who said yes. */
  next: ReactNode;
  /** Changes that did not reach the server. */
  children: ReactNode;
};

/** Ask for a sub: how, whom and in what order, and then how each answered. Beside the page, or as a page of its own. */
export function AskTask(props: Props) {
  const { accepted, asking, closed, until, pool, mode, onClose } = props;
  const shown = accepted ?? asking;
  const askable = pool.filter((who) => !who.off);
  const off = pool.filter((who) => who.off);
  const fact = closed || accepted ? undefined : `By ${until}`;
  const foot = (
    <Foot className="gd-ask-foot">
      <AskFoot {...props} askable={askable.length} />
    </Foot>
  );
  const body = (
    <div className="gd-ask">
      {shown ? (
        <Answers {...props} ask={shown} />
      ) : (
        <>
          {!closed && (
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
          {askable.length > 0 && (
            <Pool {...props} people={askable} label={props.title} />
          )}
          {off.length > 0 && (
            <Pool {...props} people={off} label={ASK_REQUESTS_OFF} />
          )}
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

function Pool({
  people,
  label,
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
}: Props & { people: readonly Candidate[]; label: string }) {
  const off = people.every((who) => who.off);
  const ordered = mode === "order" && !off;
  return (
    <RowList label={label} cells={{ lead: true, fact: true }}>
      {people.map((who, at) => {
        const from = now + step * at;
        const badge = who.clash && <Badge tone="warning">{ASK_CLASH}</Badge>;
        return (
          <ListRow
            key={who.personId}
            tour={tour && !off && at === 0 ? "gd-goalie-options" : undefined}
            data-off={off || undefined}
            lead={
              <Lead
                number={numeral.get(who.personId)}
                turn={ordered ? at + 1 : undefined}
                off={off}
              />
            }
            name={who.name}
            meta={[
              kind === "skater" && who.position,
              who.availableUntil && available.includes(who)
                ? subUntil(whenWords(who.availableUntil, zone, now))
                : SOURCE[who.source],
            ]
              .filter(Boolean)
              .join(" · ")}
            fact={
              badge ||
              (off
                ? ASK_REQUESTS_OFF
                : ordered && !closed && from < stops
                  ? `Until ${clock(Math.min(from + step, stops), zone)}`
                  : undefined)
            }
          />
        );
      })}
    </RowList>
  );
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
  mode,
  available,
  askable,
  kind,
  position,
  stops,
  zone,
  now,
  start,
  stop,
  next,
}: Props & { askable: number }) {
  if (accepted) return next;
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
  return (
    <>
      {said && <Facts items={[{ text: said }]} />}
      <Button
        variant="primary"
        size="big"
        wide
        disabled={closed || askable === 0 || busy || starting}
        onClick={() => start()}
      >
        <Send aria-hidden />
        {ASK_START}
      </Button>
      {mode === "all" &&
        !closed &&
        available.length > 0 &&
        available.length < askable && (
          <Button wide disabled={busy || starting} onClick={() => start(true)}>
            {askAvailable(available.length)}
          </Button>
        )}
    </>
  );
}
