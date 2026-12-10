import { Temporal } from "@js-temporal/polyfill";
import { RULE_TOPICS } from "../seed/types";
import { checkValue, FLOOR_FIELDS, keysOf, VALUE_KEYS } from "../values";
import { FEATURES } from "./books";
import type { BookDescriptor, Revision, RevisionFile } from "./types";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EDITION = /^[A-Za-z0-9]+([.-][A-Za-z0-9]+)*$/;
const FILE = /^([a-z0-9-]+)\/([^/]+)-r([1-9][0-9]*)\.json$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** Quotation marks: summaries are our own words, so they never quote (design 5). */
const QUOTES = /["“”„‟«»]/;
const MAX_DEPTH = 3;
/** Sorts after every date: the open end of the latest revision. */
const LATER = "~";

const REVISION_FIELDS = [
  "schemaVersion",
  "edition",
  "revision",
  "effectiveFrom",
  "reviewBy",
  "document",
  "claims",
  "entries",
  "gaps",
  "notes",
];

/** One file's problems: each `path: message`. */
class Problems {
  list: string[] = [];
  constructor(private file: string) {}
  add(path: string, message: string) {
    this.list.push(`${this.file}${path ? ` ${path}` : ""}: ${message}`);
  }
  /** The object when it has exactly these fields (optional ones may be absent). */
  fields(
    v: unknown,
    path: string,
    required: string[],
    optional: string[] = [],
  ) {
    if (!isObject(v)) {
      this.add(path, "needs an object");
      return null;
    }
    let ok = true;
    for (const key of Object.keys(v))
      if (!required.includes(key) && !optional.includes(key)) {
        this.add(path, `extra field ${key}`);
        ok = false;
      }
    for (const key of required)
      if (!(key in v)) {
        this.add(path, `missing ${key}`);
        ok = false;
      }
    return ok ? v : null;
  }
  whole(v: unknown, path: string, min: number, max: number) {
    if (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max)
      return true;
    this.add(path, `needs a whole number from ${min} to ${max}`);
    return false;
  }
  date(v: unknown, path: string): v is string {
    if (typeof v === "string" && DATE.test(v))
      try {
        Temporal.PlainDate.from(v, { overflow: "reject" });
        return true;
      } catch {}
    this.add(path, "needs a YYYY-MM-DD date");
    return false;
  }
  url(v: unknown, path: string) {
    try {
      if (typeof v === "string" && new URL(v).protocol === "https:") return;
    } catch {}
    this.add(path, "needs an https link");
  }
  /** Our own short words: never quoted, never long. */
  text(v: unknown, path: string, max: number) {
    if (typeof v !== "string" || !v.trim() || v.length > max)
      this.add(path, `needs text of 1 to ${max} characters`);
    else if (QUOTES.test(v)) this.add(path, "has a quotation mark");
  }
  rule(v: unknown, path: string, format: RegExp | null) {
    if (typeof v !== "string" || !v || v.length > 40)
      this.add(path, "needs a rule number");
    else if (format && !format.test(v))
      this.add(path, `rule ${v} does not match the book's ruleFormat`);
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

function checkRegistry(books: readonly BookDescriptor[]): string[] {
  const p = new Problems("books.ts");
  const byId = new Map<string, BookDescriptor>();
  for (const book of books) {
    if (typeof book.id !== "string" || !SLUG.test(book.id))
      p.add(String(book.id), "needs a lowercase id");
    if (byId.has(book.id)) p.add(book.id, "is registered twice");
    byId.set(book.id, book);
  }
  for (const book of books) {
    const at = book.id;
    if (typeof book.name !== "string" || !book.name)
      p.add(`${at}.name`, "needs a name");
    const parent = book.extends === null ? null : byId.get(book.extends);
    if (book.kind === "national") {
      if (book.extends !== null)
        p.add(`${at}.extends`, "a national book has no parent");
    } else if (book.kind === "member" || book.kind === "league") {
      if (!parent)
        p.add(`${at}.extends`, `parent ${book.extends} is not registered`);
      else if (book.kind === "member" && parent.kind !== "national")
        p.add(`${at}.extends`, "a member book extends a national book");
      else if (book.kind === "league" && parent.kind === "league")
        p.add(
          `${at}.extends`,
          "a league book extends a national or member book",
        );
    } else p.add(`${at}.kind`, "needs national, member or league");
    const chain = new Set<string>();
    for (
      let step: BookDescriptor | undefined = book;
      step && !chain.has(step.id);
      step = step.extends === null ? undefined : byId.get(step.extends)
    )
      chain.add(step.id);
    if (chain.size > MAX_DEPTH)
      p.add(`${at}.extends`, `a chain is at most ${MAX_DEPTH} books`);
    if (book.ruleFormat !== null && !formatOf(book))
      p.add(`${at}.ruleFormat`, "needs a valid pattern");
    if (book.links !== null) {
      const links = p.fields(book.links, `${at}.links`, ["page", "document"]);
      if (links) {
        p.url(links.page, `${at}.links.page`);
        p.url(links.document, `${at}.links.document`);
      }
    }
    const waiting = new Set<string>();
    for (const key of book.leagueDecides) {
      if (!(VALUE_KEYS as readonly string[]).includes(key) || waiting.has(key))
        p.add(`${at}.leagueDecides`, `unknown or repeated key ${key}`);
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
): { problems: string[]; revision: Revision | null } {
  const p = new Problems(file);
  const r = p.fields(data, "", REVISION_FIELDS);
  if (!r) return { problems: p.list, revision: null };
  const keys = keysOf(r.schemaVersion);
  if (!keys) p.add("schemaVersion", `${String(r.schemaVersion)} has no reader`);
  if (
    typeof r.edition !== "string" ||
    !EDITION.test(r.edition) ||
    r.edition.length > 40
  )
    p.add("edition", "needs a label of letters, digits, dots and dashes");
  p.whole(r.revision, "revision", 1, 999);
  if (r.effectiveFrom !== null) p.date(r.effectiveFrom, "effectiveFrom");
  if (
    p.date(r.reviewBy, "reviewBy") &&
    typeof r.effectiveFrom === "string" &&
    r.reviewBy <= r.effectiveFrom
  )
    p.add("reviewBy", "needs a date after effectiveFrom");
  const doc = p.fields(r.document, "document", ["url", "sha256", "pageOffset"]);
  if (doc) {
    p.url(doc.url, "document.url");
    if (typeof doc.sha256 !== "string" || !SHA256.test(doc.sha256))
      p.add("document.sha256", "needs a lowercase SHA-256");
    p.whole(doc.pageOffset, "document.pageOffset", 0, 2000);
  }

  if (book.ruleFormat === null) p.add("", `book ${book.id} has no ruleFormat`);
  const format = formatOf(book);
  const page = (v: unknown, at: string) => p.whole(v, at, 1, 2000);
  /** Optional rule and page come together, so every cited rule links to its page. */
  const citation = (c: Json, at: string) => {
    if (!("rule" in c) && !("page" in c)) return;
    p.rule(c.rule, `${at}.rule`, format);
    page(c.page, `${at}.page`);
  };

  const claims = isObject(r.claims) ? r.claims : null;
  if (!claims) p.add("claims", "needs an object");
  if (claims && keys) {
    for (const key of Object.keys(claims))
      if (!(keys as readonly string[]).includes(key))
        p.add(`claims.${key}`, "unknown key");
    for (const key of keys) {
      const at = `claims.${key}`;
      if (!(key in claims)) {
        p.add(at, "missing: claim a value, inherit or unset");
        continue;
      }
      const c = claims[key];
      const waits = book.leagueDecides.includes(key);
      if (isObject(c) && "value" in c) {
        const v = p.fields(c, at, ["value", "rule", "page"], ["floor"]);
        if (!v) continue;
        const need = checkValue(key, v.value, Number(r.schemaVersion));
        if (need) p.add(`${at}.value`, `needs ${need}`);
        p.rule(v.rule, `${at}.rule`, format);
        page(v.page, `${at}.page`);
        if ("floor" in v) {
          if (v.floor !== true) p.add(`${at}.floor`, "is true or absent");
          else if (!FLOOR_FIELDS[key])
            p.add(`${at}.floor`, "only a single-number value has a floor");
        }
      } else if (isObject(c) && "inherit" in c) {
        const v = p.fields(c, at, ["inherit"], ["rule", "page"]);
        if (!v) continue;
        if (v.inherit !== true) p.add(`${at}.inherit`, "is true");
        if (book.kind === "national" || book.extends === null)
          p.add(at, "a national book cannot inherit");
        if (waits) p.add(at, "the league decides this key: never inherit");
        citation(v, at);
      } else if (isObject(c) && "unset" in c) {
        const v = p.fields(c, at, ["unset"], ["leagueDecides", "rule", "page"]);
        if (!v) continue;
        if (v.unset !== true) p.add(`${at}.unset`, "is true");
        if ("leagueDecides" in v && v.leagueDecides !== true)
          p.add(`${at}.leagueDecides`, "is true or absent");
        if (waits && v.leagueDecides !== true)
          p.add(at, "the league decides this key: unset needs leagueDecides");
        citation(v, at);
      } else p.add(at, "needs a value, inherit or unset claim");
    }
  }

  if (!Array.isArray(r.entries)) p.add("entries", "needs a list");
  else {
    const seen = new Set<unknown>();
    r.entries.forEach((e, i) => {
      const at = `entries[${i}]`;
      const v = p.fields(e, at, [
        "key",
        "topic",
        "title",
        "summary",
        "rule",
        "page",
      ]);
      if (!v) return;
      if (typeof v.key !== "string" || !SLUG.test(v.key))
        p.add(`${at}.key`, "needs a lowercase key");
      else if (seen.has(v.key)) p.add(`${at}.key`, `repeats ${v.key}`);
      seen.add(v.key);
      if (!(RULE_TOPICS as readonly unknown[]).includes(v.topic))
        p.add(`${at}.topic`, "needs a known topic");
      p.text(v.title, `${at}.title`, 80);
      p.text(v.summary, `${at}.summary`, 300);
      p.rule(v.rule, `${at}.rule`, format);
      page(v.page, `${at}.page`);
    });
  }
  if (!Array.isArray(r.gaps)) p.add("gaps", "needs a list");
  else
    r.gaps.forEach((g, i) => {
      const at = `gaps[${i}]`;
      const v = p.fields(g, at, ["label", "rule", "page", "feature"]);
      if (!v) return;
      p.text(v.label, `${at}.label`, 80);
      p.rule(v.rule, `${at}.rule`, format);
      page(v.page, `${at}.page`);
      if (!(FEATURES as readonly unknown[]).includes(v.feature))
        p.add(`${at}.feature`, `${String(v.feature)} is not in FEATURES`);
    });
  if (!Array.isArray(r.notes)) p.add("notes", "needs a list");
  else
    r.notes.forEach((n, i) => {
      p.text(n, `notes[${i}]`, 300);
    });

  return {
    problems: p.list,
    revision: p.list.length ? null : (r as unknown as Revision),
  };
}

type Dated = { file: string; revision: Revision; from: string; to: string };

/** Each book's revisions in date order, with the period each is in force: [from, to). */
function periods(revisions: { file: string; revision: Revision }[]): Dated[] {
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

function checkDates(book: BookDescriptor, dated: Dated[]): string[] {
  const out: string[] = [];
  const [first] = dated;
  if (!first) return out;
  if (first.revision.effectiveFrom !== null)
    out.push(`${first.file}: the earliest revision needs effectiveFrom null`);
  let prev = first;
  for (const d of dated.slice(1)) {
    if (d.revision.effectiveFrom === null)
      out.push(`${d.file}: only the earliest revision has effectiveFrom null`);
    else if (d.revision.effectiveFrom === prev.revision.effectiveFrom)
      out.push(`${d.file}: shares effectiveFrom with ${prev.file}`);
    prev = d;
  }
  const editions = new Map<string, Dated[]>();
  let last = "";
  for (const d of dated) {
    const list = editions.get(d.revision.edition);
    if (list && d.revision.edition !== last)
      out.push(
        `${d.file}: edition ${d.revision.edition} is interrupted by another`,
      );
    editions.set(d.revision.edition, [...(list ?? []), d]);
    last = d.revision.edition;
  }
  for (const [edition, list] of editions) {
    const at = list.findIndex((d, i) => d.revision.revision !== i + 1);
    const d = list[at];
    if (d)
      out.push(
        `${d.file}: revisions of ${edition} run 1 up in effectiveFrom order; this is r${d.revision.revision} in place ${at + 1}`,
      );
  }
  const latest = prev;
  if (!book.links)
    out.push(`books.ts ${book.id}.links: a book with revisions needs links`);
  else if (book.links.document !== latest.revision.document.url)
    out.push(
      `books.ts ${book.id}.links.document: needs the file of ${latest.file}`,
    );
  return out;
}

/**
 * Every rule of rulebook design 2.1, 2.6, 2.7 and 2.8 over the registry and
 * the revision files. Returns the problems, empty when the data is sound.
 */
export function validateBooks(
  books: readonly BookDescriptor[],
  files: readonly RevisionFile[],
): string[] {
  const problems = checkRegistry(books);
  const byId = new Map(books.map((book) => [book.id as string, book]));
  const parsed = new Map<string, { file: string; revision: Revision }[]>();
  const paths = new Set<string>();
  /** Books with a file that failed its own rules: their dates and chains are not checked further, so one fault is reported once. */
  const broken = new Set<string>();

  for (const { path, data } of files) {
    const match = FILE.exec(path);
    const book = match && byId.get(match[1] ?? "");
    if (!match || !book) {
      problems.push(`${path}: needs <registered book>/<edition>-r<n>.json`);
      continue;
    }
    if (paths.has(path)) {
      problems.push(`${path}: is listed twice`);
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
      problems.push(
        `${path}: name needs ${revision.edition}-r${revision.revision}.json`,
      );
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
  /** A book whose files, and its ancestors' files, all passed their own rules. */
  const sound = (id: string | null, depth = 0): boolean =>
    id === null ||
    (depth <= MAX_DEPTH &&
      !broken.has(id) &&
      sound(byId.get(id)?.extends ?? null, depth + 1));

  /** The parent revisions in force during [from, to), each with the overlap. */
  const inForce = (bookId: string | null, from: string, to: string) =>
    (bookId === null ? [] : (dated.get(bookId) ?? []))
      .filter((d) => d.from < to && from < d.to)
      .map((d) => ({
        ...d,
        from: d.from > from ? d.from : from,
        to: d.to < to ? d.to : to,
      }));

  /** Floors on a key above a book during [from, to), following inherit claims up the chain. */
  const floors = (
    bookId: string | null,
    key: string,
    from: string,
    to: string,
  ): { file: string; value: number }[] =>
    inForce(bookId, from, to).flatMap((d) => {
      const claim = d.revision.claims[key as keyof Revision["claims"]];
      const field = FLOOR_FIELDS[key as keyof typeof FLOOR_FIELDS];
      if (claim && "value" in claim && claim.floor && field)
        return [
          { file: d.file, value: (claim.value as Json)[field] as number },
        ];
      if (claim && "inherit" in claim)
        return floors(
          byId.get(bookId as string)?.extends ?? null,
          key,
          d.from,
          d.to,
        );
      return [];
    });

  for (const book of books)
    for (const d of sound(book.id) ? (dated.get(book.id) ?? []) : [])
      for (const [key, claim] of Object.entries(d.revision.claims)) {
        if (!claim) continue;
        if ("inherit" in claim) {
          const parents = inForce(book.extends, d.from, d.to);
          if (!parents.length)
            problems.push(
              `${d.file} claims.${key}: inherits, but ${book.extends} has no revision in force`,
            );
          for (const parent of parents)
            if (!(key in parent.revision.claims))
              problems.push(
                `${d.file} claims.${key}: inherits, but ${parent.file} does not claim it`,
              );
        }
        const field = FLOOR_FIELDS[key as keyof typeof FLOOR_FIELDS];
        if (!("value" in claim) || !field) continue;
        const value = (claim.value as Json)[field] as number;
        for (const floor of floors(book.extends, key, d.from, d.to))
          if (value < floor.value)
            problems.push(
              `${d.file} claims.${key}: ${value} is below the floor of ${floor.value} in ${floor.file}`,
            );
      }
  return problems;
}
