import { Link, useSearch } from "@tanstack/react-router";
import {
  Accessibility,
  Ban,
  BookOpen,
  CircleDot,
  ClipboardList,
  Crown,
  ExternalLink,
  Flag,
  Footprints,
  Gavel,
  Hand,
  type LucideIcon,
  Mail,
  Map as MapIcon,
  Shield,
  Shirt,
  Slash,
  Swords,
  Timer,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { Group, ListRow, RowList } from "../../../packages/ui/src";
import { NEEDS_SIGNAL, ruleTopicName, SIGNALS_TITLE } from "../../../src/copy";
import { ruleKey } from "../../../src/mobile/model";
import type { RuleLink } from "../../../src/team/rules/catalogue";
import type { RuleFacts } from "../../../src/team/rules/facts";
import type { RuleTopic } from "../../../src/team/rules/seed/types";
import { plural } from "../../apps/player/shared";
import { needsSignal } from "../../shell/account/phone";
import { SIGNAL_COUNT } from "./signals";
import { markedParts, sentenceOf } from "./words";

/** A rule as either app reads it. */
export type Rule = {
  key: string;
  rule_set_id: string;
  topic: RuleTopic;
  title: string;
  body: string;
  group: "league" | "usah";
  citation: string;
  replaces?: string | null;
  page: number | null;
  url: string;
  edited: boolean;
  /** The league settles what is left. */
  decides: boolean;
  related?: RuleLink[];
};
export type RuleBook = {
  groups: { id: string; title: string; url: string }[];
  entries: Rule[];
  facts: RuleFacts | null | undefined;
};

const ICONS: Record<RuleTopic, LucideIcon> = {
  captains: Crown,
  eligibility: UserCheck,
  roster: Users,
  subs: UserPlus,
  game: Timer,
  penalties: Gavel,
  suspensions: Ban,
  forfeits: Flag,
  appeals: Mail,
  equipment: Footprints,
  conduct: Hand,
  rink: MapIcon,
  officials: ClipboardList,
  faceoffs: CircleDot,
  goaltending: Shield,
  checking: Swords,
  "stick-fouls": Slash,
  adaptive: Accessibility,
  reference: BookOpen,
};

/** A long book starts with this many. */
const FIRST = 40;

/** Up and down walk the rows of a list. */
export function walk(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step || event.altKey || event.metaKey || event.ctrlKey) return;
  const rows = [
    ...event.currentTarget.querySelectorAll<HTMLElement>("a, button"),
  ];
  const next = rows[rows.indexOf(document.activeElement as HTMLElement) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/** A rule's own address keeps who asked for the book. */
export function useRuleTo() {
  const search = useSearch({ strict: false });
  return (rule: Parameters<typeof ruleKey>[0]) => ({
    to: "." as const,
    search: {
      ...search,
      topic: undefined,
      q: undefined,
      detail: undefined,
      rule: ruleKey(rule),
    },
    state: true as const,
    preload: false as const,
  });
}

function Marked({ text, query }: { text: string; query: string }) {
  let at = 0;
  return markedParts(text, query).map((part) => {
    const key = at;
    at += part.text.length;
    return part.hit ? (
      <mark key={key}>{part.text}</mark>
    ) : (
      <span key={key}>{part.text}</span>
    );
  });
}

export const placeOf = (rule: Rule) =>
  rule.group === "usah"
    ? (rule.citation.split(", p.")[0] ?? rule.citation)
    : rule.page
      ? `Page ${rule.page}`
      : rule.citation;

/** Every rule found, under the book it stands in. */
export function Found({
  groups,
  rules,
  query,
}: {
  groups: RuleBook["groups"];
  rules: Rule[];
  query: string;
}) {
  const to = useRuleTo();
  const [all, setAll] = useState(false);
  let left = all ? rules.length : FIRST;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between links that work without them.
    <div className="parts-rulebook__found" onKeyDown={walk}>
      {groups.map((book) => {
        const own = rules.filter((rule) => rule.rule_set_id === book.id);
        const shown = own.slice(0, left);
        left -= shown.length;
        if (!shown.length) return null;
        return (
          <Group key={book.id} name={book.title} fact={own.length}>
            <ul className="parts-rulebook__rows">
              {shown.map((rule) => (
                <li key={ruleKey(rule)}>
                  <Link {...to(rule)} data-rule={ruleKey(rule)}>
                    <b>
                      <Marked text={rule.title} query={query} />
                    </b>
                    <small>
                      <i>{placeOf(rule)}</i>{" "}
                      <Marked
                        text={sentenceOf(rule.body, query)}
                        query={query}
                      />
                    </small>
                  </Link>
                </li>
              ))}
            </ul>
          </Group>
        );
      })}
      {!all && rules.length > FIRST && (
        <button
          type="button"
          className="button button--secondary parts-rulebook__all"
          onClick={() => setAll(true)}
        >
          Show all {rules.length}
        </button>
      )}
    </div>
  );
}

/** What the book is about, and how many of its rules fit what was typed. */
export function Topics({
  topics,
  rules,
  topic,
  choose,
  signals,
}: {
  topics: readonly RuleTopic[];
  rules: Rule[];
  topic: string;
  choose: (topic: string) => void;
  /** Given where the book has signals: whether their page is the one open. */
  signals?: { open: boolean };
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between buttons that work without them.
    <div className="parts-rulebook__topics" onKeyDown={walk}>
      <RowList label="Topics" cells={{ lead: true, fact: true }}>
        {signals && (
          <ListRow
            name={
              signals.open ? (
                <span className="parts-rulebook__open">{SIGNALS_TITLE}</span>
              ) : (
                SIGNALS_TITLE
              )
            }
            lead={<Shirt size={20} aria-hidden />}
            fact={SIGNAL_COUNT}
            open={
              <button
                type="button"
                aria-current={signals.open ? "true" : undefined}
                onClick={() => choose(signals.open ? "" : "signals")}
              />
            }
          />
        )}
        {topics.map((one) => {
          const Icon = ICONS[one];
          const count = rules.filter((rule) => rule.topic === one).length;
          return (
            <ListRow
              key={one}
              name={
                one === topic ? (
                  <span className="parts-rulebook__open">
                    {ruleTopicName(one)}
                  </span>
                ) : (
                  ruleTopicName(one)
                )
              }
              lead={<Icon size={20} aria-hidden />}
              fact={count}
              open={
                <button
                  type="button"
                  disabled={!count}
                  aria-current={one === topic ? "true" : undefined}
                  onClick={() => choose(one === topic ? "" : one)}
                />
              }
            />
          );
        })}
      </RowList>
    </div>
  );
}

export function Books({ data }: { data: RuleBook }) {
  return (
    <Group name={data.groups.length === 1 ? "Book" : "Books"}>
      <RowList label="Books" cells={{ last: true }}>
        {data.groups.map((book) => (
          <ListRow
            key={book.id}
            name={book.title}
            meta={plural(
              data.entries.filter((rule) => rule.rule_set_id === book.id)
                .length,
              "rule",
            )}
            fact={<ExternalLink size={18} aria-hidden />}
            open={
              <a
                href={book.url}
                target="_blank"
                rel="noreferrer"
                onClick={needsSignal(NEEDS_SIGNAL)}
              />
            }
          />
        ))}
      </RowList>
    </Group>
  );
}

/** The other rules on the same thing. */
export function Nearby({
  rule,
  data,
  many,
  choose,
}: {
  rule: Rule;
  data: RuleBook;
  /** How many before the rest of them. */
  many?: number;
  choose: (topic: string) => void;
}) {
  const to = useRuleTo();
  const all = data.entries.filter((one) => one.topic === rule.topic);
  const at = all.findIndex((one) => ruleKey(one) === ruleKey(rule));
  // Few stand around the open one, never only the first of the topic.
  const from = many ? Math.max(0, Math.min(at - 2, all.length - many)) : 0;
  const shown = many ? all.slice(from, from + many) : all;
  return (
    <Group name={ruleTopicName(rule.topic)} fact={all.length}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between links that work without them. */}
      <div onKeyDown={walk}>
        <ul className="parts-rulebook__near">
          {shown.map((one) => (
            <li key={ruleKey(one)}>
              <Link
                {...to(one)}
                aria-current={
                  ruleKey(one) === ruleKey(rule) ? "page" : undefined
                }
              >
                <b>{one.title}</b>
                {data.groups.length > 1 &&
                  (one.group === "league" || !!one.related?.length) && (
                    <small>
                      {one.group === "league" ? "League" : "League differs"}
                    </small>
                  )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {shown.length < all.length && (
        <button
          type="button"
          className="button button--secondary parts-rulebook__all"
          onClick={() => choose(rule.topic)}
        >
          All {all.length}
        </button>
      )}
    </Group>
  );
}
