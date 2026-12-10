// Decides whether a push run deploys its commit. Usage: node scripts/deploy-decision.ts <live> <sha> <status> <head>
// live: commit /health reports (a 40-character sha, anything else counts as unknown).
// status: GitHub compare status of live...sha (ahead, identical, behind, diverged), or anything else when unavailable.
// head: the head of main. Prints "deploy" or "skip" on the first line and the reason on the second.
const sha40 = /^[0-9a-f]{40}$/;

export function decide(
  live: string,
  sha: string,
  status: string,
  head: string,
): { deploy: boolean; reason: string } {
  const short = (value: string) => value.slice(0, 12);
  if (sha40.test(live)) {
    if (live === sha || status === "identical")
      return { deploy: false, reason: `\`${short(sha)}\` is already live.` };
    if (status === "ahead")
      return {
        deploy: true,
        reason: `\`${short(sha)}\` is newer than live \`${short(live)}\`.`,
      };
    if (status === "behind")
      return {
        deploy: false,
        reason: `Live \`${short(live)}\` is newer than \`${short(sha)}\`.`,
      };
  }
  if (head === sha)
    return {
      deploy: true,
      reason: `Live commit could not be compared; \`${short(sha)}\` is the head of main.`,
    };
  return {
    deploy: false,
    reason: `Live commit could not be compared and \`${short(sha)}\` is not the head of main; skipped rather than risk a rollback.`,
  };
}

if (process.argv[1]?.endsWith("deploy-decision.ts")) {
  const [live = "", sha = "", status = "", head = ""] = process.argv.slice(2);
  const { deploy, reason } = decide(live, sha, status, head);
  console.log(deploy ? "deploy" : "skip");
  console.log(reason);
}
