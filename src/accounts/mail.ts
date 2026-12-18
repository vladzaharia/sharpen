import {
  MAIL_ADD_LINK,
  MAIL_ADD_SUBJECT,
  MAIL_APP_NOT_LINKED_TEXT,
  MAIL_APP_SIGN_IN_HELP,
  MAIL_NOT_LINKED_SUBJECT,
  MAIL_REMOVED_SUBJECT,
  MAIL_REMOVED_TEXT,
  MAIL_SIGN_IN_LINK,
  MAIL_SIGN_IN_SUBJECT,
  mailAddText,
  mailAppSignIn,
  mailNotLinkedText,
  mailSignInText,
} from "../copy";

export const MAIL_FROM = { email: "signin@sharpen.here", name: "Sharpen" };
export const MAIL_REPLY_TO = "support@sharpen.here";

export type Mail =
  | { kind: "sign-in"; code: string; link: string }
  | {
      kind: "app-sign-in";
      app: "player" | "gameday" | null;
      code: string;
      link: string;
    }
  | { kind: "not-linked"; link: string }
  | { kind: "not-linked-in-app" }
  | { kind: "add"; code: string; link: string }
  | { kind: "removed" };

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const CODE_STYLE =
  "font: 600 28px/1.2 ui-monospace, monospace; letter-spacing: 4px";

/** The same paragraphs as the text, with the code set large and the link as a plain anchor. */
function htmlOf(text: string, linkText: string, link?: string): string {
  const body = text
    .split("\n\n")
    .map((paragraph) => {
      const code = /^(Your code is) (.+)\.$/.exec(paragraph);
      if (code?.[1] && code[2])
        return `<p>${escapeHtml(code[1])}</p><p style="${CODE_STYLE}">${escapeHtml(code[2])}</p>`;
      if (link && paragraph.endsWith(`\n${link}`)) {
        const label = paragraph.slice(0, -link.length - 1);
        const anchor = `<p><a href="${escapeHtml(link)}">${escapeHtml(linkText)}</a></p>`;
        return label === linkText
          ? anchor
          : `<p>${escapeHtml(label)}</p>${anchor}`;
      }
      return `<p>${escapeHtml(paragraph)}</p>`;
    })
    .join("");
  return `<!doctype html><html><body style="font: 16px/1.5 system-ui, sans-serif; color: #111">${body}</body></html>`;
}

export function renderMail(mail: Mail): {
  subject: string;
  text: string;
  html: string;
} {
  switch (mail.kind) {
    case "sign-in": {
      const text = mailSignInText(mail.code, mail.link);
      return {
        subject: MAIL_SIGN_IN_SUBJECT,
        text,
        html: htmlOf(text, MAIL_SIGN_IN_LINK, mail.link),
      };
    }
    case "app-sign-in": {
      const { subject, text } = mailAppSignIn(mail.app, mail.code, mail.link);
      return {
        subject,
        text,
        html: htmlOf(text, MAIL_APP_SIGN_IN_HELP, mail.link),
      };
    }
    case "not-linked-in-app":
      return {
        subject: MAIL_NOT_LINKED_SUBJECT,
        text: MAIL_APP_NOT_LINKED_TEXT,
        html: htmlOf(MAIL_APP_NOT_LINKED_TEXT, ""),
      };
    case "not-linked": {
      const text = mailNotLinkedText(mail.link);
      return {
        subject: MAIL_NOT_LINKED_SUBJECT,
        text,
        html: htmlOf(text, MAIL_ADD_LINK, mail.link),
      };
    }
    case "add": {
      const text = mailAddText(mail.code, mail.link);
      return {
        subject: MAIL_ADD_SUBJECT,
        text,
        html: htmlOf(text, MAIL_ADD_LINK, mail.link),
      };
    }
    case "removed":
      return {
        subject: MAIL_REMOVED_SUBJECT,
        text: MAIL_REMOVED_TEXT,
        html: htmlOf(MAIL_REMOVED_TEXT, ""),
      };
  }
}

/** Placeholder addresses stand in for people with no email; sharpen.here is ours. Neither is mailed. */
const unmailable = (address: string) => {
  const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
  return (
    domain.endsWith(".placeholder.invalid") ||
    domain === "sharpen.here" ||
    domain.endsWith(".sharpen.here")
  );
};

/** Never throws. Logs `{ event: "mail_failed", kind, code }` on failure, never the address. */
export async function sendMail(
  env: Env,
  to: string,
  mail: Mail,
): Promise<boolean> {
  if (unmailable(to)) return false;
  try {
    await env.EMAIL.send({
      from: MAIL_FROM,
      to,
      replyTo: MAIL_REPLY_TO,
      ...renderMail(mail),
    });
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.error(
      JSON.stringify({
        event: "mail_failed",
        kind: mail.kind,
        code: typeof code === "string" ? code : "unknown",
      }),
    );
    return false;
  }
}
