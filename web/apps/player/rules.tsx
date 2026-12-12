import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { RULE_TOPICS } from "../../../src/team/rules/seed/types";
import { motionClass } from "../../brand";
import { RuleLibrary, RuleTopicFilter } from "../../team/rule-library";
import { Button, Failure, Field } from "../../ui";
import { useWorkspace } from "../../workspace";
import { type PlayerRule, rulesQuery } from "./api";
import { PlayerApp } from "./app";
import { Fact, PlayerEmpty, PlayerLoading } from "./shared";
import "./css/rules.css";

const TYPING_MS = 250;

function RuleRow({ rule }: { rule: PlayerRule }) {
  return (
    <article className="player-rule">
      <h4 className="player-row__title">{rule.title}</h4>
      <p className="player-rule__body">{rule.body}</p>
      <p className="player-facts">
        <Fact>
          <a href={rule.url} target="_blank" rel="noreferrer">
            {rule.source}
          </a>
        </Fact>
        {rule.leagueDecides ? <Fact>League decides</Fact> : null}
      </p>
    </article>
  );
}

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
      <div className="player-rules">
        <div className="player-rules__bar">
          <Field label="Search">
            <input
              ref={search}
              type="search"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
          {topics.length > 1 ? (
            <RuleTopicFilter
              topics={topics}
              value={selected ?? ""}
              onChange={setTopic}
            />
          ) : null}
        </div>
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
              renderRule={(rule) => <RuleRow rule={rule} />}
            />
          </div>
        ) : null}
      </div>
    </PlayerApp>
  );
}
