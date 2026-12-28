import { RULES_FAILED, RULES_SEARCH_LIMIT, ruleTopicName } from "../../copy";
import type { Core } from "../../core/module";
import {
  type Button,
  type Buttons,
  F,
  form,
  type Part,
  pick,
  press,
  row,
  text,
  view,
} from "../../discord/parts";
import { refused } from "../../discord/refusals";
import {
  currentWeb,
  escapeMarkdown,
  escapeText,
  webUrl,
  withWebOrigin,
} from "../../discord-layout";
import { modalValue, privateMessage } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import type { Interaction, Message } from "../../protocol";
import { type TeamContext, unknownControl } from "../discord-controls";
import { meId } from "../my-games";
import { groupRules } from "./catalogue";
import {
  asksByWords,
  findByMeaning,
  returnSearch,
  takeSearch,
} from "./meaning";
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
  const where = { dm: !!dmGuild, guildId: dmGuild ?? "" };
  // Back to Everything, and Next, under every view of the book.
  const ways: Buttons = [
    press("back", meId(where, "everything", "back")),
    press("next", meId(where, "-", "next")),
  ];
  const id = (subject: string, action: string, arg?: string) => {
    if (dmGuild)
      return `tm:dm:${dmGuild}:${subject}${arg ? `:${arg}` : ""}:rule-${action}`;
    return `tm:rules:${subject}:${action}${arg ? `:${arg}` : ""}`;
  };
  const all = federations.flatMap((f) => f.books);
  return { sets, entries, federations, books: all, id, ways };
}
type Library = ReturnType<typeof library>;
type Book = Library["federations"][number]["books"][number];
const identity = (entry: RuleView) => `${entry.rule_set_id}/${entry.key}`;
const option = (entry: RuleView) => ({
  label: entry.title,
  value: identity(entry),
  note: ruleSource(entry),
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
  options?: { value: string; description?: string }[];
  components?: RuleMessagePart[];
};
function messageParts(i: Interaction) {
  const top = (i.message?.components ?? []) as RuleMessagePart[];
  // Older messages held their parts in a container.
  return top.flatMap((part) => [part, ...(part.components ?? [])]);
}
function queryFrom(i: Interaction, arg = "") {
  if (arg !== "-q-") return arg.replaceAll("-", " ");
  return messageParts(i)
    .map((part) => part.content?.match(/(?:^|\n)Search: ([^\n]+)$/u)?.[1])
    .find(Boolean);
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

const titled = (say: string, note?: string) =>
  text(`### ${say}${note ? `\n${note}` : ""}`);
const shown = (lib: Library, body: readonly (Part | false | undefined)[]) =>
  view({
    body: body.filter((part): part is Part => !!part),
    ways: lib.ways,
  });
const links = (buttons: readonly Button[]) =>
  buttons.length ? row(buttons as unknown as Buttons) : undefined;
const search = () => press("websearch", webUrl("/apps/player/rules")) as Button;
const source = (lib: Library, group: RuleView["group"]) => {
  const url = lib.sets[group]?.source_url;
  if (!url?.startsWith("https://")) return [];
  const federation = lib.books.find((b) => b.book.id === lib.sets[group]?.id)
    ?.book.federation;
  return [
    press("source", url, {
      label: group === "usah" ? `${federation} page` : undefined,
    }),
  ];
};
const groupOf = (lib: Library, book: Book): RuleView["group"] =>
  book.book.id === lib.sets.usah?.id ? "usah" : "league";

/** The topics of a book, and the other books, in one list. */
function topicPick(
  lib: Library,
  book: Book,
  placeholder: string,
  current = "-",
  page = 1,
) {
  return pick(
    lib.id(`${groupOf(lib, book)}-${page}`, "topic", current),
    placeholder,
    [
      ...book.topics.map(({ topic }) => ({
        label: ruleTopicName(topic),
        value: topic,
      })),
      ...lib.books
        .filter((other) => other !== book)
        .map((other) => ({
          label: other.book.title,
          value: `book:${other.book.id}`,
          note: other.book.federation,
        })),
    ],
    current,
  );
}

function empty(lib: Library, title: string) {
  const book = lib.books[0];
  return shown(lib, [
    titled(title),
    book && topicPick(lib, book, "Choose topic"),
    links([search()]),
  ]);
}

function landing(lib: Library, book = lib.books[0]) {
  if (!book) return empty(lib, "No rules found");
  return shown(lib, [
    titled(escapeMarkdown(book.book.title)),
    topicPick(lib, book, "Choose topic"),
    links([...source(lib, groupOf(lib, book)), search()]),
  ]);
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
  if (page > 1) controls.push(press("newer", pageId(page - 1)));
  if (page < pages) controls.push(press("older", pageId(page + 1)));
  return controls;
}

function topicPage(
  lib: Library,
  book: Book,
  topic: string,
  requested?: string,
) {
  const found = book.topics.find((t) => t.topic === topic);
  if (!found) return landing(lib, book);
  const group = groupOf(lib, book);
  const { page, pages, entries } = pageOf(found.entries, requested);
  const pageId = (n: number) => lib.id(`${group}-${n}`, "topic", topic);
  return shown(lib, [
    titled(ruleTopicName(topic)),
    pick(
      lib.id(`${group}-${page}`, "entry", topic),
      "Choose rule",
      entries.map(option),
    ),
    links([...pageButtons(page, pages, pageId), ...source(lib, group)]),
  ]);
}

/** One rule: its words, where they are printed, and the other topics of its book. */
function card(
  lib: Library,
  entry: RuleView,
  {
    more,
    back,
    page = 1,
    query = "",
  }: { more?: Part; back?: Button; page?: number; query?: string } = {},
) {
  const lines: string[] = [];
  const national =
    entry.replaces &&
    lib.entries.find(
      (e) =>
        e.group === "usah" &&
        (e.key === entry.replaces ||
          e.citation.split(",")[0] === entry.replaces),
    );
  lines.push(
    `${textEmoji("rules")} [${ruleSource(entry)}](${entry.url})${national ? `, replaces [${ruleSource(national)}](${national.url})` : ""}`,
  );
  for (const link of entry.related ?? [])
    lines.push(`${link.label}, [${escapeMarkdown(link.title)}](${link.url})`);
  const book = lib.books.find((b) => b.book.id === lib.sets[entry.group]?.id);
  return shown(lib, [
    titled(escapeMarkdown(entry.title)),
    text([escapeText(entry.body), ...queryLine(query)].join("\n")),
    text(lines.join("\n")),
    more,
    book && topicPick(lib, book, ruleTopicName(entry.topic), entry.topic, page),
    links([...(back ? [back] : []), ...source(lib, entry.group), search()]),
  ]);
}

function searchCard(
  lib: Library,
  entry: RuleView,
  matches: RuleView[],
  query: string,
  page = "1",
  // Matches found by meaning can't be worked out again from the words, so the
  // list keeps the rule shown too: the next press reads them from it.
  keep = !rankRules(lib.entries, query).length && matches.length > 1,
) {
  const others = keep ? matches : matches.filter((e) => e !== entry);
  return card(lib, entry, {
    query,
    more: others.length
      ? pick(
          lib.id(page, "more", queryId(query)),
          "More…",
          others.slice(0, MAX).map(option),
        )
      : undefined,
    back:
      others.length > MAX
        ? press("rulelist", lib.id(page, "results", queryId(query)), {
            label: "Search results",
          })
        : undefined,
  });
}

function searchPage(
  lib: Library,
  matches: RuleView[],
  query: string,
  requested: string,
) {
  if (!matches.length) return noMatch(lib, query);
  const { page, pages, entries } = pageOf(matches, requested);
  const pageId = (n: number) => lib.id(String(n), "results", queryId(query));
  return shown(lib, [
    titled("Search results"),
    queryLine(query).length ? text(queryLine(query)[0] ?? "") : undefined,
    pick(
      lib.id(String(page), "more", queryId(query)),
      "Choose rule",
      entries.map(option),
    ),
    links([
      ...pageButtons(page, pages, pageId),
      press("rulelist", lib.id("-", "browse")),
    ]),
  ]);
}

/** Nothing answers to these words: the two rules closest to one of them, and another try. */
function noMatch(lib: Library, query: string): Message {
  const near = [
    ...new Set(
      query
        .split(/\s+/u)
        .filter((word) => word.length > 2)
        .flatMap((word) => rankRules(lib.entries, word).slice(0, 2)),
    ),
  ].slice(0, 2);
  return shown(lib, [
    titled(
      "No rules found",
      near.length === 2
        ? "Two are close"
        : near.length
          ? "One is close"
          : undefined,
    ),
    near.length
      ? pick(lib.id("-", "near"), "Read one of them", near.map(option))
      : undefined,
    row([press("byhand", lib.id("-", "find"))]),
  ]);
}

const searchRefused = (lib: Library, words = RULES_FAILED) =>
  refused(words, [row([press("byhand", lib.id("-", "find"))])]);

const searchText = (i: Interaction) => {
  const value = i.data?.options?.find((o) => o.name === "search")?.value;
  return typeof value === "string" ? value : "";
};

/** The enabled books' names, and the message that opens them. */
export const rulebooks = (core: Core, dm = false) => {
  const lib = library(core, dm);
  return {
    titles: lib.books.map((b) => b.book.title),
    open: () => landing(lib),
  };
};

export type RuleSearch = {
  words: string;
  who: string;
  dm: boolean;
  web: { origin: string; guildId: string };
};

/** Words today's search has nothing for are asked by their meaning, once Discord has its acknowledgment. */
function askedLater<R>(
  core: Core,
  lib: Library,
  i: Interaction,
  words: string,
  dm: boolean,
  say: (message: Message) => R,
) {
  const who = i.member?.user.id ?? i.user?.id;
  if (!core.defer || !who || !asksByWords(words)) return;
  if (!lib.entries.length || lib.entries.some((e) => identity(e) === words))
    return;
  if (rankRules(lib.entries, words).length) return;
  if (!takeSearch(core.storage.kv, who))
    return say(searchRefused(lib, RULES_SEARCH_LIMIT));
  const ruleSearch: RuleSearch = {
    words: words.trim().slice(0, 100),
    who,
    dm,
    web: currentWeb(),
  };
  return core.defer({ ruleSearch });
}

/** The card for a deferred search. */
export async function ruleSearchAnswer(
  core: Core,
  { words, who, dm, web }: RuleSearch,
): Promise<Message> {
  const lib = library(core, dm);
  const found = await findByMeaning({
    ai: core.env?.AI,
    assets: core.env?.ASSETS,
    sql: core.storage.sql,
    entries: lib.entries,
    words,
  });
  return withWebOrigin(web.origin, web.guildId, () => {
    if (!found) {
      returnSearch(core.storage.kv, who);
      return searchRefused(lib);
    }
    return found[0]
      ? searchCard(lib, found[0], found, words, "1", found.length > 1)
      : noMatch(lib, words);
  });
}

export function rulesCommand(core: Core, i: Interaction) {
  const words = searchText(i);
  return (
    askedLater(core, library(core), i, words, false, (m) =>
      privateMessage(m),
    ) ?? ruleReply(core, words)
  );
}

/** The first answer to these words, or what there is instead. */
function answer(lib: Library, words: string): Message {
  if (!words.trim()) return landing(lib);
  // An autocomplete selection identifies its exact publication. Plain text and old title choices still rank normally.
  if (words.includes("/")) {
    const selected = lib.entries.find((e) => identity(e) === words);
    if (selected)
      return searchCard(
        lib,
        selected,
        rankRules(lib.entries, selected.title),
        selected.title,
      );
  }
  const matches = rankRules(lib.entries, words);
  const first = matches[0];
  if (first) return searchCard(lib, first, matches, words);
  return lib.books.length ? noMatch(lib, words) : empty(lib, "No rules found");
}

export function ruleReply(core: Core, words: string, dm = false) {
  return privateMessage(answer(library(core, dm), words));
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
  const inGroup = lib.books.find((b) => b.book.id === lib.sets[group]?.id);
  const byId = (id?: string) => lib.books.find((b) => b.book.id === id);
  const update = (data: Message) => ({ type: 7, data });
  switch (action) {
    case "browse":
      return update(landing(lib));
    // Old menus listed federations, then a federation's books.
    case "books":
      return update(
        landing(
          lib,
          lib.federations.find((f) => f.federation === value)?.books[0],
        ),
      );
    case "topics":
      return update(landing(lib, byId(value) ?? inGroup));
    case "topic": {
      if (value?.startsWith("book:"))
        return update(landing(lib, byId(value.slice(5))));
      const topic = value ?? arg ?? "";
      if (!inGroup) return update(landing(lib));
      // The topic of the rule on show, or a page button, keeps its page.
      return update(
        topicPage(lib, inGroup, topic, topic === arg ? page : undefined),
      );
    }
    case "entry": {
      const entry = inGroup?.topics
        .find((t) => t.topic === arg)
        ?.entries.find((e) => identity(e) === value);
      if (!entry) return update(empty(lib, "This rule is no longer listed"));
      return update(card(lib, entry, { page: Number(page) || 1 }));
    }
    case "near": {
      const entry = lib.entries.find((e) => identity(e) === value);
      return update(
        entry ? card(lib, entry) : empty(lib, "This rule is no longer listed"),
      );
    }
    case "find":
      return form(lib.id("-", "found"), "Rulebook", [
        F.write("words", "Another word", { must: true, max: 100 }),
      ]);
    case "found": {
      const words = modalValue(i, "words")?.value ?? "";
      return (
        askedLater(core, lib, i, words, dm, update) ??
        update(answer(lib, words))
      );
    }
    case "results":
    case "more": {
      const query = queryFrom(i, arg);
      if (query === undefined)
        return update(empty(lib, "Search results expired"));
      let matches = rankRules(lib.entries, query);
      if (!matches.length) {
        const listed = messageParts(i)
          .flatMap((part) => part.components ?? [])
          .find((part) => part.custom_id === i.data?.custom_id);
        matches = (listed?.options ?? []).flatMap(
          (o) => lib.entries.find((e) => identity(e) === o.value) ?? [],
        );
      }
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
      ? `${e.title}, ${ruleSource(e)}`.slice(0, 100)
      : e.title,
    value: identity(e),
  }));
  return { type: 8, data: { choices } };
}
