import { Link } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  Share2,
} from "lucide-react";
import { Fragment, type ReactNode, type Ref, useEffect, useRef } from "react";
import { Poster } from "../../../packages/ui/src";
import {
  GAME_LEAGUE_DECIDES,
  NEEDS_SIGNAL,
  RULES_EDITED,
} from "../../../src/copy";
import { useSharePage } from "../../apps/page-actions";
import { needsSignal } from "../../shell/account/phone";
import { useFrame } from "../../shell/frame";
import { RuleChart } from "./charts";
import { numberOf } from "./facts";
import { type Rule, type RuleBook, useRuleTo } from "./lists";
import { PlayCases, PlayRuler, RuleIce, usePlay } from "./play";
import { type PlayName, RULE_PLAYS } from "./plays";
import { RuleSignals } from "./signal";
import { RULE_SIGNALS, type SignalName } from "./signals";
import { PLAY_TITLES, titleLines } from "./words";

/** One rule: its play, its name or its number across the paint, its words large, and where it stands in the book. */
export function RulePage({ rule, data }: { rule: Rule; data: RuleBook }) {
  const play =
    rule.group === "usah" && !rule.edited ? RULE_PLAYS[rule.key] : undefined;
  const signals =
    rule.group === "usah" && !rule.edited ? RULE_SIGNALS[rule.key] : undefined;
  if (play)
    return (
      <Played
        rule={rule}
        data={data}
        name={play[0]}
        first={play[1]}
        signals={signals}
      />
    );
  if (signals)
    return (
      <Fragment key={rule.key}>
        <RuleSignals names={signals} />
        <Words rule={rule} data={data} signalled />
      </Fragment>
    );
  return <Words rule={rule} data={data} />;
}

function Played({
  rule,
  data,
  name,
  first,
  signals,
}: {
  rule: Rule;
  data: RuleBook;
  name: PlayName;
  first: number;
  signals?: SignalName[];
}) {
  const drill = usePlay(name, first);
  return (
    <>
      <RuleIce drill={drill} facts={data.facts} />
      <PlayRuler drill={drill} />
      <Words
        rule={rule}
        data={data}
        cases={
          <>
            <PlayCases drill={drill} />
            {signals && <RuleSignals key={rule.key} names={signals} small />}
          </>
        }
        played
      />
    </>
  );
}

function Words({
  rule,
  data,
  cases,
  played,
  signalled,
}: {
  rule: Rule;
  data: RuleBook;
  cases?: ReactNode;
  played?: boolean;
  signalled?: boolean;
}) {
  const { pane } = useFrame();
  const sharing = useSharePage();
  const heading = useRef<HTMLDivElement>(null);
  const { key } = rule;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another rule is read from its name.
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [key]);
  const book = data.groups.find((one) => one.id === rule.rule_set_id);
  const number = numberOf(rule, data.facts?.claims);
  // The link beside it says the page.
  const cited = rule.page
    ? rule.citation?.replace(/,?\s*(p\.|page)\s*\d+$/i, "")
    : rule.citation;
  return (
    <div
      className="parts-rulebook__rule"
      data-played={played || undefined}
      data-signalled={signalled || undefined}
    >
      <div ref={heading as Ref<HTMLDivElement>} tabIndex={-1}>
        <Poster
          as="h2"
          lede={number ? rule.title : book?.title}
          lines={
            number?.lines ??
            titleLines(
              (played && PLAY_TITLES[key]) || rule.title,
              pane ? 17 : 13,
            )
          }
          cap={number ? 0.3 : pane ? 0.18 : 0.17}
        />
        {number?.fine && <p className="parts-front__fine">{number.fine}</p>}
      </div>
      <Differs rule={rule} />
      {cases}
      <RuleChart rule={rule} facts={data.facts} />
      <p className="parts-rulebook__text">{rule.body}</p>
      {rule.decides && (
        <p className="parts-rulebook__decides">
          <Info aria-hidden />
          {GAME_LEAGUE_DECIDES}
        </p>
      )}
      <div className="parts-rulebook__foot">
        <p>
          {[book?.title, cited].filter(Boolean).join(", ")}
          {rule.edited && ` (${RULES_EDITED.toLowerCase()})`}
        </p>
        <div>
          <a
            href={rule.url}
            target="_blank"
            rel="noreferrer"
            onClick={needsSignal(NEEDS_SIGNAL)}
          >
            <ExternalLink aria-hidden />
            {rule.page ? `Page ${rule.page}` : "Rulebook"}
          </a>
          {sharing && (
            <button type="button" onClick={sharing.share}>
              <Share2 aria-hidden />
              Share rule
            </button>
          )}
        </div>
      </div>
      {sharing?.dialog}
    </div>
  );
}

/** The rules of the other book that say it another way. */
function Differs({ rule }: { rule: Rule }) {
  const to = useRuleTo();
  const [first, ...more] = rule.related ?? [];
  if (!first) return null;
  if (!more.length)
    return (
      <Link className="parts-rulebook__other" {...to(first)}>
        <span>
          {first.label}: {first.title}
        </span>
        <ChevronRight aria-hidden />
      </Link>
    );
  return (
    <details className="parts-play__others">
      <summary className="parts-rulebook__other">
        <span>
          {first.label}: {first.title}, {more.length} more
        </span>
        <ChevronDown aria-hidden />
      </summary>
      <ul>
        {[first, ...more].map((link) => (
          <li key={`${link.rule_set_id}:${link.key}`}>
            <Link {...to(link)}>{link.title}</Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
