import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { RULEBOOK } from "../../../src/copy";
import { RULE_TOPICS } from "../../../src/team/rules/seed/types";
import { RuleLibrary, RuleLookup } from "../../team/rule-library";
import { AllRules, useLinkedEntries, useRuleLink } from "../../team/rule-link";
import { Button, Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { useRulebookBack } from "../rulebook-link";
import { rulesQuery } from "./api";
import { PlayerPage } from "./app";
import { PlayerEmpty, PlayerLoading } from "./shared";

/** Discord's /rules for the player: search the rulebook, closest titles first. */
export function RulesPage() {
  const { guild } = useWorkspace();
  const back = useRulebookBack(true);
  const { target, clear, select, text: typed, topic, asked } = useRuleLink();
  const search = useRef<HTMLInputElement>(null);
  const read = useQuery({
    ...rulesQuery(guild, target ? "" : asked),
    ...(target && { refetchOnMount: "always" as const }),
    placeholderData: keepPreviousData,
  });
  // Keep the full set of topics available as the search result narrows.
  const catalogue = useQuery({
    ...rulesQuery(guild, ""),
    enabled: !!asked && !target,
  });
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
    <PlayerPage title={RULEBOOK} sign="rules" back={back}>
      <RuleLookup
        inputRef={search}
        search={target ? "" : typed}
        onSearch={(text) => select({ text })}
        topics={topics.length > 1 ? topics : undefined}
        topic={target ? "" : (selected ?? "")}
        onTopic={(topic) => select({ topic })}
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
                    clear();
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
    </PlayerPage>
  );
}
