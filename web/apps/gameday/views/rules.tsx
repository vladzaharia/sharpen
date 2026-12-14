import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  RULES_CLEAR,
  RULES_NONE,
  RULES_NONE_FOUND,
  RULES_OFFLINE,
  RULES_TITLE,
} from "../../../../src/copy";
import type { rulesView } from "../../../../src/team/rules/api";
import { searchRules } from "../../../../src/team/rules/search";
import { ApiError, get } from "../../../client";
import { RuleLibrary, RuleLookup } from "../../../team/rule-library";
import { Button, Empty, Pending } from "../../../ui";
import {
  AllRules,
  useLinkedEntries,
  useRuleLink,
} from "../../device/rule-link";
import { retryRead } from "../data";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure } from "../home";

export const title = RULES_TITLE;

type Read = ReturnType<typeof rulesView>;

/** The rules a team plays under: league rules first, then USA Hockey's; read from the last load when offline. */
export default function Rules({ team, guild }: ViewProps) {
  const online = useOnline();
  const { target, clear } = useRuleLink();
  const read = useQuery({
    queryKey: [...todayKey(guild), "rules", team.id],
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/rules", {
        guild,
        values: { team: team.id },
        signal,
      }),
    retry: retryRead,
    ...(target && { refetchOnMount: "always" as const }),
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
  const entries = useLinkedEntries(read.data?.entries, target);
  const found = useMemo(
    () =>
      target
        ? (entries ?? [])
        : searchRules(
            topic
              ? (entries ?? []).filter((e) => e.topic === topic)
              : (entries ?? []),
            text,
          ),
    [entries, text, topic, target],
  );
  if (
    !read.data ||
    (target && (!read.isFetchedAfterMount || read.isError || read.isPaused))
  ) {
    if (read.error || read.isPaused)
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
    <RuleLookup
      inputRef={search}
      search={target ? "" : text}
      onSearch={(v) => {
        clear();
        setText(v);
      }}
      topics={topics}
      topic={target ? "" : topic}
      onTopic={(v) => {
        clear();
        setTopic(v);
      }}
    >
      {target && <AllRules clear={clear} />}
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
          expanded={!!(target || text.trim() || topic)}
          entryClassName="gd-rule"
        />
      )}
    </RuleLookup>
  );
}
