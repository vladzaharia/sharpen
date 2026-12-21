import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  GAME_LEAGUE_DECIDES,
  RULES_CLEAR,
  RULES_EDIT,
  RULES_FAILED,
  RULES_FIELD_CITATION,
  RULES_FIELD_PAGE,
  RULES_FIELD_TEXT,
  RULES_FIELD_TITLE,
  RULES_FILE_CHANGED,
  RULES_NEW_VERSION,
  RULES_NONE,
  RULES_NONE_FOUND,
  RULES_OPEN_FILE,
  RULES_PUBLISH,
  RULES_PUBLISHED,
  RULES_RESTORE,
  RULES_RESTORED,
  RULES_SAVE,
  RULES_SAVED,
  RULES_TITLE,
  RULES_VERSION,
  RULES_VERSION_ADDED,
  rulesCopyLabel,
  rulesPublishTitle,
  rulesVersionLabel,
} from "../../src/copy";
import type { rulesView } from "../../src/team/rules/api";
import { searchRules } from "../../src/team/rules/search";
import type { RuleView } from "../../src/team/rules/store";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  Modal,
  Notice,
  PageHeading,
  SelectField,
  toast,
} from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { RuleLibrary, RuleLookup } from "./rule-library";
import { AllRules, useLinkedEntries, useRuleLink } from "./rule-link";
import { useScheduleWrite } from "./schedule";

type View = ReturnType<typeof rulesView> & { csrf: string; guildId: string };

const message = (error: unknown) =>
  error instanceof Error ? error.message : RULES_FAILED;

type Selection = {
  target?: string;
  set: string;
  opening?: string;
  text: string;
  topic: string;
};

export function RulesPage() {
  const { guild, manager, administrator } = useWorkspace();
  if (!manager) return <Empty>Rules unavailable.</Empty>;
  return <RulesDirectory key={`${guild}:${administrator}`} guild={guild} />;
}

function RulesDirectory({ guild }: { guild: string }) {
  const { administrator } = useWorkspace();
  const { text, topic, target, set, select: choose } = useRuleLink();
  // Only the action that created a draft can open its editor.
  const [opening, setOpening] = useState<string>();
  function select(update: Partial<Selection>) {
    if ("opening" in update) setOpening(update.opening);
    if (
      update.text !== undefined ||
      update.set !== undefined ||
      update.topic !== undefined
    )
      choose(update);
  }
  const selection = { text, topic, target, set, opening };
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-rules", set, administrator],
    queryFn: ({ signal }) =>
      get<View>("/api/team/rules", {
        guild,
        values: set ? { set } : {},
        signal,
      }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  return (
    <QueryContent
      query={query}
      accessAction={
        set && query.error instanceof ApiError && query.error.status === 404 ? (
          <Button onClick={() => select({ set: "", opening: undefined })}>
            Current rules
          </Button>
        ) : undefined
      }
    >
      {(data) => {
        if (
          data.guildId !== guild ||
          (set && data.league?.id !== set) ||
          (!administrator && data.canEdit) ||
          (!data.canEdit && data.league?.state === "draft")
        )
          return (
            <QueryFailure
              error={new Error("Rules unavailable.")}
              retry={() => void query.refetch()}
            />
          );
        return (
          <Rules key={set} data={data} selection={selection} select={select} />
        );
      }}
    </QueryContent>
  );
}

function Rules({
  data,
  selection,
  select,
}: {
  data: View;
  selection: Selection;
  select: (update: Partial<Selection>) => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useScheduleWrite(guild, data.csrf, "team-rules");
  const { set, text, topic, opening, target } = selection;
  const linked = useLinkedEntries(data.entries, target);
  const [editing, setEditing] = useState<RuleView | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [publishing, setPublishing] = useState<View["league"]>(null);
  const found = useMemo(
    () =>
      searchRules(
        topic ? data.entries.filter((e) => e.topic === topic) : (linked ?? []),
        text,
      ),
    [data.entries, linked, text, topic],
  );
  const draft =
    data.canEdit && data.league?.state === "draft" ? data.league : null;
  const published =
    data.canEdit && data.league?.state === "published" ? data.league : null;
  useEffect(() => {
    if (!opening || draft?.id !== set) return;
    const rule = data.entries.find(
      (e) => e.rule_set_id === draft.id && e.key === opening,
    );
    select({ opening: undefined });
    if (rule) setEditing(rule);
  }, [opening, draft, data.entries, select, set]);
  const leagueSets = data.sets.filter((one) => one.authority === "league");
  const chooseVersion =
    leagueSets.length > 1 || (!data.league && leagueSets.length > 0);
  const send = (
    payload: object,
    done: string,
    after?: (created?: string) => void,
  ) => {
    if (!data.canEdit || write.isPending) return;
    write.mutate(payload, {
      onSuccess: (saved) => {
        toast(done);
        after?.((saved as { setId?: string }).setId);
      },
      onError: (error) => {
        if (!editing && !publishing) toast(message(error), "error");
      },
    });
  };
  const finishEditing = () => {
    setEditing(null);
    setRestoring(false);
  };
  const fieldError = (name: string) =>
    write.error instanceof ApiError && write.error.field === name
      ? write.error.message
      : null;
  const startVersion = (key?: string) => {
    if (!published) return;
    const label = published.revision_label.slice(
      0,
      40 - rulesCopyLabel("").length,
    );
    send(
      {
        action: "rule-set-copy",
        setId: published.id,
        revisionLabel: rulesCopyLabel(label),
      },
      RULES_VERSION_ADDED,
      (created) => {
        if (created) select({ set: created, opening: key });
      },
    );
  };
  return (
    <div className="office-rules">
      <PageHeading title={RULES_TITLE}>
        {published && (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => startVersion()}
          >
            {RULES_NEW_VERSION}
          </Button>
        )}
        {draft && (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => {
              write.reset();
              setPublishing(draft);
            }}
          >
            {RULES_PUBLISH}
          </Button>
        )}
      </PageHeading>
      <div className="stack">
        {data.canEdit && data.fileChanged && (
          <Notice tone="warning">
            {RULES_FILE_CHANGED}.{" "}
            {data.league?.source_url && (
              <a href={data.league.source_url} target="_blank" rel="noreferrer">
                {RULES_OPEN_FILE}
              </a>
            )}
          </Notice>
        )}
        {data.groups.length === 0 && !chooseVersion ? (
          <Empty
            action={
              data.canEdit && (
                <Link
                  className="button"
                  to="/settings/$section"
                  params={{ section: "teams" }}
                  search={scopedSearch(search, guild, { part: "rulebooks" })}
                >
                  Rulebooks
                </Link>
              )
            }
          >
            {RULES_NONE}
          </Empty>
        ) : (
          <RuleLookup
            search={text}
            onSearch={(text) => select({ text })}
            topics={data.topics}
            topic={topic}
            onTopic={(topic) => select({ topic })}
            version={
              chooseVersion && (
                <SelectField
                  label={RULES_VERSION}
                  empty="Choose a version"
                  value={set || data.league?.id || ""}
                  options={leagueSets.map((one) => ({
                    value: one.id,
                    label: rulesVersionLabel(
                      one.title,
                      one.revision_label,
                      one.state === "draft",
                    ),
                  }))}
                  disabled={write.isPending}
                  onValueChange={(set) => select({ set, opening: undefined })}
                />
              )
            }
          >
            {target && (
              <AllRules clear={() => select({ text: "", topic: "" })} />
            )}
            {data.groups.length === 0 ? (
              <Empty>{RULES_NONE}</Empty>
            ) : found.length === 0 ? (
              <Empty
                action={
                  <Button
                    onClick={() => {
                      select({ text: "", topic: "" });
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
                groups={data.groups}
                entries={found}
                bookNote={(book) =>
                  !chooseVersion &&
                  data.league?.id === book.id && (
                    <span className="rule-revision">
                      {data.league.revision_label}
                      {draft && <Badge>Draft</Badge>}
                    </span>
                  )
                }
                expanded={!!(target || text.trim() || topic)}
                renderAction={(rule) =>
                  (draft || published) &&
                  rule.rule_set_id === data.league?.id && (
                    <Button
                      aria-label={`${RULES_EDIT} ${rule.title}`}
                      disabled={write.isPending}
                      onClick={() => {
                        write.reset();
                        if (draft) setEditing(rule);
                        else startVersion(rule.key);
                      }}
                    >
                      {RULES_EDIT}
                    </Button>
                  )
                }
              />
            )}
          </RuleLookup>
        )}
      </div>
      {editing && draft?.id === editing.rule_set_id && (
        <Modal
          title={editing.title}
          onClose={finishEditing}
          busy={write.isPending}
          footer={
            <>
              {editing.edited &&
              editing.seed_title !== null &&
              editing.seed_body !== null ? (
                <Button
                  variant="quiet"
                  className="is-danger"
                  disabled={write.isPending}
                  onClick={() => {
                    write.reset();
                    setRestoring(true);
                  }}
                >
                  {RULES_RESTORE}
                </Button>
              ) : (
                <Button onClick={finishEditing} disabled={write.isPending}>
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                form="edit-rule"
                variant="primary"
                disabled={write.isPending}
              >
                {RULES_SAVE}
              </Button>
            </>
          }
        >
          <Form
            id="edit-rule"
            className="stack"
            onChange={() => {
              if (write.error) write.reset();
            }}
            onSubmit={(event) => {
              event.preventDefault();
              if (restoring || write.isPending) return;
              const form = new FormData(event.currentTarget);
              const field = (name: string) => String(form.get(name) ?? "");
              send(
                {
                  action: "rule-entry-save",
                  setId: editing.rule_set_id,
                  key: editing.key,
                  title: field("title").trim(),
                  body: field("body").trim(),
                  citation: field("citation").trim(),
                  page: Number(field("page")),
                  leagueDecides: form.get("leagueDecides") === "on",
                  expectedVersion: editing.version,
                },
                RULES_SAVED,
                finishEditing,
              );
            }}
          >
            <Field label={RULES_FIELD_TITLE} error={fieldError("title")}>
              <input
                name="title"
                disabled={write.isPending}
                required
                maxLength={60}
                defaultValue={editing.title}
              />
            </Field>
            <Field label={RULES_FIELD_TEXT} error={fieldError("body")}>
              <textarea
                name="body"
                disabled={write.isPending}
                required
                rows={4}
                maxLength={300}
                defaultValue={editing.body}
              />
            </Field>
            <div className="rule-citation">
              <Field
                label={RULES_FIELD_CITATION}
                error={fieldError("citation")}
              >
                <input
                  name="citation"
                  required
                  maxLength={80}
                  defaultValue={editing.citation}
                  disabled={write.isPending}
                />
              </Field>
              <Field label={RULES_FIELD_PAGE} error={fieldError("page")}>
                <input
                  name="page"
                  disabled={write.isPending}
                  type="number"
                  min={1}
                  required
                  defaultValue={editing.page}
                />
              </Field>
            </div>
            <label className="check-row">
              <input
                name="leagueDecides"
                disabled={write.isPending}
                type="checkbox"
                defaultChecked={editing.league_decides === 1}
              />
              <span>{GAME_LEAGUE_DECIDES}</span>
            </label>
            {write.error &&
              !restoring &&
              !["title", "body", "citation", "page"].some(fieldError) && (
                <Notice tone="error">{write.error.message}</Notice>
              )}
          </Form>
          {restoring && (
            <ConfirmDialog
              title={`Restore ${editing.title}?`}
              confirm={RULES_RESTORE}
              tone="danger"
              busy={write.isPending}
              error={write.error}
              onClose={() => {
                write.reset();
                setRestoring(false);
              }}
              onConfirm={() =>
                send(
                  {
                    action: "rule-entry-restore",
                    setId: editing.rule_set_id,
                    key: editing.key,
                    expectedVersion: editing.version,
                  },
                  RULES_RESTORED,
                  finishEditing,
                )
              }
            >
              {editing.seed_title !== editing.title && (
                <strong>{editing.seed_title}</strong>
              )}
              <p>{editing.seed_body}</p>
            </ConfirmDialog>
          )}
        </Modal>
      )}
      {publishing && draft?.id === publishing.id && (
        <ConfirmDialog
          title={rulesPublishTitle(publishing.revision_label)}
          confirm={RULES_PUBLISH}
          busy={write.isPending}
          error={write.error}
          onClose={() => setPublishing(null)}
          onConfirm={() =>
            send(
              {
                action: "rule-set-publish",
                setId: publishing.id,
                expectedVersion: publishing.version,
              },
              RULES_PUBLISHED,
              () => setPublishing(null),
            )
          }
        >
          <p>{publishing.title}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
