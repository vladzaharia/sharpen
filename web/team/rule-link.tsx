import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { ruleKey } from "../../src/mobile/model";
import { RULE_TOPICS } from "../../src/team/rules/seed/types";
import { Button } from "../ui";
import { useCurrentPage } from "../use-current-page";
import { usePageQuery } from "../use-page-search";

/** Search results carry only a digest. Reopen the matching entry in a fresh,
 * authorized copy of the currently enabled books. */
export function useRuleLink() {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const query = usePageQuery();
  const target =
    search.rule && /^[a-f0-9]{32}$/.test(search.rule) ? search.rule : undefined;
  const text = target ? "" : query.text;
  const topic = target
    ? ""
    : (RULE_TOPICS.find((t) => t === search.topic) ?? "");
  /** The page of the referee's signals stands where a topic would. */
  const signals = !target && search.topic === "signals";
  const set = search.set ?? "";
  function select(next: { text?: string; topic?: string; set?: string }) {
    if (!isCurrent()) return;
    if (next.text !== undefined) query.change(next.text);
    if (!target && next.topic === undefined && next.set === undefined) return;
    void navigate({
      to: ".",
      search: {
        ...search,
        rule: undefined,
        set: (next.set ?? set) || undefined,
        q: (next.text ?? text) || undefined,
        topic: (next.topic ?? (signals ? "signals" : topic)) || undefined,
      },
      // Preserve the private caller for the in-app return link.
      state: true,
      resetScroll: false,
    });
  }
  return {
    target,
    text,
    topic,
    signals,
    set,
    asked: target ? "" : query.value.trim(),
    select,
    clear: () => select({ text: "", topic: "" }),
  };
}

export function useLinkedEntries<T extends Parameters<typeof ruleKey>[0]>(
  entries: T[] | undefined,
  target?: string,
) {
  return useMemo(
    () => (target ? entries?.filter((e) => ruleKey(e) === target) : entries),
    [entries, target],
  );
}

export function AllRules({ clear }: { clear: () => void }) {
  return <Button onClick={clear}>All rules</Button>;
}
