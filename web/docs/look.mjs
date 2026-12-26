// The look that the guides and the pages beside the home page share with it.
// Every rule and mark comes from the home page's own files. A page carries only
// the rules that its markup, or its script, can use.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const HOME = join(dirname(fileURLToPath(import.meta.url)), "../site/home");

/* ---------- Titles ---------- */

// How wide Archivo sets each letter at its narrowest and heaviest, in thousandths.
const LETTERS =
  "0123456789 !\"#$%&'()*+,-./:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~’–";
const WIDTHS =
  "444 371 427 440 435 437 445 396 432 445 110 266 396 499 400 742 566 213 389 389 369 528 222 240 222 278 222 222 528 528 528 424 688 530 498 513 509 462 402 543 513 263 453 510 432 705 518 554 485 554 509 469 475 503 490 729 500 481 475 389 278 389 528 380 198 443 440 421 440 428 287 415 437 228 232 462 228 649 437 433 440 440 296 400 293 437 414 638 448 408 383 389 204 389 528 204 310".split(
    " ",
  );
const width = (line) =>
  [...line].reduce((sum, letter) => {
    const at = LETTERS.indexOf(letter);
    if (at < 0) throw new Error(`No width for “${letter}” in “${line}”`);
    return sum + WIDTHS[at] / 1000 - 0.014 + (letter === " " ? 0.055 : 0);
  }, 0);

/** The fewest lines that hold `most` letters each, as even as they can be. A `|` sets the break. */
function lines(title, most) {
  if (title.includes("|")) return title.split("|");
  const set = (room) => {
    const out = [];
    for (const word of title.split(" ")) {
      const last = out.at(-1);
      if (last && `${last} ${word}`.length <= room)
        out[out.length - 1] = `${last} ${word}`;
      else out.push(word);
    }
    return out;
  };
  let best = set(most);
  for (let room = most - 1; room > 3; room -= 1) {
    const next = set(room);
    if (next.length > best.length) break;
    best = next;
  }
  return best;
}

// The sizes that a guide's title may take: two of nearly one length get the same.
const STEPS = Array.from({ length: 40 }, (_, at) => 90 / 1.16 ** at);
const step = (size) => STEPS.find((one) => one <= size);

/**
 * A title fills its slab: one break of the lines for a phone, one for wider.
 * A guide's title is `even`: it keeps room for the gear and takes one of the steps.
 */
export function poster(title, cap, even = false) {
  const cuts = [lines(title, even ? 14 : 16), lines(title, even ? 16 : 26)];
  const breaks = cuts.map((set) => {
    let at = 0;
    return new Set(
      set.slice(0, -1).map((line) => (at += line.split(" ").length)),
    );
  });
  const words = title.split(/[ |]/).map((word, at) => {
    const phone = breaks[0].has(at);
    const wide = breaks[1].has(at);
    const cut =
      phone && wide
        ? "<br>"
        : phone
          ? '<br class="on-phone">'
          : wide
            ? '<br class="on-wide">'
            : "";
    return `${at ? " " : ""}${cut}${word.replaceAll("&", "&amp;")}`;
  });
  const fills = (set) => {
    const size = 99 / Math.max(...set.map(width));
    return (even ? step(size) : size).toFixed(2);
  };
  // The lines share the height that the title may take of the window.
  const tall = (set) =>
    ((cap ?? (set.length > 2 ? 11.5 : 13)) / (0.8 * set.length)).toFixed(2);
  // A tail needs room above the next line.
  const lead = (set) =>
    set.slice(0, -1).some((line) => /[gjpqy]/.test(line))
      ? 0.9
      : set.length > 1
        ? 0.84
        : 0.8;
  return {
    html: `<span>${words.join("")}</span>`,
    style: `--p:${fills(cuts[0])};--w:${fills(cuts[1])};--pc:${tall(cuts[0])}svh;--wc:${tall(cuts[1])}svh;--pl:${lead(cuts[0])};--wl:${lead(cuts[1])}`,
    tail: /[gjpqy,;]/.test(cuts[1].at(-1)),
  };
}

/* ---------- Marks ---------- */

export function markup(name) {
  const svg = readFileSync(join(HOME, `art/mark-${name}.svg`), "utf8");
  return {
    box: svg.match(/viewBox="([^"]+)"/)[1],
    symbol: `<g id="mark-${name}">${svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")}</g>`,
  };
}

/* ---------- Style ---------- */

const home = postcss.parse(readFileSync(join(HOME, "home.css"), "utf8"));

/** Splits at commas outside brackets. */
function parts(text) {
  const out = [""];
  let depth = 0;
  for (const c of text) {
    if ("([".includes(c)) depth += 1;
    if (")]".includes(c)) depth -= 1;
    if (c === "," && !depth) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((one) => one.trim());
}

/** What a script or a hand can set on an element. */
const LIVE =
  /^(open|hidden|disabled|aria-[a-z]+|tabindex|data-(signal|busy|zoomed|live|reading|label))$/;

function reaches(selector, has) {
  let rest = selector;
  for (;;) {
    const at = /:{1,2}([a-z-]+)\(/.exec(rest);
    if (!at) break;
    let end = at.index + at[0].length;
    for (let depth = 1; depth; end += 1)
      depth += rest[end] === "(" ? 1 : rest[end] === ")" ? -1 : 0;
    const inner = rest.slice(at.index + at[0].length, end - 1);
    if (
      ["is", "where", "has"].includes(at[1]) &&
      !parts(inner).some((one) => reaches(one, has))
    )
      return false;
    rest = `${rest.slice(0, at.index)}${rest.slice(end)}`;
  }
  for (const [, name, , value] of rest.matchAll(
    /\[([\w-]+)(?:([~^$*|]?=)["']?([^"'\]]*)["']?[^\]]*)?\]/g,
  ))
    if (!LIVE.test(name) && !has.attribute(name, value)) return false;
  rest = rest.replace(/\[[^\]]*\]/g, "").replace(/:{1,2}[a-z-]+/g, "");
  for (const [, name] of rest.matchAll(/\.([\w-]+)/g))
    if (!/^is-/.test(name) && !has.class(name)) return false;
  for (const [, name] of rest.matchAll(/#([\w-]+)/g))
    if (!has.id(name)) return false;
  for (const [name] of rest
    .replace(/[.#][\w-]+/g, " ")
    .matchAll(/[a-z][\w-]*/gi))
    if (!has.tag(name.toLowerCase())) return false;
  return true;
}

/**
 * The home page's rules for this markup, in one layer below the page's own.
 * `apart` names what brings its own base rules, such as a component's example.
 */
export function homeStyles(html, apart = "") {
  return `@layer home{${prune(home, html, { apart, keep: KEPT })}}`;
}

/** A sheet's rules for this markup, or for what stands `within`. `script` names what it adds later. */
export function prune(
  source,
  html,
  { apart = "", within = "", keep, script = "" },
) {
  const classes = new Set(
    [...html.matchAll(/\sclass="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)),
  );
  const tags = new Set([...html.matchAll(/<([a-z][\w-]*)/g)].map((m) => m[1]));
  for (const tag of ["html", "body"]) tags.add(tag);
  for (const [, tag] of script.matchAll(/createElement\("(\w+)"\)/g))
    tags.add(tag);
  classes.add("sprite");
  const later = new Set(script.match(/[a-z][\w-]*/g));
  const has = {
    class: (name) => classes.has(name) || later.has(name),
    tag: (name) => tags.has(name),
    id: (name) => html.includes(` id="${name}"`),
    attribute: (name, value) =>
      value === undefined
        ? html.includes(` ${name}`)
        : new RegExp(
            `\\s${name}="[^"]*${value.replace(/[^\w-]/g, "\\$&")}`,
          ).test(html),
  };
  const sheet =
    typeof source === "string" ? postcss.parse(source) : source.clone();
  sheet.walkComments((comment) => comment.remove());
  sheet.walkRules((rule) => {
    if (/keyframes$/.test(rule.parent.name ?? "")) return;
    const kept = parts(rule.selector).filter((one) => reaches(one, has));
    if (!kept.length) return rule.remove();
    rule.selector = kept
      .map((one) =>
        apart && /^[a-z*]/.test(one) && !/[.#[]|^html|^body/.test(one)
          ? one.replace(/^[a-z0-9*][\w-]*/, `$&:not(${apart})`)
          : apart && one.startsWith(".prose ")
            ? one.replace(/(::[\w-]+)?$/, ":not(:where(fieldset *))$1")
            : within && !one.includes(within)
              ? `:where(${within}) ${one}`
              : one,
      )
      .join(",");
  });
  // Drop what nothing left can name: values, movements and faces.
  for (let again = true; again; ) {
    again = false;
    if (!keep) break;
    const text = sheet.toString();
    const named = new Set(
      [...text.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]),
    );
    sheet.walkDecls(/^--/, (decl) => {
      if (named.has(decl.prop) || keep.has(decl.prop)) return;
      decl.remove();
      again = true;
    });
    sheet.walkRules((rule) => {
      if (!rule.nodes.length) rule.remove();
    });
  }
  const text = sheet.toString();
  sheet.walkAtRules((rule) => {
    if (rule.name === "keyframes") {
      const uses = text.split(new RegExp(`\\b${rule.params}\\b`)).length - 1;
      if (uses < 2) rule.remove();
    } else if (rule.name === "font-face" && /Clock/.test(rule.toString())) {
      if (!tags.has("s-clock")) rule.remove();
    }
  });
  for (let again = true; again; ) {
    again = false;
    sheet.walkAtRules((rule) => {
      if (rule.nodes && !rule.nodes.length) {
        rule.remove();
        again = true;
      }
    });
  }
  return sheet.toString();
}

/** Values that the page's own sheet reads. */
const KEPT = new Set(
  "--accent --ink --block --focus --rule --raised --steel --snow --muted --danger --success --heading --body --ease --radius --tan --cut --slant --gap --rise --side --bar --safe-top --safe-bottom --mark-cut --t-body --t-small --t-lead --icon-size --icon-stroke --ground --warning --control-height".split(
    " ",
  ),
);
