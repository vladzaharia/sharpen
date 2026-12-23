import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Poster } from "../../../../packages/ui/src";
import { RULEBOOK, ruleTopicName } from "../../../../src/copy";
import { searchRules } from "../../../../src/team/rules/search";
import { ApiError, get } from "../../../client";
import { useFrame } from "../../../shell/frame";
import { Task } from "../../../shell/side";
import { useLinkedEntries, useRuleLink } from "../../../team/rule-link";
import { usePageDetail } from "../../../use-page-search";
import { useRulebookBack } from "../../rulebook-link";
import { retryRead } from "../data";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { BookFrame, Nothing, Sheet } from "../rulebook";
import {
  type Book,
  Books,
  Found,
  Nearby,
  Topics,
  useRuleTo,
} from "../rulebook-lists";
import { RulePage } from "../rulebook-rule";

export const title = RULEBOOK;

/** The book a team plays under: one search over it, by topic, and each rule on its own page. */
export default function Rules({ team, guild }: ViewProps) {
  const online = useOnline();
  const { pane } = useFrame();
  const { target, clear, select, text, topic, asked } = useRuleLink();
  const read = useQuery({
    queryKey: [...todayKey(guild), "rules", team.id],
    queryFn: ({ signal }) =>
      get<Book>("/api/gameday/rules", {
        guild,
        values: { team: team.id },
        signal,
      }),
    retry: retryRead,
    ...(target && { refetchOnMount: "always" as const }),
  });
  const field = useRef<HTMLInputElement>(null);
  const picker = usePageDetail("detail");
  const navigate = useNavigate();
  const to = useRuleTo();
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
  useEffect(() => {
    if (target) left.current = target;
    else if (left.current) {
      document
        .querySelector<HTMLElement>(`[data-rule="${left.current}"]`)
        ?.focus();
      left.current = undefined;
    }
  }, [target]);
  const linked = useLinkedEntries(read.data?.entries, target);
  const matching = useMemo(
    () => searchRules(read.data?.entries ?? [], target ? "" : text),
    [read.data, target, text],
  );
  const from = useRulebookBack(true, team.id);
  const back = from?.label && from.label !== "Settings" && (
    <Link
      to={from.to}
      params={from.params}
      search={from.search}
      replace={from.replace}
    >
      <ArrowLeft aria-hidden />
      {from.label === "game" ? "Game" : from.label}
    </Link>
  );
  const failed = read.error || read.isPaused;
  // A shared rule is shown from a fresh read alone: the book may have changed.
  if (
    !read.data ||
    (target && (!read.isFetchedAfterMount || read.isError || read.isPaused))
  ) {
    if (!failed)
      return (
        <BookFrame back={back} view="book" paint="accent">
          <Sheet />
          <div
            className="rally-rulebook__name"
            role="status"
            aria-label="Loading"
          >
            <Poster as="h2" lines={[RULEBOOK]} cap={0.14} />
          </div>
        </BookFrame>
      );
    const { error } = read;
    return (
      <BookFrame back={back} view="none" paint="steel">
        <Nothing
          lines={[RULEBOOK]}
          trouble={
            !online || !(error instanceof ApiError)
              ? "No signal."
              : error.status >= 500
                ? "Couldn’t load the rulebook."
                : error.message
          }
          action={{ name: "Try again", act: () => void read.refetch() }}
        />
      </BookFrame>
    );
  }
  const { data } = read;
  if (data.groups.length === 0)
    return (
      <BookFrame back={back} view="none" paint="steel">
        <Nothing
          lines={["No rulebook", "yet"]}
          says="An administrator turns one on."
        />
      </BookFrame>
    );
  const topics = data.topics.filter((one) =>
    data.entries.some((rule) => rule.topic === one),
  );
  const found = topic
    ? matching.filter((rule) => rule.topic === topic)
    : matching;
  const [first] = found;
  const seek = {
    ref: field,
    text,
    change: (next: string) => select({ text: next }),
    enter: () => {
      if (first) void navigate(to(first));
    },
  };
  const choose = (next: string) => select({ topic: next });
  const index = (
    <>
      {pane && <h2 className="rally-rulebook__head">Topics</h2>}
      <Topics
        topics={topics}
        rules={matching.length ? matching : data.entries}
        topic={topic}
        choose={choose}
      />
      <Books data={data} />
    </>
  );
  const picking = picker.value === "topics" && (
    <Task title="Topics" paint="steel" onClose={picker.close}>
      <Topics
        topics={topics}
        rules={matching.length ? matching : data.entries}
        topic={topic}
        choose={choose}
      />
    </Task>
  );
  const shared = {
    back,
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
  if (!typed && !topic)
    return (
      <>
        <BookFrame
          {...shared}
          view="book"
          paint="accent"
          of="book"
          beside={{ title: "Topics", body: index }}
        >
          <Sheet />
          <div className="rally-rulebook__name">
            <Poster as="h2" lines={[RULEBOOK]} cap={0.14} />
          </div>
        </BookFrame>
        {picking}
      </>
    );
  return (
    <>
      <BookFrame
        {...shared}
        view="list"
        paint={typed ? "black" : "accent"}
        here={clear}
        of="book"
        beside={pane ? { title: "Topics", body: index } : undefined}
        under={
          found.length ? (
            <Found
              key={`${topic}:${asked}`}
              groups={data.groups}
              rules={found}
              query={text}
            />
          ) : (
            <Nothing
              plain
              lines={["No rules", "found"]}
              action={{ name: "Clear search", act: clear }}
            />
          )
        }
      >
        {!typed && (
          <Poster
            as="h2"
            lines={[ruleTopicName(topic)]}
            cap={0.1}
            width={0.94}
          />
        )}
      </BookFrame>
      <p className="sr-only" role="status">
        {found.length === 1 ? "1 rule" : `${found.length} rules`}
      </p>
      {picking}
    </>
  );
}
