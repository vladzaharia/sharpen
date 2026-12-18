import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  MAIL_FROM,
  MAIL_REPLY_TO,
  renderMail,
  sendMail,
} from "../src/accounts/mail";
import { fakeMail } from "./fakes/mail";
import { expectLogs, loggedLines } from "./setup";

const link = "https://auth.sharpen.example/auth/email?token=t";
const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1;

describe("renderMail", () => {
  it("renders the web messages with the exact copy", () => {
    const signIn = renderMail({ kind: "sign-in", code: "123456", link });
    expect(signIn.subject).toBe("Sign in to Sharpen");
    expect(signIn.text).toBe(
      `Your code is 123456.\n\nOr sign in with this link:\n${link}\n\nThe code and link work once, for 10 minutes, where you asked for them.\n\nIf you didn’t ask, ignore this email.`,
    );
    const notLinked = renderMail({ kind: "not-linked", link });
    expect(notLinked.subject).toBe("This email isn’t on a Sharpen account");
    expect(notLinked.text).toBe(
      `Someone asked to sign in to Sharpen with this email. It isn’t on a Sharpen account.\n\nTo add it to yours, open this link and sign in with Discord:\n${link}\n\nThe link works once, for 10 minutes, where you asked for it.\n\nIf you didn’t ask, ignore this email.`,
    );
    const add = renderMail({ kind: "add", code: "654321", link });
    expect(add.subject).toBe("Add this email to Sharpen");
    expect(add.text).toBe(
      `Your code is 654321.\n\nOr add it with this link:\n${link}\n\nThe code and link work once, for 10 minutes, while you’re signed in to Sharpen.\n\nIf you didn’t ask, ignore this email.`,
    );
    const removed = renderMail({ kind: "removed" });
    expect(removed.subject).toBe("Email removed from Sharpen");
    expect(removed.text).toBe(
      "This email can no longer sign in to your Sharpen account.\n\nIf you didn’t remove it, sign in with Discord and check My profile.",
    );
  });

  it("gives a phone code without naming an unknown destination or promising link sign-in", () => {
    const { subject, text, html } = renderMail({
      kind: "app-sign-in",
      app: null,
      code: "012345",
      link,
    });
    expect(subject).toBe("Your Sharpen sign-in code");
    expect(text).toBe(
      `Your code is 012345.\n\nEnter it in the app within 10 minutes. It works once.\n\nIf you didn’t ask for a code, ignore this email.\n\nSign-in help\n${link}`,
    );
    expect(count(html, "Sign-in help")).toBe(1);
    expect(html).toContain(`href="${link}">Sign-in help</a>`);
    expect(html).not.toContain("Or sign in with this link");
  });

  it("puts the code and the link once each in the HTML, with no images or other URLs", () => {
    for (const mail of [
      { kind: "sign-in", code: "123456", link },
      { kind: "app-sign-in", app: "player", code: "012345", link },
      { kind: "app-sign-in", app: "gameday", code: "012345", link },
      { kind: "not-linked", link },
      { kind: "add", code: "123456", link },
      { kind: "removed" },
    ] as const) {
      const { html } = renderMail(mail);
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<table");
      expect(html).not.toContain("<script");
      if (
        mail.kind === "sign-in" ||
        mail.kind === "app-sign-in" ||
        mail.kind === "add"
      ) {
        expect(count(html, mail.code)).toBe(1);
        expect(html).toContain(
          '<p style="font: 600 28px/1.2 ui-monospace, monospace; letter-spacing: 4px">',
        );
      }
      if ("link" in mail) {
        expect(count(html, `href="${link}"`)).toBe(1);
        expect(html.match(/https?:\/\/[^\s"<]+/g)).toEqual([link]);
      } else expect(html).not.toMatch(/https?:\/\//);
    }
  });

  it("escapes what it puts in the HTML", () => {
    const { html } = renderMail({
      kind: "sign-in",
      code: "<b>",
      link: `${link}&a="1"`,
    });
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("&amp;a=&quot;1&quot;");
  });
});

describe("sendMail", () => {
  it("sends from signin@ with a support reply-to and never logs the address", async () => {
    const mail = fakeMail();
    expectLogs();
    expect(
      await sendMail(env as Env, "p@example.com", { kind: "removed" }),
    ).toBe(true);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({
      to: "p@example.com",
      subject: "Email removed from Sharpen",
      from: MAIL_FROM,
      replyTo: MAIL_REPLY_TO,
    });
    expect(mail.sent[0]?.text).toBeTruthy();
    expect(mail.sent[0]?.html).toBeTruthy();
    expect(MAIL_FROM).toEqual({
      email: "signin@sharpen.here",
      name: "Sharpen",
    });
    expect(MAIL_REPLY_TO).toBe("support@sharpen.here");
  });

  it("a failed send returns false and logs only its code", async () => {
    const mail = fakeMail();
    mail.fail("E_RATE_LIMIT_EXCEEDED");
    expectLogs("mail_failed");
    expect(
      await sendMail(env as Env, "p@example.com", { kind: "removed" }),
    ).toBe(false);
    const lines = loggedLines();
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { event: "mail_failed", kind: "removed", code: "E_RATE_LIMIT_EXCEEDED" },
    ]);
    expect(lines.join("")).not.toContain("example.com");
  });

  it("an unexpected send fails closed with a code", async () => {
    expectLogs("mail_failed");
    expect(
      await sendMail(env as Env, "p@example.com", { kind: "removed" }),
    ).toBe(false);
  });

  it("never sends to a placeholder or sharpen.here address", async () => {
    const mail = fakeMail();
    expectLogs();
    for (const to of [
      "1@discord.placeholder.invalid",
      "x@apple.placeholder.invalid",
      "a@sharpen.here",
      "a@auth.sharpen.here",
      "A@SHARPEN.HERE",
    ])
      expect(await sendMail(env as Env, to, { kind: "removed" })).toBe(false);
    expect(mail.sent).toEqual([]);
  });
});
