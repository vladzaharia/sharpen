// Print the production origins checked after deployment, apex first.
import { productionOrigins } from "../src/hosts.ts";

console.log(productionOrigins().join("\n"));
