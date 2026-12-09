import {
  ActionRowBuilder,
  ButtonBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import type { Core } from "../../core/module";
import { escapeMarkdown, richMessage, webUrl } from "../../discord-layout";
import { privateMessage } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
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
  if (entry.group === "usah") return `USAH ${entry.citation.split(", p.")[0]}`;
  return `${(entry.provider ?? "league").toUpperCase()} rules p.${entry.page}`;
}

/** The query as one id segment, so More… can find the same matches again. */
const slug = (text: string) =>
  words(text)
    .join("-")
    .replace(/[^0-9a-z-]/g, "")
    .slice(0, 40)
    .replace(/-+$/, "") || "-";

const rulesLink = (text: string) => {
  const base = webUrl("/rules");
  return new ButtonBuilder()
    .setStyle(5)
    .setLabel("All Rules")
    .setURL(
      text.trim()
        ? `${base}${base.includes("?") ? "&" : "?"}q=${encodeURIComponent(text.trim())}`
        : base,
    );
};

function card(entry: RuleView, others: RuleView[], text: string) {
  const lines = [escapeMarkdown(entry.body)];
  if (entry.league_decides)
    lines.push(`${textEmoji("league_decides")} League decides`);
  lines.push(
    `${textEmoji("rules")} [${source(entry)}](${entry.url})${entry.replaces ? ` · replaces USAH ${entry.replaces}` : ""}`,
  );
  const rows: unknown[] = [];
  if (others.length)
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`tm:rules:${entry.key}:more:${slug(text)}`)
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
    );
  rows.push(
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(rulesLink(text))
      .toJSON(),
  );
  return richMessage(escapeMarkdown(entry.title), lines, rows as MessageRows);
}

const noMatch = (text: string) =>
  richMessage("No rules found", [], [
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(rulesLink(text))
      .toJSON(),
  ] as MessageRows);

const searchText = (i: Interaction) => {
  const value = i.data?.options?.find((o) => o.name === "search")?.value;
  return typeof value === "string" ? value : "";
};

/** `/rules search:`, ephemeral: the best match, the others in More…. */
export function rulesCommand(core: Core, i: Interaction) {
  const text = searchText(i);
  const entries = readable(core);
  const wanted = text.trim().toLowerCase();
  const matches = rank(entries, text);
  const first =
    entries.find((e) => e.title.toLowerCase() === wanted) ?? matches[0];
  if (!first) return privateMessage(noMatch(text));
  return privateMessage(
    card(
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
  if (!chosen) throw new InputError("This rule is no longer listed.");
  const others = rank(entries, query).filter((e) => e.key !== key);
  const withFirst = others.some((e) => e.key === target.subject)
    ? others
    : [...others, ...entries.filter((e) => e.key === target.subject)];
  return {
    type: 7,
    data: card(chosen, withFirst, query),
  };
}

/** The autocomplete result: up to 25 rule titles that match what is typed. */
export function rulesAutocomplete(core: Core, i: Interaction) {
  const choices = rank(readable(core), searchText(i))
    .slice(0, MAX)
    .map((e) => ({ name: e.title, value: e.title }));
  return { type: 8, data: { choices } };
}
