import type { ReactNode } from "react";
import { RULES_ALL_TOPICS, RULES_TOPIC, ruleTopicName } from "../../src/copy";
import {
  groupRules,
  type RuleGroup,
  type RuleLink,
} from "../../src/team/rules/catalogue";
import type { RuleTopic } from "../../src/team/rules/seed/types";
import { SelectField } from "../ui";
import styles from "./rule-library.css?url";

export function RuleTopicFilter({
  topics,
  value,
  onChange,
}: {
  topics: readonly RuleTopic[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <SelectField
      label={RULES_TOPIC}
      value={value}
      options={[
        { value: "", label: RULES_ALL_TOPICS },
        ...topics.map((topic) => ({
          value: topic,
          label: ruleTopicName(topic),
        })),
      ]}
      onValueChange={onChange}
    />
  );
}

function BookLink({ book }: { book: RuleGroup }) {
  return (
    <a href={book.url} target="_blank" rel="noreferrer">
      {book.title}
    </a>
  );
}

/** Books share a federation heading. A player can open one topic or see every search result. */
export function RuleLibrary<
  T extends {
    key: string;
    rule_set_id: string;
    topic: RuleTopic;
    related?: RuleLink[];
  },
>({
  groups,
  entries,
  expanded = false,
  renderRule,
}: {
  groups: readonly RuleGroup[];
  entries: readonly T[];
  expanded?: boolean;
  renderRule: (entry: T) => ReactNode;
}) {
  return (
    <div className="rule-library">
      <link rel="stylesheet" href={styles} precedence="rules" />
      {groupRules(groups, entries).map(({ federation, books }) => {
        const single =
          books.length === 1 && books[0]?.book.title === federation
            ? books[0].book
            : null;
        return (
          <section key={federation}>
            <h2>{single ? <BookLink book={single} /> : federation}</h2>
            {books.map(({ book, topics }) => (
              <section className="rule-book" key={book.id}>
                {!single && (
                  <h3>
                    <BookLink book={book} />
                  </h3>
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
                          {renderRule(entry)}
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
