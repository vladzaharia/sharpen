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

/** All roles search the same way. Front Office can also switch revisions. */
export function RuleLookup({
  inputRef,
  search,
  onSearch,
  topics,
  topic,
  onTopic,
  version,
  children,
}: {
  inputRef?: Ref<HTMLInputElement>;
  search: string;
  onSearch: (value: string) => void;
  topics?: readonly RuleTopic[];
  topic: string;
  onTopic: (value: string) => void;
  version?: ReactNode;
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
          {version}
        </div>
        {children}
      </div>
    </div>
  );
}

type Rule = PlayerRule | RuleView;

/** The citation and league flags have different shapes on the player and staff reads. */
function RuleText({
  rule,
  heading: Heading,
  className,
  action,
}: {
  rule: Rule;
  heading: "h3" | "h4";
  className?: string;
  action?: ReactNode;
}) {
  const search = useSearch({ strict: false });
  const key = ruleKey(rule);
  const duplicate = rule.title === ruleTopicName(rule.topic);
  const decides =
    "leagueDecides" in rule ? rule.leagueDecides : rule.league_decides === 1;
  return (
    <article className={`rule-entry ${className ?? ""}`}>
      <div className="rule-text">
        <Heading className={duplicate ? "sr-only" : "rule-title"}>
          {duplicate || search.rule === key ? (
            rule.title
          ) : (
            <Link
              to="."
              search={{ ...search, topic: undefined, q: undefined, rule: key }}
              state={true}
              preload={false}
            >
              {rule.title}
            </Link>
          )}
        </Heading>
        <p>{rule.body}</p>
        <div className="rule-source">
          <a href={rule.url} target="_blank" rel="noreferrer">
            {"source" in rule ? rule.source : rule.citation}
          </a>
          {decides && <Badge>{GAME_LEAGUE_DECIDES}</Badge>}
          {"edited" in rule && rule.edited && <Badge>{RULES_EDITED}</Badge>}
        </div>
      </div>
      {action}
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

/** Readers see the book title directly. Editors also see the federation and revision. */
export function RuleLibrary<T extends Rule>({
  groups,
  entries,
  expanded = false,
  entryClassName,
  renderAction,
  bookNote,
}: {
  groups: readonly RuleGroup[];
  entries: readonly T[];
  expanded?: boolean;
  entryClassName?: string;
  renderAction?: (entry: T) => ReactNode;
  bookNote?: (book: RuleGroup) => ReactNode;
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
            {bookNote && (
              <h2>{single ? <BookLink book={single} /> : federation}</h2>
            )}
            {books.map(({ book, topics }) => (
              <section className="rule-book" key={book.id}>
                {bookNote ? (
                  <div className="rule-heading">
                    {!single && (
                      <h3>
                        <BookLink book={book} />
                      </h3>
                    )}
                    {bookNote(book)}
                  </div>
                ) : (
                  <h2>
                    <BookLink book={book} />
                  </h2>
                )}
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
                            action={renderAction?.(entry)}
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
