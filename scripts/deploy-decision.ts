// Decides what a push run does for its commit. Usage: node scripts/deploy-decision.ts <live> <sha> <status> <head> [attempt]
// live: commit /health reports (a 40-character sha, anything else counts as unknown).
// status: GitHub compare status of live...sha (ahead, identical, behind, diverged), or anything else when unavailable.
// head: the head of main. Prints "deploy", "verify", or "skip" on the first line and the reason on the second.
const sha40 = /^[0-9a-f]{40}$/;

export function decide(
  live: string,
  sha: string,
  status: string,
  head: string,
  attempt = 1,
): { action: "deploy" | "verify" | "skip"; reason: string } {
  const short = (value: string) => value.slice(0, 12);
  if (sha40.test(live)) {
    if (live === sha || status === "identical") {
      // The Worker can report the new commit before cf finishes publishing
      // its containers. A rerun must finish the entire deployment.
      if (attempt > 1 && head === sha)
        return {
          action: "deploy",
          reason: `Retrying the complete deployment of \`${short(sha)}\`.`,
        };
      return { action: "verify", reason: `\`${short(sha)}\` is already live.` };
    }
    if (status === "ahead")
      return {
        action: "deploy",
        reason: `\`${short(sha)}\` is newer than live \`${short(live)}\`.`,
      };
    if (status === "behind")
      return {
        action: "skip",
        reason: `Live \`${short(live)}\` is newer than \`${short(sha)}\`.`,
      };
  }
  if (head === sha)
    return {
      action: "deploy",
      reason: `Live commit could not be compared; \`${short(sha)}\` is the head of main.`,
    };
  return {
    action: "skip",
    reason: `Live commit could not be compared and \`${short(sha)}\` is not the head of main; skipped rather than risk a rollback.`,
  };
}

if (process.argv[1]?.endsWith("deploy-decision.ts")) {
  const [live = "", sha = "", status = "", head = "", attempt = "1"] =
    process.argv.slice(2);
  const { action, reason } = decide(live, sha, status, head, Number(attempt));
  console.log(action);
  console.log(reason);
}
