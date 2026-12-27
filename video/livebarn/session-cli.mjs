import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./signin.mjs";

// Both sides are private pipes in this single-job container. Never emit
// an account, credential or provider error to the container log: the only
// word that leaves on a failure is the step it happened at.
if (!process.stdin.isTTY && !process.stdout.isTTY) {
  try {
    const [email, password, cookies] = JSON.parse(readFileSync(0, "utf8"));
    writeFileSync(1, await signIn(email, password, cookies));
  } catch (error) {
    if (["password", "unanswered"].includes(error?.message))
      process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
} else process.exitCode = 1;
