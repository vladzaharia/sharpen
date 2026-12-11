import {
  ActionRowBuilder,
  ButtonBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import type { Core } from "../../core/module";
import { escapeMarkdown, richMessage, webUrl } from "../../discord-layout";
import { privateMessage } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import type { Interaction, MessageRows } from "../../protocol";
import type { TeamContext } from "../discord";
import { searchRules } from "./search";
import {
  boundSets,
  listRules,
  type RuleView,
  rulesReady,
  seedRules,
} from "./store";

/** Discord shows at most 25 choices and 25 options. */
const MAX = 25;

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Matches with the entries whose title holds every typed word first. */
function rank(entries: RuleView[], text: string): RuleView[] {
  const typed = words(text);
  const inTitle = (e: RuleView) => {
    const title = words(e.title);
    return typed.every((w) => title.some((t) => t.startsWith(w)));
  };
  return searchRules(entries, text).toSorted(
    (a, b) => Number(inTitle(b)) - Number(inTitle(a)),
  );
}

const readable = (core: Core) => {
  seedRules(core.storage);
  const sql = core.storage.sql;
  return rulesReady(sql) ? listRules(sql, boundSets(sql)) : [];
};

/** The short source: "KHL rules p.13", or "USAH 201(a)" for USA Hockey's own. */
function source(entry: RuleView) {
  const short =
    entry.group === "usah"
      ? `USAH ${entry.citation.split(", p.")[0]}`
      : `${(entry.provider ?? "league").toUpperCase()} rules p.${entry.page}`;
  // A select option's description holds 100 characters.
  return short.length > 100 ? `${short.slice(0, 99)}…` : short;
}

/** The query as one id segment, so More… can find the same matches again. */
const slug = (text: string) =>
  words(text)
    .join("-")
    .replace(/[^0-9a-z-]/g, "")
    .slice(0, 40)
    .replace(/-+$/, "") || "-";

/**
 * All Rules opens the published rulebook itself. T43b adds the dashboard Rules
 * page: change this link back to `webUrl("/rules")` with the query then.
 * With no published rule set there is no link, and Open Sharpen stands in.
 */
const controls = (core: Core): unknown[] => {
  const sql = core.storage.sql;
  const sets = rulesReady(sql) ? boundSets(sql) : { league: null, usah: null };
  const url = (sets.league ?? sets.usah)?.source_url;
  if (url?.startsWith("https://"))
    return [
      new ActionRowBuilder<ButtonBuilder>()
        .addComponents(
          new ButtonBuilder().setStyle(5).setLabel("All rules").setURL(url),
        )
        .toJSON(),
    ];
  return [
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(
        new ButtonBuilder()
          .setStyle(5)
          .setLabel("Open Sharpen")
          .setURL(webUrl("/")),
      )
      .toJSON(),
  ];
};

/** The More… list: the other matches, the card's key naming where to come back to. */
const moreRow = (key: string, others: RuleView[], text: string): unknown[] =>
  others.length
    ? [
        new ActionRowBuilder<StringSelectMenuBuilder>()
          .addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`tm:rules:${key}:more:${slug(text)}`)
              .setPlaceholder("More…")
              .addOptions(
                others.slice(0, MAX).map((e) => ({
                  label: e.title,
                  value: e.key,
                  description: source(e),
                })),
              ),
          )
          .toJSON(),
      ]
    : [];

function card(core: Core, entry: RuleView, others: RuleView[], text: string) {
  const lines = [escapeMarkdown(entry.body)];
  if (entry.league_decides)
    lines.push(`${textEmoji("league_decides")} League decides`);
  lines.push(
    `${textEmoji("rules")} [${source(entry)}](${entry.url})${entry.replaces ? ` · replaces USAH ${entry.replaces}` : ""}`,
  );
  return richMessage(escapeMarkdown(entry.title), lines, [
    ...moreRow(entry.key, others, text),
    ...controls(core),
  ] as MessageRows);
}

const noMatch = (core: Core) =>
  richMessage("No rules found", [], controls(core) as MessageRows);

const searchText = (i: Interaction) => {
  const value = i.data?.options?.find((o) => o.name === "search")?.value;
  return typeof value === "string" ? value : "";
};

/** `/rules search:`, ephemeral: the best match, the others in More…. */
export function rulesCommand(core: Core, i: Interaction) {
  return ruleReply(core, searchText(i));
}

/** The best match for a search, as a private card. */
export function ruleReply(core: Core, text: string) {
  const entries = readable(core);
  const wanted = text.trim().toLowerCase();
  const matches = rank(entries, text);
  const first =
    entries.find((e) => e.title.toLowerCase() === wanted) ?? matches[0];
  if (!first) return privateMessage(noMatch(core));
  return privateMessage(
    card(
      core,
      first,
      matches.filter((e) => e.key !== first.key),
      text,
    ),
  );
}

/** `tm:rules:<key>:more:<query>`: the chosen rule replaces the card where it stands. */
export function rulesMore({ core, i, target }: TeamContext) {
  const query =
    target.arg === "-" ? "" : (target.arg ?? "").replaceAll("-", " ");
  const key = i.data?.values?.[0] ?? "";
  const entries = readable(core);
  const chosen = entries.find((e) => e.key === key);
  const matches = rank(entries, query);
  if (!chosen)
    return {
      type: 7,
      data: richMessage("This rule is no longer listed", [], [
        ...moreRow(target.subject, matches, query),
        ...controls(core),
      ] as MessageRows),
    };
  const others = matches.filter((e) => e.key !== key);
  const withFirst = others.some((e) => e.key === target.subject)
    ? others
    : [...others, ...entries.filter((e) => e.key === target.subject)];
  return {
    type: 7,
    data: card(core, chosen, withFirst, query),
  };
}

/** The autocomplete result: up to 25 rule titles that match what is typed. */
export function rulesAutocomplete(core: Core, i: Interaction) {
  const choices = rank(readable(core), searchText(i))
    .slice(0, MAX)
    .map((e) => ({ name: e.title, value: e.title }));
  return { type: 8, data: { choices } };
}
