import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  GAME_LEAGUE_DECIDES,
  RULES_ALL_TOPICS,
  RULES_CLEAR,
  RULES_EDIT,
  RULES_EDITED,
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
  RULES_SEARCH,
  RULES_TITLE,
  RULES_TOPIC,
  RULES_VERSION,
  RULES_VERSION_ADDED,
  rulesCopyLabel,
  rulesPublishTitle,
  rulesVersionLabel,
  ruleTopicName,
} from "../../src/copy";
import type { rulesView } from "../../src/team/rules/api";
import { searchRules } from "../../src/team/rules/search";
import type { RuleView } from "../../src/team/rules/store";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Notice,
  PageHeading,
  Panel,
  SelectField,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";

type View = ReturnType<typeof rulesView> & { csrf: string };

const message = (error: unknown) =>
  error instanceof Error ? error.message : RULES_FAILED;

export function RulesPage() {
  const { guild } = useWorkspace();
  const [set, setSet] = useState("");
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-rules", set],
    queryFn: ({ signal }) =>
      get<View>("/api/team/rules", {
        guild,
        values: set ? { set } : {},
        signal,
      }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <QueryContent query={query}>
      {(data) => <Rules data={data} set={set} setSet={setSet} />}
    </QueryContent>
  );
}

function Rules({
  data,
  set,
  setSet,
}: {
  data: View;
  set: string;
  setSet: (id: string) => void;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const write = useWrite(guild, data.csrf, "team");
  const [text, setText] = useState("");
  const [topic, setTopic] = useState("");
  const [editing, setEditing] = useState<RuleView | null>(null);
  const [publishing, setPublishing] = useState(false);
  // The rule to open once the new version it was started from has loaded.
  const [opening, setOpening] = useState<string | null>(null);
  const found = useMemo(
    () =>
      searchRules(
        topic ? data.entries.filter((e) => e.topic === topic) : data.entries,
        text,
      ),
    [data.entries, text, topic],
  );
  const draft = data.league?.state === "draft" ? data.league : null;
  useEffect(() => {
    if (!opening || !draft) return;
    const rule = data.entries.find(
      (e) => e.rule_set_id === draft.id && e.key === opening,
    );
    setOpening(null);
    if (rule) setEditing(rule);
  }, [opening, draft, data.entries]);
  const leagueSets = data.sets.filter((one) => one.authority === "league");
  const send = (
    payload: object,
    done: string,
    after?: () => void,
    chosen?: string,
  ) =>
    write.mutate(payload, {
      onSuccess: (saved) => {
        toast(done);
        void client.invalidateQueries({
          queryKey: [...workspaceKey(guild), "team-rules"],
        });
        const created = (saved as { setId?: string }).setId;
        if (chosen === "created" && created) setSet(created);
        after?.();
      },
      onError: (error) => toast(message(error), "error"),
    });
  const fieldError = (name: string) =>
    write.error instanceof ApiError && write.error.field === name
      ? write.error.message
      : null;
  const startVersion = (key?: string) =>
    send(
      {
        action: "rule-set-copy",
        setId: data.league?.id,
        revisionLabel: rulesCopyLabel(data.league?.revision_label ?? ""),
      },
      RULES_VERSION_ADDED,
      key ? () => setOpening(key) : undefined,
      "created",
    );
  return (
    <>
      <PageHeading title={RULES_TITLE}>
        {data.canEdit && data.league && (
          <Button disabled={write.isPending} onClick={() => startVersion()}>
            {RULES_NEW_VERSION}
          </Button>
        )}
        {draft && (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => setPublishing(true)}
          >
            {RULES_PUBLISH}
          </Button>
        )}
      </PageHeading>
      <div className="stack">
        {data.fileChanged && (
          <Notice tone="warning">
            {RULES_FILE_CHANGED}.{" "}
            <a href={data.league?.source_url} target="_blank" rel="noreferrer">
              {RULES_OPEN_FILE}
            </a>
          </Notice>
        )}
        <div className="game-filters">
          {leagueSets.length > 1 && (
            <SelectField
              label={RULES_VERSION}
              value={set || data.league?.id || ""}
              options={leagueSets.map((one) => ({
                value: one.id,
                label: rulesVersionLabel(
                  one.title,
                  one.revision_label,
                  one.state === "draft",
                ),
              }))}
              onValueChange={setSet}
            />
          )}
          <SelectField
            label={RULES_TOPIC}
            empty={RULES_ALL_TOPICS}
            value={topic}
            options={[
              { value: "", label: RULES_ALL_TOPICS },
              ...data.topics.map((one) => ({
                value: one,
                label: ruleTopicName(one),
              })),
            ]}
            onValueChange={setTopic}
          />
          <Field label={RULES_SEARCH}>
            <input
              type="search"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
        </div>
        {data.groups.length === 0 ? (
          <Empty>{RULES_NONE}</Empty>
        ) : found.length === 0 ? (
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
          data.groups.map((group) => {
            const rows = found.filter((e) => e.rule_set_id === group.id);
            if (!rows.length) return null;
            return (
              <Panel key={group.id} title={group.title}>
                <div className="record-list">
                  {rows.map((rule) => (
                    <div className="record" key={`${rule.group}:${rule.key}`}>
                      <span className="record-label">
                        <strong>{rule.title}</strong>
                        <span>{rule.body}</span>
                        <a
                          className="muted"
                          href={rule.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {rule.citation}
                        </a>
                      </span>
                      {rule.league_decides === 1 && (
                        <Badge>{GAME_LEAGUE_DECIDES}</Badge>
                      )}
                      {rule.edited && <Badge>{RULES_EDITED}</Badge>}
                      {data.canEdit && rule.rule_set_id === data.league?.id && (
                        <Button
                          disabled={write.isPending}
                          onClick={() =>
                            // A published version never changes: Edit starts a new one and opens the rule there.
                            draft?.id === rule.rule_set_id
                              ? setEditing(rule)
                              : startVersion(rule.key)
                          }
                        >
                          {RULES_EDIT}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </Panel>
            );
          })
        )}
      </div>
      {editing && (
        <Modal
          title={editing.title}
          onClose={() => setEditing(null)}
          busy={write.isPending}
          footer={
            <>
              {editing.edited && (
                <Button
                  disabled={write.isPending}
                  onClick={() =>
                    send(
                      {
                        action: "rule-entry-restore",
                        setId: editing.rule_set_id,
                        key: editing.key,
                        expectedVersion: editing.version,
                      },
                      RULES_RESTORED,
                      () => setEditing(null),
                    )
                  }
                >
                  {RULES_RESTORE}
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
            onSubmit={(event) => {
              event.preventDefault();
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
                () => setEditing(null),
              );
            }}
          >
            <Field label={RULES_FIELD_TITLE} error={fieldError("title")}>
              <input
                name="title"
                required
                maxLength={60}
                defaultValue={editing.title}
              />
            </Field>
            <Field label={RULES_FIELD_TEXT} error={fieldError("body")}>
              <textarea
                name="body"
                required
                rows={4}
                maxLength={300}
                defaultValue={editing.body}
              />
            </Field>
            <Field label={RULES_FIELD_CITATION} error={fieldError("citation")}>
              <input name="citation" required defaultValue={editing.citation} />
            </Field>
            <Field label={RULES_FIELD_PAGE} error={fieldError("page")}>
              <input
                name="page"
                type="number"
                min={1}
                required
                defaultValue={editing.page}
              />
            </Field>
            <label className="check-row">
              <input
                name="leagueDecides"
                type="checkbox"
                defaultChecked={editing.league_decides === 1}
              />
              {GAME_LEAGUE_DECIDES}
            </label>
          </Form>
        </Modal>
      )}
      {publishing && draft && (
        <ConfirmDialog
          title={rulesPublishTitle(draft.revision_label)}
          confirm={RULES_PUBLISH}
          busy={write.isPending}
          error={write.error}
          onClose={() => setPublishing(false)}
          onConfirm={() =>
            send(
              {
                action: "rule-set-publish",
                setId: draft.id,
                expectedVersion: draft.version,
              },
              RULES_PUBLISHED,
              () => setPublishing(false),
            )
          }
        >
          <p>{draft.title}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
