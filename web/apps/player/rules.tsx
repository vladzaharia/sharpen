import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, Failure, Field, Panel } from "../../ui";
import { useWorkspace } from "../../workspace";
import { type PlayerRule, rulesQuery } from "./api";
import { PlayerApp } from "./app";
import { Fact, PlayerEmpty, PlayerLoading } from "./shared";
import "./css/rules.css";

const TYPING_MS = 250;

function RuleRow({ rule }: { rule: PlayerRule }) {
  return (
    <li className="player-rule">
      <p className="player-row__title">{rule.title}</p>
      <p className="player-rule__body">{rule.body}</p>
      <p className="player-facts">
        <Fact>
          <a href={rule.url} target="_blank" rel="noreferrer">
            {rule.source}
          </a>
        </Fact>
        {rule.leagueDecides ? <Fact>League decides</Fact> : null}
      </p>
    </li>
  );
}

/** Discord's /rules for the player: search the rulebook, closest titles first. */
export function RulesPage() {
  const { guild } = useWorkspace();
  const search = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed.trim()), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const read = useQuery({
    ...rulesQuery(guild, asked),
    placeholderData: keepPreviousData,
  });
  const data = read.data;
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
          {data?.rulebookUrl ? (
            <a
              className="button button--secondary"
              href={data.rulebookUrl}
              target="_blank"
              rel="noreferrer"
            >
              All rules
            </a>
          ) : null}
        </div>
        {read.isPending ? (
          <PlayerLoading rows={5} hero={false} />
        ) : read.isError && !data ? (
          <Failure error={read.error} retry={() => void read.refetch()} />
        ) : data && data.entries.length === 0 ? (
          <PlayerEmpty
            action={
              typed && !read.isPlaceholderData ? (
                <Button
                  onClick={() => {
                    setTyped("");
                    setAsked("");
                    search.current?.focus();
                  }}
                >
                  Clear search
                </Button>
              ) : undefined
            }
          >
            No rules found
          </PlayerEmpty>
        ) : data ? (
          <Panel className="player-rules__list">
            <ul className="player-rows" aria-busy={read.isPlaceholderData}>
              {data.entries.map((rule) => (
                <RuleRow key={rule.key} rule={rule} />
              ))}
            </ul>
          </Panel>
        ) : null}
      </div>
    </PlayerApp>
  );
}
