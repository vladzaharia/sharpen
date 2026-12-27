import {
  ADD,
  ADD_EMAIL,
  CHANGE_NEEDS_DISCORD,
  CODE_LABEL,
  CODE_SENT_TO,
  EMAIL_LABEL,
  LINK_CHOICE,
  METHODS_WHO_SEES,
  REMOVE,
  REMOVE_BODY,
  REMOVE_EMAIL_TITLE,
  REPORT_LABEL,
  removeProviderTitle,
  SEND_AGAIN,
  SEND_CODE,
  SIGN_IN_METHODS_HEADING,
  USE_ANOTHER_EMAIL,
} from "../copy.ts";
import {
  DELETE_ACCOUNT,
  PINNED_ACCOUNT,
  REPORT_ABUSE,
} from "../core/app-head.ts";
import type { JerseyHint } from "../core/jerseys.ts";
import { HOME_ME } from "../core/player-paths.ts";
import { plateName } from "../core/sweater.ts";
import type { Shown } from "../core/theme.ts";
import { hostMode, publicUrl } from "../hosts.ts";
import type { PlayerIdentity } from "../player/registration.ts";
import { escapeHtml, shell, withGuild } from "../web-routes.ts";
import { CODE_SLOTS, type Emblem, sign } from "./art.ts";
import { SIGN_IN_METHODS } from "./methods.ts";
import type { Stage } from "./pages.ts";
import { breakLines } from "./pages.ts";
import type { OwnMethod } from "./self-routes.ts";

export const accountUrl = (origin: string) =>
  publicUrl(
    hostMode(new URL(origin).hostname) === "single"
      ? PINNED_ACCOUNT
      : "/signin",
    origin,
  );

/** Somebody's own account, and what they report and delete: their back on the stage, one task beside it. */
export type Person = {
  name: string;
  csrf: string;
  account?: {
    guild?: string;
    identity?: PlayerIdentity;
    server?: { name: string; icon: string | null; jersey?: JerseyHint };
  };
};
type Look = {
  theme?: Shown;
  /** The page belongs to Home. */
  home?: boolean;
};
/** Without rows they could not be read. */
export type Methods = { rows: OwnMethod[] | null; canChange: boolean };

const LINE = 120;
const DETAILS = 1200;
export const RECEIPT = 22;
const SERVER_RECORDS = `<p>A server you played in may still hold records that name you. Email <a href="mailto:support@sharpen.here">support@sharpen.here</a> to have them removed.</p>`;

const csrfField = (token: string) =>
  `<input type="hidden" name="csrf" value="${escapeHtml(token)}">`;
const button = (
  href: string,
  label: string,
  variant: "primary" | "secondary" | "quiet" = "secondary",
  icon = "",
) =>
  `<a class="button button--${variant}" href="${escapeHtml(href)}">${icon && sign(icon)}${escapeHtml(label)}</a>`;
const title = (text: string) => `<h1>${text}</h1>`;
const me = (inner: string, more = "") =>
  `<div class="me"${more}>${inner}</div>`;
/** A code somebody keeps, in groups of four. A long one breaks between two groups. */
const keep = (id: string, label: string, value: string) =>
  `<div class="me-field"><label for="${id}">${label}</label><output class="me-code-kept" id="${id}">${(value.match(/.{1,4}/g) ?? []).map((group) => `<span>${escapeHtml(group)}</span>`).join("<wbr>")}</output><button class="button button--secondary" type="button" data-copy="${id}">${sign("copy")}Copy</button></div>`;
const signOut = (token: string, more = "") =>
  `<form class="me-out" method="post" action="/auth/logout">${csrfField(token)}<button class="button button--secondary" type="submit"${more}>${sign("logout")}Sign out</button></form>`;

const shownName = ({ name, account }: Person) =>
  account?.identity?.name || name;
function backOf(person: Person): Emblem {
  const { identity } = person.account ?? {};
  const name = shownName(person);
  return identity?.number
    ? { name: plateName(name), number: identity.number }
    : { guest: name.toLocaleUpperCase("en-US") };
}

/** One page of somebody known: their number at the top right, their club under ours. */
function own(
  origin: string,
  person: Person,
  step: Stage["step"],
  heading: string,
  actions: string,
  {
    status,
    theme,
    home,
    stage,
    back = false,
  }: Look & {
    status?: number;
    stage?: Partial<Stage>;
    /** The arrow to the account, at the page's name. */
    back?: boolean;
  },
) {
  const { identity, server } = person.account ?? {};
  return shell({
    title: escapeHtml(heading),
    actions,
    status,
    theme,
    home,
    jerseyHint: server?.jersey,
    origin,
    server,
    identity,
    themeAction: accountUrl(origin),
    stage: {
      step,
      lines: step === "account" ? [] : breakLines(heading),
      emblem: backOf(person),
      ...(back && { back: accountUrl(origin) }),
      ...stage,
    },
    person: {
      name: shownName(person),
      number: identity?.number,
      club: server?.name,
    },
  });
}

const row = (href: string, icon: string, label: string) =>
  `<li><a class="me-row" href="${escapeHtml(href)}">${sign(icon, "me-sign")}<b>${escapeHtml(label)}</b>${sign("chevron-right", "me-go")}</a></li>`;

function methodRow(
  { id, label, identity, action }: OwnMethod,
  canChange: boolean,
  person: Person,
) {
  const mark =
    SIGN_IN_METHODS.find((method) => method.id === id)?.button.mark ??
    sign("mail");
  const off = canChange ? "" : " disabled";
  const named = (word: string) =>
    `aria-label="${escapeHtml(`${word} ${id === "email" ? "email" : label}`)}"`;
  let change = "";
  if (action === "remove")
    change = `<button class="button button--secondary" type="button" ${named(REMOVE)} data-remove="${id}" data-title="${escapeHtml(id === "email" ? REMOVE_EMAIL_TITLE : removeProviderTitle(label))}" data-said="${escapeHtml(`${label} removed`)}"${off}>${REMOVE}</button>`;
  else if (action === "add")
    change =
      id === "email"
        ? `<button class="button button--secondary" type="button" ${named(ADD)} data-turn="add"${off}>${ADD}</button>`
        : `<form method="post" action="/auth/link/${id}">${csrfField(person.csrf)}<input type="hidden" name="next" value="${escapeHtml(withGuild("/apps?from=app&side=account", person.account?.guild))}"><button class="button button--secondary" type="submit" ${named(LINK_CHOICE)}${off}>${LINK_CHOICE}</button></form>`;
  const landing = id === "discord" ? "" : ` id="method-${id}" tabindex="-1"`;
  return `<li class="me-row" data-method="${id}"${landing}><span class="me-sign" data-provider="${id}" aria-hidden="true">${mark}</span><div><b>${escapeHtml(label)}</b>${identity ? `<small><bdi title="${escapeHtml(identity)}">${escapeHtml(identity)}</bdi></small>` : ""}</div>${change}</li>`;
}

function methodGroup(person: Person, methods: Methods, account: string) {
  const list = methods.rows
    ? `<ul class="me-rows">${methods.rows.map((item) => methodRow(item, methods.canChange, person)).join("")}</ul><p class="me-who">${METHODS_WHO_SEES}</p>${methods.canChange ? "" : `<p class="me-who">${CHANGE_NEEDS_DISCORD}</p>`}`
    : `<div class="me-trouble" role="alert">${sign("triangle-alert")}<span>Couldn’t load sign-in methods</span><a href="${escapeHtml(account)}">Try again</a></div>`;
  return `<section class="me-group" id="methods" data-csrf="${escapeHtml(person.csrf)}"><h2>${SIGN_IN_METHODS_HEADING}</h2>${list}</section>`;
}

const REMOVE_DIALOG = `<dialog class="me-dialog" id="remove-method" aria-labelledby="remove-title"><h2 id="remove-title"></h2><p>${REMOVE_BODY}</p><p class="me-dialog__failed" role="alert" hidden></p><div class="me-acts"><button class="button button--secondary" type="button" data-keep autofocus>Cancel</button><button class="button button--danger" type="button" data-yes>${REMOVE}</button></div></dialog>`;

const codeField = `<div class="auth-code"><label class="sr-only" for="add-code">${CODE_LABEL}</label>${CODE_SLOTS}<input id="add-code" form="add-code-form" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 \\-]{8,20}" maxlength="20" enterkeyhint="go" spellcheck="false" required></div><p class="field-error" id="add-code-error" role="alert" hidden>${sign("triangle-alert")}<span></span></p><p class="auth-said" role="status">${sign("mail")}<span class="address-line">${CODE_SENT_TO} <bdi id="add-code-to"></bdi></span></p>`;

/** The auth host's account page. */
export function signedInPage(
  session: { id: string; name: string; csrf: string },
  origin: string,
  account?: Person["account"],
  theme?: Shown,
  /** Left out where nobody has methods of their own, as in the demo. */
  methods?: Methods,
) {
  const person: Person = { ...session, account };
  const { identity, guild, server } = account ?? {};
  const shown = shownName(person);
  const scoped = (path: string) => publicUrl(withGuild(path, guild), origin);
  const rows = [
    guild &&
      row(scoped(HOME_ME), "user-round", identity ? "My profile" : "Register"),
    row(publicUrl(REPORT_ABUSE, origin), "flag", REPORT_LABEL),
    `<li><form method="post" action="/auth/logout">${csrfField(session.csrf)}<button class="me-row" type="submit">${sign("logout", "me-sign")}<b>Sign out</b></button></form></li>`,
    row(publicUrl(DELETE_ACCOUNT, origin), "user-minus", "Delete account"),
  ];
  const adds =
    methods?.canChange &&
    methods.rows?.some(({ id, action }) => id === "email" && action === "add");
  const who = [shown, identity?.number, server?.name].filter(Boolean);
  const actions = `${me(
    `${title("Account")}<p class="sr-only">Signed in as ${escapeHtml(who.join(", "))}</p>
      <a class="button button--primary" href="${escapeHtml(scoped("/apps?from=app"))}">${sign("apps")}Open my apps</a>
      ${methods === undefined ? "" : methodGroup(person, methods, accountUrl(origin))}
      <ul class="me-rows me-doors">${rows.filter(Boolean).join("")}</ul>`,
    ' data-part="account"',
  )}${
    adds
      ? `${me(
          `<div class="me-title"><button class="auth-way" type="button" data-turn="account" aria-label="Back to account">${sign("arrow-left")}</button>${title(ADD_EMAIL)}</div><form class="me-form" id="add-form" novalidate><p class="me-saying" role="alert" hidden>${sign("circle-alert")}<span></span></p><div class="me-field"><label for="add-email">${EMAIL_LABEL}</label><input id="add-email" type="email" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="go" maxlength="254" aria-describedby="add-email-error" required><p class="me-error" id="add-email-error" role="alert" hidden>${sign("circle-alert")}<span></span></p></div><button class="button button--primary" type="submit">${SEND_CODE}</button></form>`,
          ' data-part="add" hidden',
        )}<div class="me-code" data-part="code" hidden><form id="add-code-form"></form><button type="submit" form="add-code-form" class="button button--primary">${ADD_EMAIL}</button><div class="auth-acts"><button type="button" data-turn="add">${sign("at-sign")}<span>${USE_ANOTHER_EMAIL}</span></button><button type="button" data-again>${sign("send")}<span>${SEND_AGAIN}</span></button></div></div>`
      : ""
  }${methods?.canChange ? REMOVE_DIALOG : ""}`;
  return own(origin, person, "account", "Account", actions, {
    theme,
    stage: adds
      ? {
          next: {
            step: "code",
            lines: ["Enter", "your code"],
            emblem: backOf(person),
            below: codeField,
          },
        }
      : {},
  });
}

const CHECK_REQUEST = (open: boolean, wrong = "") =>
  `<details class="me-check request-check"${open ? " open" : ""}><summary>${sign("search")}Check a request</summary><form method="post"><div class="me-field"><label for="receipt">Confirmation code</label><input id="receipt" name="receipt" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="${RECEIPT}"${wrong ? ` value="${escapeHtml(wrong)}" aria-invalid="true" aria-describedby="receipt-error" autofocus` : ""} required>${wrong ? `<p class="me-error" id="receipt-error" role="alert">${sign("circle-alert")}<span>No request has that code. Check it and try again.</span></p>` : ""}</div><button class="button button--secondary" type="submit">Check status</button></form></details>`;

/** The sweater of nobody in particular, for somebody whose sign-in is gone. */
const nobody = (
  origin: string,
  step: Stage["step"],
  heading: string,
  actions: string,
  look: Look,
  status = 200,
  back = "",
) =>
  shell({
    title: heading,
    actions: me(actions),
    status,
    origin,
    theme: look.theme,
    home: look.home,
    themeAction: accountUrl(origin),
    stage: {
      step,
      lines: breakLines(heading),
      emblem: { app: "auth" },
      plain: true,
      ...(back && { back }),
    },
  });

export function deletePage(
  origin: string,
  who: Person | { signIn: string },
  look: Look,
  /** A code that belongs to no request, as it was typed. */
  wrong?: string,
) {
  const words = `<div class="me-words"><p>We’ll delete your Sharpen account for Stride and Rally within 45 days, or one month where the GDPR applies. Your Discord account and messages stay.</p>${SERVER_RECORDS}<p>What stays behind, and for how long, is in <a href="${escapeHtml(publicUrl("/privacy#deletion", origin))}">Privacy</a>.</p></div>`;
  const check = CHECK_REQUEST(wrong !== undefined, wrong);
  const status = wrong === undefined ? 200 : 404;
  const heading = "Delete account";
  if ("signIn" in who)
    return nobody(
      origin,
      "delete",
      heading,
      `${words}${button(who.signIn, "Sign in to request deletion", "primary")}${check}`,
      look,
      status,
    );
  return own(
    origin,
    who,
    "delete",
    heading,
    me(
      `${words}<form class="me-delete" method="post">${csrfField(who.csrf)}<label class="me-sure"><input type="checkbox" id="sure" name="confirm" value="delete" autocomplete="off" required><span>Permanently delete <bdi>${escapeHtml(shownName(who))}</bdi>’s account</span></label><button class="button button--danger" type="submit">Request deletion</button></form>${check}`,
    ),
    { ...look, status, back: true },
  );
}

/** One pending request, told the same to its owner and to whoever holds its code. */
const pendingWords = (requested: string) =>
  `<div class="me-words"><p>Requested on ${requested}. We’ll delete the account within 45 days, or one month where the GDPR applies.</p></div>`;
/** Asked for by the person themselves. */
export const receivedPage = (
  origin: string,
  person: Person,
  look: Look,
  requested: string,
  receipt: string,
) =>
  own(
    origin,
    person,
    "received",
    "Request received",
    me(
      `${pendingWords(requested)}${keep("code", "Save this confirmation code", receipt)}${signOut(person.csrf)}${CHECK_REQUEST(false)}`,
    ),
    { ...look, back: true },
  );
/** What a confirmation code answers, to whoever holds it. */
export const statusPage = (
  origin: string,
  look: Look,
  back: string,
  requested: string,
  deleted: string | null,
) =>
  deleted === null
    ? nobody(
        origin,
        "received",
        "Request received",
        `${pendingWords(requested)}${CHECK_REQUEST(false)}`,
        look,
        200,
        back,
      )
    : nobody(
        origin,
        "complete",
        "Account deleted",
        `<div class="me-words"><p>We deleted your Sharpen account on ${deleted}.</p>${SERVER_RECORDS}</div>${button(back, "Back")}`,
        look,
      );

/** The demo keeps nothing, so there is nothing to delete or to send. */
export const demoPage = (
  origin: string,
  person: Person,
  look: Look,
  heading: string,
  words: string,
) =>
  own(
    origin,
    person,
    "demo",
    heading,
    me(
      `<div class="me-words"><p>${words}</p></div>${button(accountUrl(origin), "Back to account")}`,
    ),
    look,
  );

export type Written = {
  kind: string;
  subject: string;
  context: string;
  details: string;
};
export type PastReport = {
  id: string;
  kind: string;
  day: string;
  date: string;
  reviewed: boolean;
};
export function reportPage(
  origin: string,
  person: Person,
  look: Look,
  {
    nonce,
    demo,
    past = [],
    refused,
  }: {
    nonce: string;
    demo: boolean;
    past?: PastReport[];
    /** What was written, and which fields hold it back. */
    refused?: { written: Written; wrong: string[] };
  },
) {
  const written = refused?.written;
  // What is missing, under the field that misses it. The first one takes the focus.
  const missing: Record<string, string> = {
    subject: written?.kind === "content" ? "Name the content" : "Enter a name",
    context: "Say where it happened",
    details: "Say what happened",
  };
  const bad = (name: string, also = "") => {
    const wrong = refused?.wrong.includes(name);
    const by = [also, wrong && `${name}-error`].filter(Boolean).join(" ");
    return `${by && ` aria-describedby="${by}"`}${wrong ? ` aria-invalid="true"${refused?.wrong[0] === name ? " autofocus" : ""}` : ""}`;
  };
  const said = (name: string) =>
    refused?.wrong.includes(name)
      ? `<p class="me-error" id="${name}-error">${sign("circle-alert")}<span>${missing[name]}</span></p>`
      : "";
  const kind = (value: string, label: string) =>
    `<label><input type="radio" name="kind" value="${value}"${(written?.kind === "content") === (value === "content") ? " checked" : ""} required><span>${label}</span></label>`;
  const line = (id: "subject" | "context", label: string) =>
    `<div class="me-field"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="text" maxlength="${LINE}"${written ? ` value="${escapeHtml(written[id])}"` : ""}${bad(id)} required>${said(id)}</div>`;
  const history = past.length
    ? `<section class="me-group"><h2>My recent reports</h2><ul class="me-rows">${past.map((item) => `<li class="me-row me-row--past"><div><b>${item.kind}</b><small><time datetime="${item.date}">${item.day}</time> · Report <bdi>${escapeHtml(item.id)}</bdi></small></div><em>${item.reviewed ? "Reviewed" : "Awaiting review"}</em></li>`).join("")}</ul></section>`
    : "";
  return own(
    origin,
    person,
    "report",
    "Report",
    me(
      `<form class="me-form report-form" method="post" autocomplete="off">${csrfField(person.csrf)}<input type="hidden" name="nonce" value="${escapeHtml(nonce)}"><div class="me-slab" role="radiogroup" aria-label="Report type">${kind("user", "User")}${kind("content", "Team content")}</div><div class="me-pair">${line("subject", '<span class="for-user">User name</span><span class="for-content">Content</span>')}${line("context", "Club, team or game")}</div><div class="me-field"><label for="details">What happened?</label><textarea id="details" name="details" maxlength="${DETAILS}"${bad("details", "details-who")} required>${written ? escapeHtml(written.details) : ""}</textarea>${said("details")}<small id="details-who">${demo ? "Demo reports won’t be sent." : "Only Sharpen’s moderators see this and your Discord ID."}</small></div><button class="button button--primary" type="submit">${demo ? "Try a demo report" : "Send report"}</button></form>${history}`,
    ),
    { ...look, status: refused ? 400 : 200, back: true },
  );
}

export const reportSentPage = (
  origin: string,
  person: Person,
  look: Look,
  id: string,
) =>
  own(
    origin,
    person,
    "sent",
    "Report received",
    me(
      `${keep("reference", "Report ID", id)}${button(publicUrl(REPORT_ABUSE, origin), "Report another")}`,
    ),
    { ...look, back: true },
  );

/** One fact about a report, and one button. */
export const reportLimitPage = (origin: string, person: Person, look: Look) =>
  own(
    origin,
    person,
    "say",
    "Report limit reached",
    `<p class="me-why">Try again in an hour.</p>${button(accountUrl(origin), "Back to account", "primary")}`,
    {
      ...look,
      status: 429,
      stage: { lines: ["Report limit", "reached"], emblem: { sign: "flag" } },
    },
  );
export const reportSignInPage = (origin: string, look: Look) =>
  shell({
    title: "Sign in to report",
    actions: button(
      publicUrl(`/signin?next=${encodeURIComponent(REPORT_ABUSE)}`, origin),
      "Sign in",
      "primary",
    ),
    status: 403,
    origin,
    theme: look.theme,
    themeAction: accountUrl(origin),
    stage: {
      step: "say",
      lines: ["Sign in", "to report"],
      emblem: { sign: "flag" },
    },
  });
