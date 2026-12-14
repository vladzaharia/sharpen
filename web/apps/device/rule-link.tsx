import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { ruleKey } from "../../../src/mobile/model";
import type { Search } from "../../router";
import { Button } from "../../ui";

/** Search results carry only a digest. Reopen the matching entry in a fresh,
 * authorized copy of the currently enabled books. */
export function useRuleLink() {
  const { rule } = useSearch({ strict: false });
  const navigate = useNavigate();
  const target =
    typeof rule === "string" && /^[a-f0-9]{32}$/.test(rule) ? rule : undefined;
  function clear() {
    if (!target) return;
    void navigate({
      to: ".",
      search: ({ rule: _, ...other }: Search) => other,
      replace: true,
      resetScroll: false,
    });
  }
  return { target, clear };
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
