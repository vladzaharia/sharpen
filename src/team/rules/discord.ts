import {
  ActionRowBuilder,
  ButtonBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { ruleTopicName } from "../../copy";
import type { Core } from "../../core/module";
import {
  escapeLines,
  escapeMarkdown,
  richMessage,
  webUrl,
} from "../../discord-layout";
import { privateMessage } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import type { Interaction, MessageRows } from "../../protocol";
import { type TeamContext, unknownControl } from "../discord-controls";
import { groupRules } from "./catalogue";
import { rankRules, ruleSource, typedWords } from "./search";
import {
  boundSets,
  listRules,
  type RuleView,
  ruleGroups,
  rulesReady,
  seedRules,
} from "./store";

const MAX = 25;

function library(core: Core, dm = false) {
  seedRules(core.storage);
  const sql = core.storage.sql;
  const sets = rulesReady(sql) ? boundSets(sql) : { league: null, usah: null };
  const entries = listRules(sql, sets, "reference");
  const books = ruleGroups(sets);
  const federations = groupRules(books, entries);
  const dmGuild = dm ? core.storage.kv.get<string>("guild-id") : undefined;
  const id = (subject: string, action: string, arg?: string) => {
    if (dmGuild)
      return `tm:dm:${dmGuild}:${subject}${arg ? `:${arg}` : ""}:rule-${action}`;
    return `tm:rules:${subject}:${action}${arg ? `:${arg}` : ""}`;
  };
  return { sets, entries, federations, id };
}
type Library = ReturnType<typeof library>;
type Book = Library["federations"][number]["books"][number];
type Option = { label: string; value: string; description?: string };
const identity = (entry: RuleView) => `${entry.rule_set_id}/${entry.key}`;
const option = (entry: RuleView): Option => ({
  label: entry.title,
  value: identity(entry),
  description: ruleSource(entry),
});
// Short searches fit in a component ID. Keep a longer or non-Latin search visible
// on the message so pagination can recover its full terms without server-side state.
const queryTerms = (text: string) => typedWords(text).join(" ");
function queryId(text: string) {
  const token = queryTerms(text).replaceAll(" ", "-");
  return !token ? "-" : /^[a-z0-9-]{1,40}$/.test(token) ? token : "-q-";
}
function queryLine(text: string) {
  return queryId(text) === "-q-" ? [`Search: ${queryTerms(text)}`] : [];
}
// Discord includes the original Components V2 message on a component interaction.
type RuleMessagePart = {
  content?: string;
  custom_id?: string;
  options?: Option[];
  components?: RuleMessagePart[];
};
function messageParts(i: Interaction) {
  const containers = (i.message?.components ?? []) as RuleMessagePart[];
  return containers.flatMap((container) => container.components ?? []);
}
function queryFrom(i: Interaction, arg = "") {
  if (arg !== "-q-") return arg.replaceAll("-", " ");
  return messageParts(i)
    .find((part) => part.content)
    ?.content?.match(/\nSearch: ([^\n]+)$/u)?.[1];
}
function selectedRule(entries: RuleView[], i: Interaction, value = "") {
  if (value.includes("/"))
    return entries.find((entry) => identity(entry) === value);
  // Old menus carried a bare key. If both books use it, match the source that
  // Discord displayed on the issued option. Older callers omitted the message.
  const candidates = entries.filter((entry) => entry.key === value);
  if (candidates.length <= 1) return candidates[0];
  const select = messageParts(i)
    .flatMap((part) => part.components ?? [])
    .find((part) => part.custom_id === i.data?.custom_id);
  const choice = select?.options?.find((opt) => opt.value === value);
  return (
    candidates.find((entry) => ruleSource(entry) === choice?.description) ??
    candidates[0]
  );
}

const select = (id: string, placeholder: string, options: Option[]) =>
  new ActionRowBuilder<StringSelectMenuBuilder>()
    .addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(id)
        .setPlaceholder(placeholder)
        .addOptions(options),
    )
    .toJSON();
const button = (id: string, label: string) =>
  new ButtonBuilder().setStyle(2).setCustomId(id).setLabel(label);
const buttons = (...items: ButtonBuilder[]) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(items).toJSON();
const browse = (lib: Library) => button(lib.id("-", "browse"), "Browse rules");
const sourceLink = (url?: string) =>
  url?.startsWith("https://")
    ? new ButtonBuilder().setStyle(5).setLabel("All rules").setURL(url)
    : new ButtonBuilder()
        .setStyle(5)
        .setLabel("Open Sharpen")
        .setURL(webUrl("/apps/player/rules"));

function empty(lib: Library, title: string) {
  const onlyBook = lib.federations.flatMap((f) => f.books);
  const controls = onlyBook.length ? [browse(lib)] : [];
  if (onlyBook.length <= 1) controls.push(sourceLink(onlyBook[0]?.book.url));
  return richMessage(title, [], [buttons(...controls)]);
}

function federations(lib: Library) {
  if (!lib.federations.length) return empty(lib, "No rules found");
  return richMessage(
    "Rules",
    [],
    [
      select(
        lib.id("-", "books"),
        "Choose federation",
        lib.federations.map(({ federation }) => ({
          label: federation,
          value: federation,
        })),
      ),
    ],
  );
}

function books(lib: Library, federation: string | undefined) {
  const group = lib.federations.find((f) => f.federation === federation);
  if (!group) return federations(lib);
  return richMessage(
    escapeMarkdown(group.federation),
    [],
    [
      select(
        lib.id("-", "topics"),
        "Choose book",
        group.books.map(({ book }) => ({ label: book.title, value: book.id })),
      ),
      buttons(button(lib.id("-", "browse"), "Federations")),
    ],
  );
}

function topics(lib: Library, book: Book, group: RuleView["group"]) {
  return richMessage(
    escapeMarkdown(book.book.title),
    [],
    [
      select(
        lib.id(group, "topic"),
        "Choose topic",
        book.topics.map(({ topic }) => ({
          label: ruleTopicName(topic),
          value: topic,
        })),
      ),
      buttons(
        button(lib.id(group, "books"), "Books"),
        sourceLink(book.book.url),
      ),
    ],
  );
}

// Discord caps each native select at 25 options. Rebuild pages from currently published entries on every press.
function pageOf(entries: RuleView[], requested: string | undefined) {
  const pages = Math.ceil(entries.length / MAX);
  const page = Math.max(
    1,
    Math.min(pages, Number.parseInt(requested ?? "", 10) || 1),
  );
  return { page, pages, entries: entries.slice((page - 1) * MAX, page * MAX) };
}
function pageButtons(
  page: number,
  pages: number,
  pageId: (page: number) => string,
) {
  const controls = [];
  if (page > 1) controls.push(button(pageId(page - 1), "Previous"));
  if (page < pages) controls.push(button(pageId(page + 1), "Next"));
  return controls;
}

function topicPage(
  lib: Library,
  book: Book,
  group: RuleView["group"],
  topic: string,
  requested?: string,
) {
  const found = book.topics.find((t) => t.topic === topic);
  if (!found) return topics(lib, book, group);
  const { page, pages, entries } = pageOf(found.entries, requested);
  const pageId = (n: number) => lib.id(`${group}-${n}`, "topic", topic);
  return richMessage(
    ruleTopicName(topic),
    [],
    [
      select(
        lib.id(`${group}-${page}`, "entry", topic),
        "Choose rule",
        entries.map(option),
      ),
      buttons(
        ...pageButtons(page, pages, pageId),
        button(lib.id(group, "topics"), "Topics"),
        sourceLink(book.book.url),
      ),
    ],
  );
}

function card(
  lib: Library,
  entry: RuleView,
  rows: MessageRows,
  back: ButtonBuilder,
  query = "",
) {
  const lines = [escapeLines(entry.body)];
  if (entry.league_decides)
    lines.push(`${textEmoji("league_decides")} League decides`);
  const national =
    entry.replaces &&
    lib.entries.find(
      (e) =>
        e.group === "usah" &&
        (e.key === entry.replaces ||
          e.citation.split(",")[0] === entry.replaces),
    );
  lines.push(
    `${textEmoji("rules")} [${ruleSource(entry)}](${entry.url})${national ? ` · replaces [${ruleSource(national)}](${national.url})` : ""}`,
  );
  for (const link of entry.related ?? [])
    lines.push(`${link.label} · [${escapeMarkdown(link.title)}](${link.url})`);
  return richMessage(
    escapeMarkdown(entry.title),
    [...lines, ...queryLine(query)],
    [...rows, buttons(back, sourceLink(lib.sets[entry.group]?.source_url))],
  );
}

function searchCard(
  lib: Library,
  entry: RuleView,
  matches: RuleView[],
  query: string,
  page = "1",
) {
  const others = matches.filter((e) => e !== entry);
  const rows = others.length
    ? [
        select(
          lib.id(page, "more", queryId(query)),
          "More…",
          others.slice(0, MAX).map(option),
        ),
      ]
    : [];
  const back =
    others.length > MAX
      ? button(lib.id(page, "results", queryId(query)), "Search results")
      : browse(lib);
  return card(lib, entry, rows, back, query);
}

function searchPage(
  lib: Library,
  matches: RuleView[],
  query: string,
  requested: string,
) {
  if (!matches.length) return empty(lib, "No rules found");
  const { page, pages, entries } = pageOf(matches, requested);
  const pageId = (n: number) => lib.id(String(n), "results", queryId(query));
  return richMessage("Search results", queryLine(query), [
    select(
      lib.id(String(page), "more", queryId(query)),
      "Choose rule",
      entries.map(option),
    ),
    buttons(...pageButtons(page, pages, pageId), browse(lib)),
  ]);
}

const searchText = (i: Interaction) => {
  const value = i.data?.options?.find((o) => o.name === "search")?.value;
  return typeof value === "string" ? value : "";
};

/** The enabled books' names, and the message that opens them. */
export const rulebooks = (core: Core, dm = false) => {
  const lib = library(core, dm);
  return {
    titles: lib.federations.flatMap((f) => f.books).map((b) => b.book.title),
    open: () => federations(lib),
  };
};

export function rulesCommand(core: Core, i: Interaction) {
  return ruleReply(core, searchText(i));
}

export function ruleReply(core: Core, text: string, dm = false) {
  const lib = library(core, dm);
  if (!text.trim()) return privateMessage(federations(lib));
  // An autocomplete selection identifies its exact publication. Plain text and old title choices still rank normally.
  if (text.includes("/")) {
    const selected = lib.entries.find((e) => identity(e) === text);
    if (selected)
      return privateMessage(
        searchCard(
          lib,
          selected,
          rankRules(lib.entries, selected.title),
          selected.title,
        ),
      );
  }
  const matches = rankRules(lib.entries, text);
  const first = matches[0];
  return privateMessage(
    first
      ? searchCard(lib, first, matches, text)
      : empty(lib, "No rules found"),
  );
}

export function rulesComponent({ core, i, target, dm }: TeamContext) {
  const lib = library(core, dm);
  const value = i.data?.values?.[0];
  // DM subjects carry both parts in the existing guild-bound component grammar.
  const [subject = "-", arg] = dm
    ? target.subject.split(":")
    : [target.subject, target.arg];
  const action = dm ? target.action?.replace(/^rule-/, "") : target.action;
  const [bookGroup, page] = subject.split("-");
  const group = bookGroup === "usah" ? "usah" : "league";
  const setId = action === "topics" && value ? value : lib.sets[group]?.id;
  const book = lib.federations
    .flatMap((f) => f.books)
    .find((b) => b.book.id === setId);
  const selectedGroup = book?.book.id === lib.sets.usah?.id ? "usah" : "league";
  const update = (data: ReturnType<typeof richMessage>) => ({ type: 7, data });
  switch (action) {
    case "browse":
      return update(federations(lib));
    case "books":
      return update(books(lib, value ?? book?.book.federation));
    case "topics":
      return update(book ? topics(lib, book, selectedGroup) : federations(lib));
    case "topic":
    case "entry": {
      if (!book) return update(federations(lib));
      const topic = arg ?? value ?? "";
      if (action === "topic")
        return update(topicPage(lib, book, group, topic, page));
      const entry = book.topics
        .find((t) => t.topic === topic)
        ?.entries.find((e) => identity(e) === value);
      if (!entry) return update(empty(lib, "This rule is no longer listed"));
      return update(
        card(
          lib,
          entry,
          [],
          button(lib.id(subject, "topic", topic), ruleTopicName(topic)),
        ),
      );
    }
    case "results":
    case "more": {
      const query = queryFrom(i, arg);
      if (query === undefined)
        return update(empty(lib, "Search results expired"));
      const matches = rankRules(lib.entries, query);
      if (action === "results")
        return update(searchPage(lib, matches, query, subject));
      const selected = selectedRule(lib.entries, i, value);
      return update(
        selected
          ? searchCard(
              lib,
              selected,
              matches,
              query,
              /^\d+$/.test(subject) ? subject : "1",
            )
          : empty(lib, "This rule is no longer listed"),
      );
    }
    default:
      throw unknownControl();
  }
}

export function rulesAutocomplete(core: Core, i: Interaction) {
  const matches = rankRules(library(core).entries, searchText(i));
  const choices = matches.slice(0, MAX).map((e) => ({
    name: matches.some((other) => other !== e && other.title === e.title)
      ? `${e.title} · ${ruleSource(e)}`.slice(0, 100)
      : e.title,
    value: identity(e),
  }));
  return { type: 8, data: { choices } };
}
