import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { RULEBOOK } from "../../../src/copy";
import { RULE_TOPICS } from "../../../src/team/rules/seed/types";
import { RuleLibrary, RuleLookup } from "../../team/rule-library";
import { Button, Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { AllRules, useLinkedEntries, useRuleLink } from "../device/rule-link";
import { useRulebookBack } from "../rulebook-link";
import { rulesQuery } from "./api";
import { PlayerApp } from "./app";
import { PlayerEmpty, PlayerLoading } from "./shared";

const TYPING_MS = 250;

/** Discord's /rules for the player: search the rulebook, closest titles first. */
export function RulesPage() {
  const { guild } = useWorkspace();
  const back = useRulebookBack(true);
  const { target, clear } = useRuleLink();
  const search = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const [topic, setTopic] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed.trim()), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const read = useQuery({
    ...rulesQuery(guild, target ? "" : asked),
    ...(target && { refetchOnMount: "always" as const }),
    placeholderData: keepPreviousData,
  });
  // Keep the full set of topics available as the search result narrows.
  const catalogue = useQuery({ ...rulesQuery(guild, ""), enabled: false });
  const available = new Set(
    catalogue.data?.entries.map((entry) => entry.topic),
  );
  const topics = RULE_TOPICS.filter((value) => available.has(value));
  const selected = topics.find((value) => value === topic);
  const data = read.data;
  const linked = useLinkedEntries(data?.entries, target);
  const entries =
    selected && !target
      ? linked?.filter((entry) => entry.topic === selected)
      : linked;
  return (
    <PlayerApp title={RULEBOOK} back={back}>
      <RuleLookup
        inputRef={search}
        search={target ? "" : typed}
        onSearch={(v) => {
          clear();
          setTyped(v);
        }}
        topics={topics.length > 1 ? topics : undefined}
        topic={target ? "" : (selected ?? "")}
        onTopic={(v) => {
          clear();
          setTopic(v);
        }}
      >
        {target && <AllRules clear={clear} />}
        {read.isPending ||
        (target &&
          !read.isFetchedAfterMount &&
          !read.isPaused &&
          !read.isError) ? (
          <PlayerLoading rows={5} hero={false} />
        ) : (read.isError && (!data || target)) || (target && read.isPaused) ? (
          <Failure
            error={read.error ?? new Error("Connect to open this rule.")}
            retry={() => void read.refetch()}
          />
        ) : entries?.length === 0 ? (
          <PlayerEmpty
            action={
              (typed || selected) && !read.isPlaceholderData ? (
                <Button
                  onClick={() => {
                    setTyped("");
                    setAsked("");
                    setTopic("");
                    search.current?.focus();
                  }}
                >
                  {selected ? "Clear filters" : "Clear search"}
                </Button>
              ) : undefined
            }
          >
            No rules found
          </PlayerEmpty>
        ) : data && entries ? (
          <div aria-busy={read.isPlaceholderData || read.isFetching}>
            <RuleLibrary
              groups={data.groups}
              entries={entries}
              expanded={!!target || !!asked || !!selected}
              entryClassName="player-rule"
            />
          </div>
        ) : null}
      </RuleLookup>
    </PlayerApp>
  );
}
