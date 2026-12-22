import {
  MAIL_ADD_EXPIRY,
  MAIL_ADD_LINK,
  MAIL_ADD_LINK_BEFORE,
  MAIL_ADD_SUBJECT,
  MAIL_APP_IGNORE,
  MAIL_APP_NOT_LINKED_BEFORE,
  MAIL_APP_NOT_LINKED_STEPS,
  MAIL_APP_SIGN_IN_HELP,
  MAIL_IGNORE,
  MAIL_NOT_LINKED_EXPIRY,
  MAIL_NOT_LINKED_LINK_BEFORE,
  MAIL_NOT_LINKED_SUBJECT,
  MAIL_NOT_LINKED_WHY,
  MAIL_REMOVED_EFFECT,
  MAIL_REMOVED_HEADING,
  MAIL_REMOVED_HELP,
  MAIL_REMOVED_SUBJECT,
  MAIL_SIGN_IN_EXPIRY,
  MAIL_SIGN_IN_LINK,
  MAIL_SIGN_IN_LINK_BEFORE,
  MAIL_SIGN_IN_SUBJECT,
  mailAppExpiry,
  mailAppHeading,
  mailAppSubject,
  mailCode,
} from "../copy";
import { APP_NAMES } from "../core/app-names";
import { type MailContent, mailHtml, mailText } from "./mail-look";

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

function contentOf(mail: Mail): MailContent {
  switch (mail.kind) {
    case "sign-in":
      return {
        subject: MAIL_SIGN_IN_SUBJECT,
        heading: MAIL_SIGN_IN_LINK,
        block: "sharpen",
        code: mail.code,
        preview: mailCode(mail.code),
        parts: [
          {
            is: "button",
            text: MAIL_SIGN_IN_LINK,
            link: mail.link,
            before: MAIL_SIGN_IN_LINK_BEFORE,
          },
          { is: "small", text: MAIL_SIGN_IN_EXPIRY },
          { is: "small", text: MAIL_IGNORE },
        ],
      };
    case "app-sign-in": {
      const name = mail.app && APP_NAMES[mail.app];
      return {
        subject: mailAppSubject(name ?? "Sharpen"),
        heading: mailAppHeading(name ?? "Sharpen"),
        block: mail.app ?? "sharpen",
        code: mail.code,
        preview: mailCode(mail.code),
        parts: [
          { is: "line", text: mailAppExpiry(name ?? "the app") },
          { is: "small", text: MAIL_APP_IGNORE },
          { is: "link", text: MAIL_APP_SIGN_IN_HELP, link: mail.link },
        ],
      };
    }
    case "not-linked":
      return {
        subject: MAIL_NOT_LINKED_SUBJECT,
        heading: MAIL_NOT_LINKED_SUBJECT,
        block: "sharpen",
        preview: MAIL_NOT_LINKED_WHY,
        parts: [
          { is: "line", text: MAIL_NOT_LINKED_WHY },
          {
            is: "button",
            text: MAIL_ADD_LINK,
            link: mail.link,
            before: MAIL_NOT_LINKED_LINK_BEFORE,
          },
          { is: "small", text: MAIL_NOT_LINKED_EXPIRY },
          { is: "small", text: MAIL_IGNORE },
        ],
      };
    case "not-linked-in-app":
      return {
        subject: MAIL_NOT_LINKED_SUBJECT,
        heading: MAIL_NOT_LINKED_SUBJECT,
        block: "sharpen",
        preview: MAIL_APP_NOT_LINKED_STEPS[0],
        parts: [
          { is: "line", text: MAIL_APP_NOT_LINKED_BEFORE },
          { is: "steps", steps: MAIL_APP_NOT_LINKED_STEPS },
          { is: "small", text: MAIL_IGNORE },
        ],
      };
    case "add":
      return {
        subject: MAIL_ADD_SUBJECT,
        heading: MAIL_ADD_LINK,
        block: "sharpen",
        code: mail.code,
        preview: mailCode(mail.code),
        parts: [
          {
            is: "button",
            text: MAIL_ADD_LINK,
            link: mail.link,
            before: MAIL_ADD_LINK_BEFORE,
          },
          { is: "small", text: MAIL_ADD_EXPIRY },
          { is: "small", text: MAIL_IGNORE },
        ],
      };
    case "removed":
      return {
        subject: MAIL_REMOVED_SUBJECT,
        heading: MAIL_REMOVED_HEADING,
        block: "removed",
        preview: MAIL_REMOVED_EFFECT,
        parts: [
          { is: "line", text: MAIL_REMOVED_EFFECT },
          { is: "line", text: MAIL_REMOVED_HELP },
        ],
      };
  }
}

export function renderMail(mail: Mail): {
  subject: string;
  text: string;
  html: string;
} {
  const content = contentOf(mail);
  return {
    subject: content.subject,
    text: mailText(content),
    html: mailHtml(content),
  };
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
