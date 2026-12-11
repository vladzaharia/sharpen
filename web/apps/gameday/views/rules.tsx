import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  GAME_LEAGUE_DECIDES,
  RULES_ALL_TOPICS,
  RULES_EDITED,
  RULES_NONE_FOUND,
  RULES_SEARCH,
  ruleTopicName,
} from "../../../../src/copy";
import type { rulesView } from "../../../../src/team/rules/api";
import { searchRules } from "../../../../src/team/rules/search";
import { ApiError, get } from "../../../client";
import { Segmented } from "../../../team/segmented";
import { Badge, Button, Empty, Pending } from "../../../ui";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure } from "../home";

export const title = "Rules";

type Read = ReturnType<typeof rulesView>;

/** The rules a team plays under: league rules first, then USA Hockey's; read from the last load when offline. */
export default function Rules({ guild }: ViewProps) {
  const online = useOnline();
  const read = useQuery({
    queryKey: [...todayKey(guild), "rules"],
    queryFn: ({ signal }) => get<Read>("/api/team/rules", { guild, signal }),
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
              ? new Error("You are offline.")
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
      <Segmented label="Topic" hideLabel>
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
              Clear
            </Button>
          }
        >
          {RULES_NONE_FOUND}
        </Empty>
      ) : (
        <section className="player-panel gd-panel">
          <ul className="gd-rule-rows">
            {found.map((rule) => (
              <li className="gd-rule" key={`${rule.group}:${rule.key}`}>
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
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
