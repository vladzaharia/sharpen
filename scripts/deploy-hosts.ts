// Prints the origin of every production host, one per line, apex first. Usage: node scripts/deploy-hosts.ts
import { HOST_ROLES, originOf } from "../src/hosts.ts";

export function hostOrigins(apex = "https://sharpen.here"): string[] {
  return HOST_ROLES.map((role) => originOf(apex, role));
}

if (import.meta.url === `file://${process.argv[1]}`)
  console.log(hostOrigins().join("\n"));
