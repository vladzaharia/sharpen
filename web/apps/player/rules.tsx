import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { RULE_TOPICS } from "../../../src/team/rules/seed/types";
import { motionClass } from "../../brand";
import { RuleLibrary, RuleLookup } from "../../team/rule-library";
import { Button, Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { rulesQuery } from "./api";
import { PlayerApp } from "./app";
import { PlayerEmpty, PlayerLoading } from "./shared";

const TYPING_MS = 250;

/** Discord's /rules for the player: search the rulebook, closest titles first. */
export function RulesPage() {
  const { guild } = useWorkspace();
  const search = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const [topic, setTopic] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed.trim()), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const read = useQuery({
    ...rulesQuery(guild, asked),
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
  const entries = selected
    ? data?.entries.filter((entry) => entry.topic === selected)
    : data?.entries;
  return (
    <PlayerApp title="Rules">
      <RuleLookup
        inputRef={search}
        search={typed}
        onSearch={setTyped}
        topics={topics.length > 1 ? topics : undefined}
        topic={selected ?? ""}
        onTopic={setTopic}
      >
        {read.isPending ? (
          <PlayerLoading rows={5} hero={false} />
        ) : read.isError && !data ? (
          <Failure error={read.error} retry={() => void read.refetch()} />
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
          <div
            className={motionClass.enter}
            aria-busy={read.isPlaceholderData || read.isFetching}
          >
            <RuleLibrary
              groups={data.groups}
              entries={entries}
              expanded={!!asked || !!selected}
              entryClassName="player-rule"
            />
          </div>
        ) : null}
      </RuleLookup>
    </PlayerApp>
  );
}
