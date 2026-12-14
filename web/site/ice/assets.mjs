import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { root } from "./compile.mjs";

// The art in Home and the Guides must refer to the same hashed sprite.
export const assets = join(root, "public/assets");
export const digest = (text, algorithm = "sha256", encoding = "hex") =>
  createHash(algorithm).update(text).digest(encoding);
export function writeAsset(contents, extension) {
  const name = `sharpen-home-${digest(contents).slice(0, 8)}.${extension}`;
  const target = join(assets, name);
  mkdirSync(assets, { recursive: true });
  if (existsSync(target)) {
    if (readFileSync(target, "utf8") !== contents)
      throw new Error(`Asset hash collision for ${name}`);
  } else {
    const staged = join(root, "web/generated", `.${process.pid}-${name}`);
    writeFileSync(staged, contents);
    renameSync(staged, target);
  }
  return `/assets/${name}`;
}
