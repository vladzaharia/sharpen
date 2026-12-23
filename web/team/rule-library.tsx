import { Link, useSearch } from "@tanstack/react-router";
import type { ReactNode, Ref } from "react";
import {
  GAME_LEAGUE_DECIDES,
  RULES_ALL_TOPICS,
  RULES_EDITED,
  RULES_SEARCH,
  RULES_TOPIC,
  ruleTopicName,
} from "../../src/copy";
import { ruleKey } from "../../src/mobile/model";
import type { PlayerRule } from "../../src/player/views";
import { groupRules, type RuleGroup } from "../../src/team/rules/catalogue";
import type { RuleTopic } from "../../src/team/rules/seed/types";
import type { RuleView } from "../../src/team/rules/store";
import { Badge, Field, SelectField } from "../ui";
import styles from "./rule-library.css?url";

/** Players and Captains search the same way. */
export function RuleLookup({
  inputRef,
  search,
  onSearch,
  topics,
  topic,
  onTopic,
  children,
}: {
  inputRef?: Ref<HTMLInputElement>;
  search: string;
  onSearch: (value: string) => void;
  topics?: readonly RuleTopic[];
  topic: string;
  onTopic: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="rule-lookup">
      <link rel="stylesheet" href={styles} precedence="rules" />
      <div className="rule-layout">
        <div className="rule-filters">
          <Field label={RULES_SEARCH}>
            <input
              type="search"
              ref={inputRef}
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </Field>
          {topics && (
            <SelectField
              label={RULES_TOPIC}
              value={topic}
              options={[
                { value: "", label: RULES_ALL_TOPICS },
                ...topics.map((item) => ({
                  value: item,
                  label: ruleTopicName(item),
                })),
              ]}
              onValueChange={onTopic}
            />
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

type Rule = PlayerRule | RuleView;

/** The citation and league flags have different shapes on the player and staff reads. */
export function RuleText({
  rule,
  heading: Heading,
  source,
  className,
}: {
  rule: Rule;
  /** Left out where the title stands over the text already. */
  heading?: "h3" | "h4";
  /** The book and the number, over the text, where the page itself is a row. */
  source?: string;
  className?: string;
}) {
  const search = useSearch({ strict: false });
  const key = ruleKey(rule);
  const duplicate = rule.title === ruleTopicName(rule.topic);
  const decides =
    "leagueDecides" in rule ? rule.leagueDecides : rule.league_decides === 1;
  return (
    <article className={`rule-entry ${className ?? ""}`}>
      <div className="rule-text">
        {Heading && (
          <Heading className={duplicate ? "sr-only" : "rule-title"}>
            {duplicate || search.rule === key ? (
              rule.title
            ) : (
              <Link
                to="."
                search={{
                  ...search,
                  topic: undefined,
                  q: undefined,
                  rule: key,
                }}
                state={true}
                preload={false}
              >
                {rule.title}
              </Link>
            )}
          </Heading>
        )}
        {source && <p className="rule-source">{source}</p>}
        <p>{rule.body}</p>
        <div className="rule-source">
          {!source && (
            <a href={rule.url} target="_blank" rel="noreferrer">
              {"source" in rule ? rule.source : rule.citation}
            </a>
          )}
          {decides && <Badge>{GAME_LEAGUE_DECIDES}</Badge>}
          {"edited" in rule && rule.edited && <Badge>{RULES_EDITED}</Badge>}
        </div>
      </div>
    </article>
  );
}

function BookLink({ book }: { book: RuleGroup }) {
  return (
    <a href={book.url} target="_blank" rel="noreferrer">
      {book.title}
    </a>
  );
}

export function RuleLibrary<T extends Rule>({
  groups,
  entries,
  expanded = false,
  entryClassName,
}: {
  groups: readonly RuleGroup[];
  entries: readonly T[];
  expanded?: boolean;
  entryClassName?: string;
}) {
  return (
    <div className="rule-library">
      {groupRules(groups, entries).map(({ federation, books }) => {
        const single =
          books.length === 1 && books[0]?.book.title === federation
            ? books[0].book
            : null;
        return (
          <section key={federation}>
            {books.map(({ book, topics }) => (
              <section className="rule-book" key={book.id}>
                <h2>
                  <BookLink book={book} />
                </h2>
                {topics.map(({ topic, entries: rows }, index) => (
                  <details
                    className="rule-topic"
                    key={`${topic}-${expanded}`}
                    open={expanded || index === 0}
                  >
                    <summary>
                      {ruleTopicName(topic)} <span>{rows.length}</span>
                    </summary>
                    <ul>
                      {rows.map((entry) => (
                        <li key={entry.key}>
                          <RuleText
                            rule={entry}
                            className={entryClassName}
                            heading={single ? "h3" : "h4"}
                          />
                          {entry.related?.map((link) => (
                            <p
                              className="rule-local"
                              key={`${link.label}-${link.title}`}
                            >
                              {link.label} ·{" "}
                              <a
                                href={link.url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {link.title}
                              </a>
                            </p>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </section>
            ))}
          </section>
        );
      })}
    </div>
  );
}
