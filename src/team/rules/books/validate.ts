import { Temporal } from "@js-temporal/polyfill";
import { RULE_TOPICS } from "../seed/types";
import {
  checkValue,
  FLOOR_FIELDS,
  keysOf,
  type RuleKey,
  VALUE_KEYS,
} from "../values";
import { FEATURES } from "./books";
import type { BookDescriptor, Revision, RevisionFile } from "./types";

/** Every rule the validator reports, by name; each problem names the one rule it breaks. */
export const VALIDATOR_RULES = [
  // Registry
  "book-id",
  "book-repeated",
  "book-name",
  "book-kind",
  "national-parent",
  "parent-missing",
  "member-parent",
  "league-parent",
  "rule-format-pattern",
  "league-decides-unknown",
  "league-decides-repeated",
  "links-required",
  // Any field
  "fields",
  "link",
  "number",
  "date",
  "text",
  "quote",
  "control-character",
  "rule-number",
  "rule-format",
  // A revision file
  "file-name",
  "file-repeated",
  "name-mismatch",
  "schema-version",
  "edition",
  "review-after-start",
  "documents-list",
  "document-id",
  "sha256",
  "doc-unknown",
  "page-offset",
  "no-rule-format",
  "claims-object",
  "unknown-key",
  "missing-key",
  "claim-kind",
  "value-shape",
  "floor-flag",
  "floor-shape",
  "inherit-flag",
  "national-inherit",
  "league-decides-inherit",
  "unset-flag",
  "league-decides-flag",
  "league-decides-unset",
  "entries-list",
  "entry-key",
  "entry-repeated",
  "topic",
  "gaps-list",
  "feature",
  "gap-key",
  "gap-key-unset",
  "notes-list",
  // Dates within a book
  "earliest-null",
  "second-null",
  "tie",
  "edition-interrupted",
  "revision-order",
  // Across the chain
  "inherit-no-parent",
  "below-floor",
  "unset-under-floor",
  "overrides",
] as const;
export type ValidatorRule = (typeof VALIDATOR_RULES)[number];
export type Problem = { rule: ValidatorRule; text: string };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const has = (v: Json, key: string) => Object.hasOwn(v, key);

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EDITION = /^[A-Za-z0-9]+([.-][A-Za-z0-9]+)*$/;
const FILE = /^([a-z0-9-]+)\/([^/]+)-r([1-9][0-9]*)\.json$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** Quotation marks and their look-alikes: summaries are our own words, so they never quote (design 5). U+2019 is the apostrophe. */
const QUOTES = /["“”„‟«»＂‘‚‛‹›″‶〝〞〟「」『』]/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
/** A guard on walking `extends`; the kind rules already cap a chain at three books. */
const MAX_DEPTH = 3;
/** Sorts after every date: the open end of the latest revision. */
const LATER = "~";

const REVISION_FIELDS = [
  "schemaVersion",
  "edition",
  "revision",
  "effectiveFrom",
  "reviewBy",
  "documents",
  "claims",
  "entries",
  "gaps",
  "notes",
];

/** One file's problems: each `path: message`, under the rule it breaks. */
class Problems {
  list: Problem[] = [];
  constructor(private file: string) {}
  add(rule: ValidatorRule, path: string, message: string) {
    this.list.push({
      rule,
      text: `${this.file}${path ? ` ${path}` : ""}: ${message}`,
    });
  }
  /** The object when it has exactly these own fields (optional ones may be absent). */
  fields(
    v: unknown,
    path: string,
    required: string[],
    optional: string[] = [],
  ) {
    if (!isObject(v)) {
      this.add("fields", path, "needs an object");
      return null;
    }
    let ok = true;
    for (const key of Object.keys(v))
      if (!required.includes(key) && !optional.includes(key)) {
        this.add("fields", path, `extra field ${key}`);
        ok = false;
      }
    for (const key of required)
      if (!has(v, key)) {
        this.add("fields", path, `missing ${key}`);
        ok = false;
      }
    return ok ? v : null;
  }
  whole(v: unknown, path: string, min: number, max: number): v is number {
    if (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max)
      return true;
    this.add("number", path, `needs a whole number from ${min} to ${max}`);
    return false;
  }
  date(v: unknown, path: string): v is string {
    if (typeof v === "string" && DATE.test(v))
      try {
        Temporal.PlainDate.from(v, { overflow: "reject" });
        return true;
      } catch {}
    this.add("date", path, "needs a YYYY-MM-DD date");
    return false;
  }
  url(v: unknown, path: string) {
    try {
      if (typeof v === "string" && new URL(v).protocol === "https:") return;
    } catch {}
    this.add("link", path, "needs an https link");
  }
  /** Our own short words: never quoted, never long, no control characters. */
  text(v: unknown, path: string, max: number) {
    if (typeof v !== "string" || !v.trim() || v.length > max)
      this.add("text", path, `needs text of 1 to ${max} characters`);
    else if (QUOTES.test(v)) this.add("quote", path, "has a quotation mark");
    else if (CONTROL.test(v))
      this.add("control-character", path, "has a control character");
  }
  rule(v: unknown, path: string, format: RegExp | null) {
    if (typeof v !== "string" || !v || v.length > 40)
      this.add("rule-number", path, "needs a rule number");
    else if (format && !format.test(v))
      this.add(
        "rule-format",
        path,
        `rule ${v} does not match the book's ruleFormat`,
      );
  }
}

const formatOf = (book: BookDescriptor): RegExp | null => {
  if (book.ruleFormat === null) return null;
  try {
    return new RegExp(`^(?:${book.ruleFormat})$`);
  } catch {
    return null;
  }
};

function checkRegistry(books: readonly BookDescriptor[]): Problem[] {
  const p = new Problems("books.ts");
  const byId = new Map<string, BookDescriptor>();
  for (const book of books) {
    if (typeof book.id !== "string" || !SLUG.test(book.id))
      p.add("book-id", String(book.id), "needs a lowercase id");
    if (byId.has(book.id))
      p.add("book-repeated", book.id, "is registered twice");
    byId.set(book.id, book);
  }
  for (const book of books) {
    const at = book.id;
    if (typeof book.name !== "string" || !book.name)
      p.add("book-name", `${at}.name`, "needs a name");
    const parent = book.extends === null ? null : byId.get(book.extends);
    if (book.kind === "national") {
      if (book.extends !== null)
        p.add(
          "national-parent",
          `${at}.extends`,
          "a national book has no parent",
        );
    } else if (book.kind === "member" || book.kind === "league") {
      if (!parent)
        p.add(
          "parent-missing",
          `${at}.extends`,
          `parent ${book.extends} is not registered`,
        );
      else if (book.kind === "member" && parent.kind !== "national")
        p.add(
          "member-parent",
          `${at}.extends`,
          "a member book extends a national book",
        );
      else if (book.kind === "league" && parent.kind === "league")
        p.add(
          "league-parent",
          `${at}.extends`,
          "a league book extends a national or member book",
        );
    } else p.add("book-kind", `${at}.kind`, "needs national, member or league");
    if (book.ruleFormat !== null && !formatOf(book))
      p.add("rule-format-pattern", `${at}.ruleFormat`, "needs a valid pattern");
    if (book.links !== null) {
      const links = p.fields(book.links, `${at}.links`, ["page"]);
      if (links) p.url(links.page, `${at}.links.page`);
    }
    const waiting = new Set<string>();
    for (const key of book.leagueDecides) {
      if (!(VALUE_KEYS as readonly string[]).includes(key))
        p.add(
          "league-decides-unknown",
          `${at}.leagueDecides`,
          `unknown key ${key}`,
        );
      else if (waiting.has(key))
        p.add(
          "league-decides-repeated",
          `${at}.leagueDecides`,
          `repeats ${key}`,
        );
      waiting.add(key);
    }
  }
  return p.list;
}

/** A revision file's own rules; the parsed revision when it has none. */
function checkRevision(
  file: string,
  book: BookDescriptor,
  data: unknown,
): { problems: Problem[]; revision: Revision | null } {
  const p = new Problems(file);
  const r = p.fields(data, "", REVISION_FIELDS);
  if (!r) return { problems: p.list, revision: null };
  const keys = keysOf(r.schemaVersion);
  if (!keys)
    p.add(
      "schema-version",
      "schemaVersion",
      `${String(r.schemaVersion)} has no reader`,
    );
  if (
    typeof r.edition !== "string" ||
    !EDITION.test(r.edition) ||
    r.edition.length > 40
  )
    p.add(
      "edition",
      "edition",
      "needs a label of letters, digits, dots and dashes",
    );
  p.whole(r.revision, "revision", 1, 999);
  if (r.effectiveFrom !== null) p.date(r.effectiveFrom, "effectiveFrom");
  if (
    p.date(r.reviewBy, "reviewBy") &&
    typeof r.effectiveFrom === "string" &&
    r.reviewBy <= r.effectiveFrom
  )
    p.add("review-after-start", "reviewBy", "needs a date after effectiveFrom");

  /** Each document's page offset by id; the first is also under "". */
  const offsets = new Map<string, number | null>();
  if (!Array.isArray(r.documents) || !r.documents.length)
    p.add("documents-list", "documents", "needs a list of at least one");
  else
    r.documents.forEach((d, i) => {
      const at = `documents[${i}]`;
      const doc = p.fields(d, at, ["id", "url", "sha256", "pageOffset"]);
      if (!doc) return;
      if (
        typeof doc.id !== "string" ||
        !SLUG.test(doc.id) ||
        offsets.has(doc.id)
      )
        p.add("document-id", `${at}.id`, "needs a lowercase id of its own");
      p.url(doc.url, `${at}.url`);
      if (typeof doc.sha256 !== "string" || !SHA256.test(doc.sha256))
        p.add("sha256", `${at}.sha256`, "needs a lowercase SHA-256");
      const offset = p.whole(doc.pageOffset, `${at}.pageOffset`, -2000, 2000)
        ? doc.pageOffset
        : null;
      offsets.set(String(doc.id), offset);
      if (i === 0) offsets.set("", offset);
    });

  if (book.ruleFormat === null)
    p.add("no-rule-format", "", `book ${book.id} has no ruleFormat`);
  const format = formatOf(book);
  /** A rule, its page, and the document it is in, which must hold that page. */
  const cite = (c: Json, at: string) => {
    p.rule(c.rule, `${at}.rule`, format);
    const doc = has(c, "doc") ? c.doc : "";
    if (has(c, "doc") && (typeof doc !== "string" || !doc || !offsets.has(doc)))
      p.add("doc-unknown", `${at}.doc`, `${String(doc)} is not in documents`);
    if (!p.whole(c.page, `${at}.page`, 1, 2000)) return;
    const offset = offsets.get(String(doc));
    if (typeof offset === "number" && c.page + offset < 1)
      p.add(
        "page-offset",
        `${at}.page`,
        `page ${c.page} is before the document's first page`,
      );
  };
  /** Optional rule and page come together, so every cited rule links to its page. */
  const citeIfAny = (c: Json, at: string) => {
    if (has(c, "rule") || has(c, "page") || has(c, "doc")) cite(c, at);
  };
  const flag = (
    v: Json,
    key: string,
    at: string,
    rule: ValidatorRule,
    absent = false,
  ) => {
    if (has(v, key) && v[key] !== true)
      p.add(rule, `${at}.${key}`, absent ? "is true or absent" : "is true");
  };

  const claims = isObject(r.claims) ? r.claims : null;
  if (!claims) p.add("claims-object", "claims", "needs an object");
  if (claims && keys) {
    for (const key of Object.keys(claims))
      if (!(keys as readonly string[]).includes(key))
        p.add("unknown-key", `claims.${key}`, "unknown key");
    for (const key of keys) {
      const at = `claims.${key}`;
      if (!has(claims, key)) {
        p.add("missing-key", at, "missing: claim a value, inherit or unset");
        continue;
      }
      const c = claims[key];
      const waits = book.leagueDecides.includes(key);
      if (isObject(c) && has(c, "value")) {
        const v = p.fields(c, at, ["value", "rule", "page"], ["doc", "floor"]);
        if (!v) continue;
        const need = checkValue(key, v.value, Number(r.schemaVersion));
        if (need) p.add("value-shape", `${at}.value`, `needs ${need}`);
        cite(v, at);
        flag(v, "floor", at, "floor-flag", true);
        if (v.floor === true && !FLOOR_FIELDS[key])
          p.add(
            "floor-shape",
            `${at}.floor`,
            "only a single-number value has a floor",
          );
      } else if (isObject(c) && has(c, "inherit")) {
        const v = p.fields(c, at, ["inherit"], ["rule", "page", "doc"]);
        if (!v) continue;
        flag(v, "inherit", at, "inherit-flag");
        if (book.kind === "national" || book.extends === null)
          p.add("national-inherit", at, "a national book cannot inherit");
        if (waits)
          p.add(
            "league-decides-inherit",
            at,
            "the league decides this key: never inherit",
          );
        citeIfAny(v, at);
      } else if (isObject(c) && has(c, "unset")) {
        const v = p.fields(
          c,
          at,
          ["unset"],
          ["leagueDecides", "rule", "page", "doc"],
        );
        if (!v) continue;
        flag(v, "unset", at, "unset-flag");
        flag(v, "leagueDecides", at, "league-decides-flag", true);
        if (waits && v.leagueDecides !== true)
          p.add(
            "league-decides-unset",
            at,
            "the league decides this key: unset needs leagueDecides",
          );
        citeIfAny(v, at);
      } else p.add("claim-kind", at, "needs a value, inherit or unset claim");
    }
  }

  if (!Array.isArray(r.entries))
    p.add("entries-list", "entries", "needs a list");
  else {
    const seen = new Set<unknown>();
    r.entries.forEach((e, i) => {
      const at = `entries[${i}]`;
      const v = p.fields(
        e,
        at,
        ["key", "topic", "title", "summary", "rule", "page"],
        ["doc", "leagueDecides", "overrides", "varies"],
      );
      if (!v) return;
      if (typeof v.key !== "string" || !SLUG.test(v.key))
        p.add("entry-key", `${at}.key`, "needs a lowercase key");
      else if (seen.has(v.key))
        p.add("entry-repeated", `${at}.key`, `repeats ${v.key}`);
      seen.add(v.key);
      if (!(RULE_TOPICS as readonly unknown[]).includes(v.topic))
        p.add("topic", `${at}.topic`, "needs a known topic");
      p.text(v.title, `${at}.title`, 60);
      p.text(v.summary, `${at}.summary`, 300);
      cite(v, at);
      flag(v, "leagueDecides", at, "league-decides-flag", true);
      if (
        has(v, "overrides") &&
        (typeof v.overrides !== "string" || !SLUG.test(v.overrides))
      )
        p.add("overrides", `${at}.overrides`, "needs an ancestor's entry key");
      if (
        has(v, "varies") &&
        (!Array.isArray(v.varies) ||
          !v.varies.length ||
          v.varies.some((key) => typeof key !== "string" || !SLUG.test(key)) ||
          new Set(v.varies).size !== v.varies.length)
      ) {
        p.add(
          "overrides",
          `${at}.varies`,
          "needs distinct ancestor entry keys",
        );
      }
    });
  }
  if (!Array.isArray(r.gaps)) p.add("gaps-list", "gaps", "needs a list");
  else
    r.gaps.forEach((g, i) => {
      const at = `gaps[${i}]`;
      const v = p.fields(
        g,
        at,
        ["label", "rule", "page", "feature"],
        ["doc", "keys"],
      );
      if (!v) return;
      p.text(v.label, `${at}.label`, 80);
      cite(v, at);
      if (!(FEATURES as readonly unknown[]).includes(v.feature))
        p.add(
          "feature",
          `${at}.feature`,
          `${String(v.feature)} is not in FEATURES`,
        );
      if (!has(v, "keys")) return;
      const named = Array.isArray(v.keys) ? v.keys : [];
      if (!named.length) p.add("gap-key", `${at}.keys`, "needs a list of keys");
      named.forEach((key, j) => {
        if (
          !(keys as readonly unknown[] | null)?.includes(key) ||
          named.indexOf(key) !== j
        )
          p.add(
            "gap-key",
            `${at}.keys[${j}]`,
            `${String(key)} is unknown or repeated`,
          );
        else if (
          claims &&
          !(
            isObject(claims[key as string]) &&
            has(claims[key as string] as Json, "unset")
          )
        )
          p.add(
            "gap-key-unset",
            `${at}.keys[${j}]`,
            `claims.${String(key)} needs unset until the feature exists`,
          );
      });
    });
  if (!Array.isArray(r.notes)) p.add("notes-list", "notes", "needs a list");
  else
    r.notes.forEach((n, i) => {
      p.text(n, `notes[${i}]`, 300);
    });

  return {
    problems: p.list,
    revision: p.list.length ? null : (r as unknown as Revision),
  };
}

type Filed = { file: string; revision: Revision };
type Dated = Filed & { from: string; to: string };

/** Each book's revisions in date order, with the period each is in force: [from, to), "" for the open start. */
function periods(revisions: readonly Filed[]): Dated[] {
  const sorted = [...revisions].sort((a, b) =>
    (a.revision.effectiveFrom ?? "") < (b.revision.effectiveFrom ?? "")
      ? -1
      : 1,
  );
  return sorted.map((r, i) => ({
    ...r,
    from: r.revision.effectiveFrom ?? "",
    to: sorted[i + 1]?.revision.effectiveFrom ?? LATER,
  }));
}

function checkDates(book: BookDescriptor, dated: Dated[]): Problem[] {
  const out: Problem[] = [];
  const add = (rule: ValidatorRule, text: string) => out.push({ rule, text });
  const [first] = dated;
  if (!first) return out;
  if (first.revision.effectiveFrom !== null)
    add(
      "earliest-null",
      `${first.file}: the earliest revision needs effectiveFrom null`,
    );
  let prev = first;
  for (const d of dated.slice(1)) {
    if (d.revision.effectiveFrom === null)
      add(
        "second-null",
        `${d.file}: only the earliest revision has effectiveFrom null`,
      );
    else if (d.revision.effectiveFrom === prev.revision.effectiveFrom)
      add("tie", `${d.file}: shares effectiveFrom with ${prev.file}`);
    prev = d;
  }
  const editions = new Map<string, Dated[]>();
  let last = "";
  for (const d of dated) {
    const list = editions.get(d.revision.edition);
    if (list && d.revision.edition !== last)
      add(
        "edition-interrupted",
        `${d.file}: edition ${d.revision.edition} is interrupted by another`,
      );
    editions.set(d.revision.edition, [...(list ?? []), d]);
    last = d.revision.edition;
  }
  for (const [edition, list] of editions) {
    const at = list.findIndex((d, i) => d.revision.revision !== i + 1);
    const d = list[at];
    if (d)
      add(
        "revision-order",
        `${d.file}: revisions of ${edition} run 1 up in effectiveFrom order; this is r${d.revision.revision} in place ${at + 1}`,
      );
  }
  if (!book.links)
    add(
      "links-required",
      `books.ts ${book.id}.links: a book with revisions needs links`,
    );
  return out;
}

export type Floor = { value: number; file: string };

/** The books from `id` up its `extends` chain. */
function chainFrom(
  byId: ReadonlyMap<string, BookDescriptor>,
  id: string | null,
): string[] {
  const out: string[] = [];
  for (let at = id; at !== null && out.length <= MAX_DEPTH; )
    if (out.includes(at)) break;
    else {
      out.push(at);
      at = byId.get(at)?.extends ?? null;
    }
  return out;
}

/** The revision of a book in force on `date` ("" is before every dated revision). */
const atDate = (list: readonly Dated[], date: string) =>
  list.find((d) => d.from <= date && date < d.to);

/** The highest floor on `key` that a book in `chain` has in force on `date`, whatever the claims between them. */
function highestFloor(
  dated: ReadonlyMap<string, readonly Dated[]>,
  chain: readonly string[],
  key: RuleKey,
  date: string,
): Floor | null {
  const field = FLOOR_FIELDS[key];
  let best: Floor | null = null;
  if (!field) return best;
  for (const id of chain) {
    const d = atDate(dated.get(id) ?? [], date);
    const claim = d?.revision.claims[key];
    if (d && claim && "value" in claim && claim.floor) {
      const value = (claim.value as Json)[field] as number;
      if (!best || value > best.value) best = { value, file: d.file };
    }
  }
  return best;
}

/**
 * The highest floor on `key` in force on `date` from `bookId` and every book it
 * extends, whatever each book claims: one rule for the validator and for an
 * override's floor check (design 2.7). `date` is `YYYY-MM-DD`.
 */
export function floorInForce(
  books: readonly BookDescriptor[],
  revisions: readonly (Filed & { book: string })[],
  bookId: string,
  key: RuleKey,
  date: string,
): Floor | null {
  const byId = new Map(books.map((book) => [book.id as string, book]));
  const chain = chainFrom(byId, bookId);
  const dated = new Map(
    chain.map((id) => [id, periods(revisions.filter((r) => r.book === id))]),
  );
  return highestFloor(dated, chain, key, date);
}

/**
 * Every rule of rulebook design 2.1, 2.6, 2.7 and 2.8 over the registry and
 * the revision files. Returns the problems, empty when the data is sound.
 */
export function validateBooks(
  books: readonly BookDescriptor[],
  files: readonly RevisionFile[],
): Problem[] {
  const problems = checkRegistry(books);
  const byId = new Map(books.map((book) => [book.id as string, book]));
  const parsed = new Map<string, Filed[]>();
  const paths = new Set<string>();
  /** Books with a file that failed its own rules: their dates and chains are not checked further, so one fault is reported once. */
  const broken = new Set<string>();

  for (const { path, data } of files) {
    const match = FILE.exec(path);
    const book = match && byId.get(match[1] ?? "");
    if (!match || !book) {
      problems.push({
        rule: "file-name",
        text: `${path}: needs <registered book>/<edition>-r<n>.json`,
      });
      continue;
    }
    if (paths.has(path)) {
      problems.push({
        rule: "file-repeated",
        text: `${path}: is listed twice`,
      });
      broken.add(book.id);
      continue;
    }
    paths.add(path);
    const { problems: own, revision } = checkRevision(path, book, data);
    problems.push(...own);
    if (!revision) {
      broken.add(book.id);
      continue;
    }
    if (
      revision.edition !== match[2] ||
      revision.revision !== Number(match[3])
    ) {
      problems.push({
        rule: "name-mismatch",
        text: `${path}: name needs ${revision.edition}-r${revision.revision}.json`,
      });
      broken.add(book.id);
      continue;
    }
    parsed.set(book.id, [
      ...(parsed.get(book.id) ?? []),
      { file: path, revision },
    ]);
  }

  const dated = new Map<string, Dated[]>();
  for (const book of books) {
    const list = periods(parsed.get(book.id) ?? []);
    dated.set(book.id, list);
    if (!broken.has(book.id)) problems.push(...checkDates(book, list));
  }

  for (const book of books) {
    const chain = chainFrom(byId, book.id);
    if (chain.some((id) => broken.has(id))) continue;
    const ancestors = chain.slice(1);
    const parents = dated.get(book.extends ?? "") ?? [];
    for (const d of dated.get(book.id) ?? []) {
      /** Each date in [from, to) on which this revision or an ancestor's starts. */
      const dates = [
        d.from,
        ...ancestors
          .flatMap((id) => (dated.get(id) ?? []).map((a) => a.from))
          .filter((from) => d.from < from && from < d.to),
      ].sort();
      const when = (date: string) =>
        date === d.from
          ? ""
          : ` from ${date}: add a revision of ${book.id} on that date`;
      for (const [key, claim] of Object.entries(d.revision.claims) as [
        RuleKey,
        Revision["claims"][RuleKey],
      ][]) {
        if (!claim) continue;
        if ("inherit" in claim && !parents.length)
          problems.push({
            rule: "inherit-no-parent",
            text: `${d.file} claims.${key}: inherits, but ${book.extends} has no revision in force`,
          });
        const field = FLOOR_FIELDS[key];
        if (!field || "inherit" in claim) continue;
        const reported = new Set<string>();
        for (const date of dates) {
          const floor = highestFloor(dated, ancestors, key, date);
          if (!floor || reported.has(floor.file)) continue;
          if ("unset" in claim) {
            reported.add(floor.file);
            problems.push({
              rule: "unset-under-floor",
              text: `${d.file} claims.${key}: is unset under the floor of ${floor.value} in ${floor.file}${when(date)}; claim inherit or a value of at least ${floor.value}`,
            });
          } else {
            const value = (claim.value as Json)[field] as number;
            if (value >= floor.value) continue;
            reported.add(floor.file);
            problems.push({
              rule: "below-floor",
              text: `${d.file} claims.${key}: ${value} is below the floor of ${floor.value} in ${floor.file}${when(date)}`,
            });
          }
        }
      }
      d.revision.entries.forEach((entry, i) => {
        const related = [
          ...(entry.overrides
            ? [{ field: "overrides", key: entry.overrides }]
            : []),
          ...(entry.varies ?? []).map((key) => ({ field: "varies", key })),
        ];
        for (const { field, key } of related) {
          const missing = dates.find(
            (date) =>
              !ancestors.some((id) =>
                atDate(dated.get(id) ?? [], date)?.revision.entries.some(
                  (parent) => parent.key === key,
                ),
              ),
          );
          if (missing !== undefined)
            problems.push({
              rule: "overrides",
              text: `${d.file} entries[${i}].${field}: no ancestor has entry ${key} in force${missing === d.from ? "" : ` from ${missing}`}`,
            });
        }
      });
    }
  }
  return problems;
}
