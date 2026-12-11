// Prints the origin of every production host, one per line, apex first. Usage: node scripts/deploy-hosts.ts
import { HOST_ROLES, originOf, PRODUCTION_DOMAINS } from "../src/hosts.ts";

export function hostOrigins(apex?: string): string[] {
  if (apex) return HOST_ROLES.map((role) => originOf(apex, role));
  return PRODUCTION_DOMAINS.map((name) => `https://${name}`);
}

if (import.meta.url === `file://${process.argv[1]}`)
  console.log(hostOrigins().join("\n"));
