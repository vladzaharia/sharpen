import type { UseQueryResult } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Poster } from "../../../packages/ui/src";
import { Button } from "../../../packages/ui/src/buttons";
import type { Paint } from "../../../packages/ui/src/paint";
import {
  RULEBOOK,
  RULES_ASK,
  RULES_SEARCH_FAILED,
  ruleTopicName,
  SIGNALS_TITLE,
} from "../../../src/copy";
import { ruleKey } from "../../../src/mobile/model";
import { searchRules } from "../../../src/team/rules/search";
import { RULE_TOPICS } from "../../../src/team/rules/seed/types";
import { ApiError } from "../../client";
import {
  Failed,
  refusal,
  useFailedPaint,
  useNoSignal,
} from "../../shell/failed";
import { Task } from "../../shell/side";
import { useLinkedEntries, type useRuleLink } from "../../team/rule-link";
import { Pending } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { type AskRules, useAskedRules } from "./ask";
import { frontFacts } from "./facts";
import { BookFrame, Nothing, useBeside } from "./frame";
import { FactPage, FactStrip } from "./front";
import {
  Books,
  Found,
  Nearby,
  type RuleBook,
  Topics,
  useRuleTo,
} from "./lists";
import { RulePage } from "./rule";
import { RefSignal } from "./signal";
import {
  SignalList,
  SignalsHead,
  signalsNamed,
  useHiddenNames,
} from "./signal-list";
import { RULE_SIGNALS } from "./signals";

/** The book a team plays under: one fact at a time, one search over it, by topic, and each rule on its own page. */
export function RulebookPage({
  link,
  read,
  data,
  online,
  back,
  onward,
  broken = "unread",
  Frame,
  ask,
}: {
  link: ReturnType<typeof useRuleLink>;
  read: Pick<
    UseQueryResult,
    "error" | "isPaused" | "isError" | "isFetchedAfterMount" | "refetch"
  >;
  data: RuleBook | undefined;
  online: boolean;
  /** The way back to the game it was opened from, where the header has none. */
  back?: ReactNode;
  /** Where the reader goes on while no book is on. */
  onward?: ReactNode;
  /** The app's own thing that broke, where the book could not be read. */
  broken?: "broke" | "unread";
  /** The page of the app it stands in. The same one at every render, or the search loses the keys. */
  Frame: ComponentType<{ paint: Paint; children: ReactNode }>;
  /** Searches by what the words mean, where the reader may. */
  ask?: AskRules;
}) {
  const pane = useBeside();
  const lost = useFailedPaint();
  const { target, clear, select, text, topic, signals, asked } = link;
  const field = useRef<HTMLInputElement>(null);
  const picker = usePageDetail("detail");
  const navigate = useNavigate();
  const to = useRuleTo();
  const [chosen, setChosen] = useState("");
  const names = useHiddenNames();
  // Opened on a rule by a shared link: only that waits for a fresh read.
  const [arrived] = useState(() => !!target);
  const noSignal = useNoSignal() || !online;
  const { answer, run } = useAskedRules(ask, text, topic, !!target);
  // "/" jumps to the search field, unless a field already has the keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const at = event.target as HTMLElement | null;
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        at?.closest("input, textarea, select, [contenteditable]")
      )
        return;
      event.preventDefault();
      field.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // Back at the list, the keys are on the rule it was left for.
  const left = useRef<string>(undefined);
  const linked = useLinkedEntries(data?.entries, target);
  const matching = useMemo(
    () => searchRules(data?.entries ?? [], target ? "" : text),
    [data, target, text],
  );
  const facts = useMemo(
    () =>
      data
        ? frontFacts(
            data.entries,
            data.facts?.claims,
            (id) => data.groups.find((one) => one.id === id)?.title,
          )
        : [],
    [data],
  );
  useEffect(() => {
    if (target) left.current = target;
    else if (left.current) {
      document
        .querySelector<HTMLElement>(`[data-rule="${left.current}"]`)
        ?.focus();
      // The fact stays the one shown after the next redraw too.
      const read = facts.find((fact) => ruleKey(fact.rule) === left.current);
      if (read) setChosen(read.name);
      left.current = undefined;
    }
  }, [target, facts]);
  const stand = { Frame, back };
  const failed = read.error || read.isPaused;
  // A shared rule is shown from a fresh read: the book may have changed. Without
  // a signal the loaded one opens.
  const unreachable =
    !online ||
    read.isPaused ||
    (read.isError && !(read.error instanceof ApiError));
  if (
    !data ||
    (arrived &&
      target &&
      !unreachable &&
      (!read.isFetchedAfterMount || read.isError))
  ) {
    // One quiet waiting state: there may be no book, so it names none.
    if (!failed) return <Pending page />;
    const { error } = read;
    if (error instanceof ApiError && error.status === 403)
      return (
        <BookFrame {...stand} view="none" paint="steel">
          <Nothing lines={["Members", "only"]} says={error.message} />
        </BookFrame>
      );
    return (
      <BookFrame {...stand} view="failed" paint={lost}>
        <Failed
          under
          scene={broken}
          what="the rulebook"
          error={error}
          retry={() => void read.refetch()}
        />
      </BookFrame>
    );
  }
  if (data.groups.length === 0)
    return (
      <BookFrame {...stand} view="none" paint="accent">
        <Nothing lines={["No rulebook yet"]}>{onward}</Nothing>
      </BookFrame>
    );
  const topics = RULE_TOPICS.filter((one) =>
    data.entries.some((rule) => rule.topic === one),
  );
  const typedFound = topic
    ? matching.filter((rule) => rule.topic === topic)
    : matching;
  // What was asked for stands where typing found nothing, in the server's order.
  const meant =
    !typedFound.length && answer?.state === "done"
      ? answer.keys.flatMap((key) => {
          const rule = data.entries.find((one) => ruleKey(one) === key);
          return rule && (!topic || rule.topic === topic) ? [rule] : [];
        })
      : [];
  const found = typedFound.length ? typedFound : meant;
  const [first] = found;
  const seek = {
    ref: field,
    text,
    change: (next: string) => select({ text: next }),
    enter: () => {
      if (first) void navigate(to(first));
      else if (!named.length && !signalling && !noSignal) void run();
    },
  };
  const choose = (next: string) => select({ topic: next });
  // Only a book that names the signals has their page.
  const signalled = data.entries.some(
    (rule) => rule.group === "usah" && RULE_SIGNALS[rule.key],
  );
  const signalling = signals && signalled;
  const named = signalled && !topic ? signalsNamed(text) : [];
  const list = (
    <Topics
      signals={signalled ? { open: signalling } : undefined}
      topics={topics}
      rules={
        matching.length
          ? matching
          : meant.length && !topic
            ? meant
            : data.entries
      }
      topic={topic}
      choose={choose}
    />
  );
  const index = (
    <>
      <h2 className="parts-rulebook__head">Topics</h2>
      {list}
      <Books data={data} />
    </>
  );
  // Not over a page that has the topics beside it.
  const picking = picker.value === "topics" && (target || !pane) && (
    <Task title="Topics" paint="accent" onClose={picker.close}>
      {list}
    </Task>
  );
  const shared = {
    ...stand,
    seek,
    topic: topic && ruleTopicName(topic),
    onTopics: () => picker.open("topics"),
  };
  if (target) {
    const rule = linked?.[0];
    return (
      <>
        {rule ? (
          <BookFrame
            {...shared}
            view="rule"
            paint="accent"
            here={clear}
            of={target}
            beside={{
              title: ruleTopicName(rule.topic),
              body: (
                <Nearby
                  rule={rule}
                  data={data}
                  many={pane ? undefined : 6}
                  choose={choose}
                />
              ),
            }}
          >
            <RulePage key={target} rule={rule} data={data} />
          </BookFrame>
        ) : (
          <BookFrame {...shared} view="none" paint="steel" here={clear}>
            <Nothing
              lines={["Not in", "the book"]}
              action={{ name: "All rules", act: clear }}
            />
          </BookFrame>
        )}
        {picking}
      </>
    );
  }
  const typed = !!text.trim();
  const clearSearch = () => {
    clear();
    field.current?.focus();
  };
  // Without a signal nothing failed: the button waits and the strip says why.
  const lostAsk =
    !found.length && answer?.state === "failed" && !noSignal
      ? answer
      : undefined;
  // Asked and answered, with nothing that fits: asking again says the same.
  const fitless = answer?.state === "done" && !found.length;
  const count = found.length === 1 ? "1 rule" : `${found.length} rules`;
  if (!typed && !topic && !signalling) {
    // The fact whose rule was just read is the one shown.
    const at = Math.max(
      0,
      facts.findIndex((fact) =>
        left.current
          ? ruleKey(fact.rule) === left.current
          : fact.name === chosen,
      ),
    );
    const fact = facts[at];
    return (
      <>
        <BookFrame
          {...shared}
          view={fact ? "book" : "topics"}
          paint="accent"
          of="book"
          beside={{ title: "Topics", body: index }}
          under={
            facts.length > 1 && (
              <FactStrip
                all={facts}
                at={at}
                go={(next) => setChosen(facts[next]?.name ?? "")}
                facts={data.facts}
              />
            )
          }
        >
          {fact ? (
            <FactPage fact={fact} facts={data.facts} />
          ) : (
            <div className="parts-rulebook__name">
              <Poster as="h2" lines={[RULEBOOK]} cap={0.14} />
              <RefSignal name="goal" decorative />
            </div>
          )}
        </BookFrame>
        {picking}
      </>
    );
  }
  return (
    <>
      <BookFrame
        {...shared}
        view="list"
        paint="accent"
        here={clear}
        of="book"
        beside={pane ? { title: "Topics", body: index } : undefined}
        under={
          !typed && signalling ? (
            <SignalList rules={data.entries} hidden={names.hidden} />
          ) : found.length || named.length ? (
            <>
              {named.length > 0 && (
                <SignalList rules={data.entries} only={named} />
              )}
              <Found
                key={`${topic}:${asked}`}
                groups={data.groups}
                rules={found}
                query={text}
              />
            </>
          ) : ask && typed ? (
            <Nothing plain says={lostAsk && refusal(lostAsk.error)}>
              <div className="parts-rulebook__acts">
                {lostAsk ? (
                  <Button
                    variant="primary"
                    size="big"
                    onClick={() => void run()}
                  >
                    Try again
                  </Button>
                ) : (
                  !fitless && (
                    <Button
                      variant="primary"
                      size="big"
                      working={answer?.state === "busy"}
                      disabled={noSignal}
                      onClick={() => void run()}
                    >
                      {RULES_ASK}
                    </Button>
                  )
                )}
                <Button size="big" onClick={clearSearch}>
                  Clear search
                </Button>
              </div>
            </Nothing>
          ) : (
            <Nothing
              plain
              action={{ name: "Clear search", act: clearSearch }}
            />
          )
        }
      >
        {!typed && signalling ? (
          <SignalsHead hidden={names.hidden} toggle={names.toggle} />
        ) : !typed ? (
          <Poster
            as="h2"
            lines={[ruleTopicName(topic)]}
            cap={0.1}
            width={0.94}
          />
        ) : (
          <Poster
            as="h2"
            lines={
              found.length
                ? [count]
                : named.length
                  ? [SIGNALS_TITLE]
                  : lostAsk
                    ? ["Couldn’t search", "the rules"]
                    : ["No rules", "found"]
            }
            cap={0.1}
            width={0.94}
          />
        )}
      </BookFrame>
      <p className="sr-only" role="status">
        {!typed && signalling
          ? SIGNALS_TITLE
          : lostAsk
            ? refusal(lostAsk.error) || RULES_SEARCH_FAILED
            : count}
      </p>
      {picking}
    </>
  );
}
