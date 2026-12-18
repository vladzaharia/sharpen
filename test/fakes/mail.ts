// Spies on `env.EMAIL.send`. The Workers pool gives the test and the worker one
// env object, so a spy set here sees sends made inside `SELF.fetch` too.
// test/setup.ts installs a default spy that rejects, so an unexpected send
// fails the test's log check; call `fakeMail()` to expect sends.
import { env } from "cloudflare:test";
import { vi } from "vitest";

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  html: string;
  from: unknown;
  replyTo: unknown;
}

export function fakeMail(): { sent: SentMail[]; fail(code: string): void } {
  const sent: SentMail[] = [];
  let failure: string | null = null;
  vi.spyOn(env.EMAIL, "send").mockImplementation((async (message: SentMail) => {
    if (failure)
      throw Object.assign(new Error("send failed"), { code: failure });
    sent.push(message);
    return { messageId: `<${sent.length}@test>` };
  }) as never);
  return {
    sent,
    fail(code) {
      failure = code;
    },
  };
}
