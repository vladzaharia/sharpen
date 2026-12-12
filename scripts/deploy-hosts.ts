// Prints the origin of every production host, one per line, apex first. Usage: node scripts/deploy-hosts.ts
import { PRODUCTION_DOMAINS } from "../src/hosts.ts";

export function hostOrigins(): string[] {
  return PRODUCTION_DOMAINS.map((domain) => `https://${domain}`);
}

if (import.meta.url === `file://${process.argv[1]}`)
  console.log(hostOrigins().join("\n"));
