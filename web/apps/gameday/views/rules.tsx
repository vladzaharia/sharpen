import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  GAME_LEAGUE_DECIDES,
  RULES_ALL_TOPICS,
  RULES_CLEAR,
  RULES_EDITED,
  RULES_NONE,
  RULES_NONE_FOUND,
  RULES_OFFLINE,
  RULES_SEARCH,
  RULES_TITLE,
  RULES_TOPIC,
  ruleTopicName,
} from "../../../../src/copy";
import type { rulesView } from "../../../../src/team/rules/api";
import { searchRules } from "../../../../src/team/rules/search";
import { ApiError, get } from "../../../client";
import { RuleLibrary } from "../../../team/rule-library";
import { Segmented } from "../../../team/segmented";
import { Badge, Button, Empty, Pending } from "../../../ui";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure } from "../home";

export const title = RULES_TITLE;

type Read = ReturnType<typeof rulesView>;

/** The rules a team plays under: league rules first, then USA Hockey's; read from the last load when offline. */
export default function Rules({ team, guild }: ViewProps) {
  const online = useOnline();
  const read = useQuery({
    queryKey: [...todayKey(guild), "rules", team.id],
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/rules", {
        guild,
        values: { team: team.id },
        signal,
      }),
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const [text, setText] = useState("");
  const [topic, setTopic] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // "/" jumps to the search field, unless a field already has the keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        target?.closest("input, textarea, select, [contenteditable]")
      )
        return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const entries = read.data?.entries;
  const found = useMemo(
    () =>
      searchRules(
        topic
          ? (entries ?? []).filter((e) => e.topic === topic)
          : (entries ?? []),
        text,
      ),
    [entries, text, topic],
  );
  if (!read.data) {
    if (read.error)
      return (
        <ListFailure
          error={
            !online || !(read.error instanceof ApiError)
              ? new Error(RULES_OFFLINE)
              : read.error
          }
          online={online}
          retry={() => void read.refetch()}
        />
      );
    return <Pending />;
  }
  const topics = read.data.topics.filter((one) =>
    read.data.entries.some((e) => e.topic === one),
  );
  if (read.data.groups.length === 0) return <Empty>{RULES_NONE}</Empty>;
  return (
    <div className="gd-rules">
      <input
        ref={search}
        type="search"
        aria-label={RULES_SEARCH}
        placeholder={RULES_SEARCH}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Segmented label={RULES_TOPIC} hideLabel>
        {[
          ["", RULES_ALL_TOPICS] as const,
          ...topics.map((one) => [one, ruleTopicName(one)] as const),
        ].map(([value, label]) => (
          <Button
            key={value}
            aria-pressed={topic === value}
            onClick={() => setTopic(value)}
          >
            {label}
          </Button>
        ))}
      </Segmented>
      {found.length === 0 ? (
        <Empty
          action={
            <Button
              onClick={() => {
                setText("");
                setTopic("");
              }}
            >
              {RULES_CLEAR}
            </Button>
          }
        >
          {RULES_NONE_FOUND}
        </Empty>
      ) : (
        <RuleLibrary
          groups={read.data.groups}
          entries={found}
          expanded={!!(text.trim() || topic)}
          renderRule={(rule) => (
            <article className="gd-rule">
              <div className="gd-rule-head">
                <strong>{rule.title}</strong>
                {rule.league_decides === 1 && (
                  <Badge>{GAME_LEAGUE_DECIDES}</Badge>
                )}
                {rule.edited && <Badge>{RULES_EDITED}</Badge>}
              </div>
              <p>{rule.body}</p>
              <a
                className="gd-rule-cite"
                href={rule.url}
                target="_blank"
                rel="noreferrer"
              >
                {rule.citation}
              </a>
            </article>
          )}
        />
      )}
    </div>
  );
}
