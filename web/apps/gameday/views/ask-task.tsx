import {
  ArrowUpDown,
  Check,
  MessageSquare,
  Phone,
  Plus,
  Send,
  UserPlus,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  Facts,
  Foot,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  ASK_AGAIN,
  ASK_ALL,
  ASK_AWAY,
  ASK_CLASH,
  ASK_CLOSED,
  ASK_MODE_LABEL,
  ASK_NOBODY,
  ASK_ORDER,
  ASK_REQUESTS_OFF,
  ASK_STOP,
  askBy,
  askedOf,
  dutyTold,
  midLine,
  NEXT_FIRST,
  POSITION_NAMES,
  SAID_NO,
  SAID_YES,
  SOMEONE_ELSE,
  SUB_ACCEPTED,
  SUB_ADD,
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
  subIn,
  willComeWords,
} from "../../../../src/copy";
import { SideLink } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { clock } from "../../../team/format";
import { Badge, Button } from "../../../ui";
import { firstName } from "../day/words";
import { useContact } from "../phone";
import { askingNow, whenWords } from "../sub-parts";
import type { AskedPerson, AskLine, Candidate } from "../sub-queue";
import { type Dress, fieldPaint, TeamField } from "./team-field";

export type AskMode = "all" | "order";
const SOURCE = {
  waitlist: SUB_WAITLIST,
  team: SUB_TEAM_LIST,
  server: SUB_SERVER_LIST,
} as const;

/** Who gets a message when the list is asked, in the button's own words. */
function askThem(people: readonly Candidate[]) {
  const count = people.length;
  if (!count) return "Ask";
  if (people.every((who) => who.source === "team"))
    return `Ask ${count} team ${count === 1 ? "sub" : "subs"}`;
  if (people.every((who) => who.source === "server"))
    return `Ask ${count} from the server list`;
  if (people.every((who) => who.source === "waitlist"))
    return `Ask ${count} from the waitlist`;
  return `Ask all ${count}`;
}
/** Who gets a message when only the free ones are asked. */
const askFree = (people: readonly Candidate[]) =>
  people.length === 1
    ? `Ask ${firstName(people[0]!.name)}`
    : `Ask ${people.length} free subs`;

type Props = {
  title: string;
  onClose: () => void;
  kind: "skater" | "goalie";
  position: string | null;
  /** How many are expected to come to the game, where that is said. */
  will?: number;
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
  /** The colors of the team, where they are known. */
  dress?: Dress;
  /** Who can be asked, first to last, and who wants no requests. */
  askable: readonly Candidate[];
  off: readonly Candidate[];
  /** Put on by hand for this ask. */
  added: ReadonlySet<string>;
  available: readonly Candidate[];
  numeral: Map<string, string>;
  asking: AskLine | null;
  accepted?: AskLine;
  /** The lineup with that person is out. */
  placed: boolean;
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
  /** Passes on what an asked person said outside the app. */
  said: (ask: AskLine, personId: string, reply: "accept" | "decline") => void;
  /** Whose answer may not be noted now: offline, or one is on its way. */
  unsaid: (personId: string) => boolean;
  /** What to do with somebody who said yes. */
  next: ReactNode;
  /** Changes that did not reach the server. */
  children: ReactNode;
};

/** Holds the line of the fact, so the title stands still when the time to ask by is read. */
export const NO_FACT = "\u00a0";

/** Ask for a sub: how, whom and in what order, and then how each answered. */
export function AskTask(props: Props) {
  const { accepted, asking, closed, until, mode, onClose } = props;
  const winner = accepted?.acceptedBy;
  const shown = accepted ?? asking;
  const { askable, off, available, dress } = props;
  const nobody = !shown && askable.length === 0;
  const frozen = props.busy || props.starting;
  const ask =
    props.will === undefined ? askBy(until) : willComeWords(props.will);
  const fact = closed || accepted || asking ? NO_FACT : ask;
  const foot = (
    <Foot className="gd-ask-foot">
      <AskFoot {...props} />
    </Foot>
  );
  const body = (
    <div className="gd-ask">
      {winner ? (
        <TeamField
          team={dress}
          line={
            props.placed
              ? subIn(firstName(winner.name), props.kind)
              : `${firstName(winner.name)} said yes`
          }
          who={{
            name: winner.name,
            number: winner.numeral || props.numeral.get(winner.personId),
          }}
        />
      ) : shown ? (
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
          {nobody && <TeamField team={dress} line={ASK_NOBODY} />}
          {askable.length > 0 && <Pool {...props} />}
          {!closed &&
            available.length > 0 &&
            available.length < askable.length &&
            // The server asks those who are free together, never in turn.
            (mode === "all" || available.length === 1) && (
              <Button wide disabled={frozen} onClick={() => props.start(true)}>
                {askFree(available)}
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
  return (
    <Task
      title={props.title}
      // One color from the first frame on, until somebody says yes.
      paint={winner ? fieldPaint(dress) : "trouble"}
      fact={fact}
      onClose={onClose}
      footer={foot}
    >
      {body}
    </Task>
  );
}

/** The plate of a person, after his turn when they are asked in order. */
const Lead = ({
  name,
  number,
  turn,
  off,
}: {
  name: string;
  number?: string;
  turn?: number;
  off?: boolean;
}) => (
  <span className="gd-ask-lead">
    {turn !== undefined && <b>{turn}</b>}
    <Plate
      name={name}
      number={number}
      size={36}
      state={off ? "out" : undefined}
    />
  </span>
);

/** Calls him, where the Captain may see the number. */
function RowCall({
  guild,
  team,
  who,
}: Pick<Props, "guild" | "team"> & {
  who: { personId: string; name: string };
}) {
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

const positionName = (position?: string | null) =>
  position &&
  ((POSITION_NAMES as Record<string, string>)[position] ?? position);

/** Why somebody is not asked. */
const restWords = (who: Candidate) => (who.out ? ASK_AWAY : ASK_REQUESTS_OFF);

/** Everyone by the list they stand on, in the order they are asked; those who are out or want no requests by themselves. */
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
      ? restWords(who)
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
      restWords(who)
    ) : (
      ordered &&
      !closed &&
      from < stops &&
      `until ${clock(Math.min(from + step, stops), zone)}`
    );
    return (
      <ListRow
        key={who.personId}
        item={who.personId}
        tour={tour && !quiet && at === 0 ? "gd-goalie-options" : undefined}
        data-off={quiet || undefined}
        lead={
          <Lead
            name={who.name}
            number={numeral.get(who.personId)}
            turn={ordered ? at + 1 : undefined}
            off={quiet}
          />
        }
        name={who.name}
        meta={[
          kind === "skater" && positionName(who.position),
          who.availableUntil &&
            available.includes(who) &&
            (kind === "skater" ? midLine : String)(
              subFree(whenWords(who.availableUntil, zone, now)),
            ),
        ]
          .filter(Boolean)
          .join(", ")}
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
    <Group key={from} name={quiet ? undefined : label} heading="h3">
      <RowList label={label} cells={{ lead: true, fact: true }}>
        {people.map((who, at) => row(who, from + at))}
      </RowList>
    </Group>
  ));
}

/** Who was asked and how each answered, who is up and next, and who was not asked. */
function Answers({
  ask,
  title,
  numeral,
  zone,
  now,
  guild,
  team,
  closed,
  said,
  unsaid,
}: Props & { ask: AskLine }) {
  const up = (who: { personId: string }) =>
    who.personId === ask.upPersonId && !!ask.current && ask.current.until > now;
  const answer = (who: AskedPerson) => {
    if (ask.acceptedBy?.personId === who.personId)
      return <Badge tone="success">{SUB_ACCEPTED}</Badge>;
    return up(who) ? SUB_UP_NOW : SUB_ANSWER[who.state];
  };
  /** Asked, without an answer, while the ask still takes one. */
  const open = (who: AskedPerson) =>
    !closed &&
    ask.state === "asking" &&
    (who.state === "asked" || who.state === "no-reply");
  const rows = [
    ...ask.askedPeople.map((who) => ({
      who,
      fact: answer(who) as ReactNode,
      meta: who.at ? whenWords(who.at, zone, now) : undefined,
      reply: open(who),
    })),
    ...ask.next.map((who, at) => ({
      who,
      fact: at === 0 ? SUB_NEXT : undefined,
      meta: undefined,
      reply: false,
    })),
    ...ask.skipped.map((who) => ({
      who,
      fact: SUB_SKIPPED,
      meta: undefined,
      reply: false,
    })),
  ];
  const replies = rows.some((row) => row.reply);
  return (
    <RowList label={title} cells={{ lead: true, fact: true, action: replies }}>
      {rows.map(({ who, fact, meta, reply }) => (
        <ListRow
          key={who.personId}
          item={who.personId}
          data-up={up(who) || undefined}
          lead={
            <Lead
              name={who.name}
              number={who.numeral || numeral.get(who.personId)}
            />
          }
          name={who.name}
          meta={[positionName(who.positions[0]), meta]
            .filter(Boolean)
            .join(", ")}
          fact={fact}
          action={
            reply && (
              <span className="gd-ask-reply">
                <RowCall guild={guild} team={team} who={who} />
                <Button
                  disabled={unsaid(who.personId)}
                  aria-label={`${SAID_YES}: ${who.name}`}
                  onClick={() => said(ask, who.personId, "accept")}
                >
                  <Check aria-hidden />
                  {SAID_YES}
                </Button>
                <Button
                  disabled={unsaid(who.personId)}
                  aria-label={`${SAID_NO}: ${who.name}`}
                  onClick={() => said(ask, who.personId, "decline")}
                >
                  <X aria-hidden />
                  {SAID_NO}
                </Button>
              </span>
            )
          }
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
  will,
  until,
  start,
  again,
  someoneElse,
  stop,
  next,
}: Props) {
  const other = someoneElse && (
    <Button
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
              text:
                stopping && navigator.onLine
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
  const said =
    starting && navigator.onLine
      ? SUB_NOT_SAVED
      : closed
        ? ASK_CLOSED
        : ended &&
          `${SUB_ASK_ENDED[ended.state as "stopped" | "ended"]}, ${midLine(askedOf(ended.asked, ended.of, kind, position))}`;
  if (askable.length === 0 && !starting)
    return (
      <>
        {said && <Facts items={[{ text: said }]} />}
        <SideLink
          className={buttonClass({
            variant: again && !closed ? "secondary" : "primary",
            size: "big",
            wide: true,
          })}
          side="subs/add"
          aria-haspopup="dialog"
        >
          <Plus aria-hidden />
          {SUB_ADD}
        </SideLink>
        <div className="gd-ask-two">
          {!closed && other}
          {!closed && again && (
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
      {said ? (
        <Facts items={[{ text: said }]} />
      ) : (
        askable.length > 0 && (
          <>
            {/* The head says who will come, so the time to ask by stands here,
                on a line of its own: beside the other fact it wraps. */}
            {will !== undefined && <Facts items={[{ text: askBy(until) }]} />}
            <Facts items={[{ icon: MessageSquare, text: dutyTold("They") }]} />
          </>
        )
      )}
      <Button
        variant="primary"
        size="big"
        wide
        disabled={closed || askable.length === 0 || busy || starting}
        onClick={() => start()}
      >
        <Send aria-hidden />
        {askThem(askable)}
      </Button>
    </>
  );
}
