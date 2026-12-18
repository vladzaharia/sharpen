import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./signin.mjs";

// Both sides are private pipes in this single-job container. Never emit
// an account, credential or provider error to the container log.
if (!process.stdin.isTTY && !process.stdout.isTTY) {
  try {
    const [email, password] = JSON.parse(readFileSync(0, "utf8"));
    const token = await signIn(email, password);
    writeFileSync(1, token);
  } catch {
    process.exitCode = 1;
  }
} else process.exitCode = 1;
