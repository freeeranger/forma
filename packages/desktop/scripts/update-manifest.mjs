/**
 * forma-update.json for a release: what the app's updater reads (src/updates.ts). The version, where
 * it was built from, and each installer with its size and SHA-512, so a download can be checked.
 *   node update-manifest.mjs <installers dir> <version> <tag> <channel>
 * Needs GITHUB_REPOSITORY (owner/name) and GITHUB_SHA, as in a GitHub Actions job. No dependencies.
 */
import { createHash } from "node:crypto";
import { createReadStream, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, version, tag, channel] = process.argv.slice(2);
const repo = process.env.GITHUB_REPOSITORY;
if (!dir || !version || !tag || !["stable", "nightly"].includes(channel) || !repo) {
  console.error("usage: GITHUB_REPOSITORY=owner/name node update-manifest.mjs <dir> <version> <tag> <stable|nightly>");
  process.exit(1);
}

const sha512 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha512");
    createReadStream(file)
      .on("data", (d) => hash.update(d))
      .on("end", () => resolve(hash.digest("base64")))
      .on("error", reject);
  });

const base = `https://github.com/${repo}/releases`;
const files = [];
for (const name of readdirSync(dir).sort()) {
  if (!/\.(zip|exe|AppImage|deb)$/.test(name)) continue;
  const file = join(dir, name);
  files.push({
    name,
    url: `${base}/download/${tag}/${encodeURIComponent(name)}`,
    size: statSync(file).size,
    sha512: await sha512(file),
  });
}
if (!files.length) {
  console.error(`No installers in ${dir}`);
  process.exit(1);
}

const manifest = {
  version,
  channel,
  commit: process.env.GITHUB_SHA ?? null,
  date: new Date().toISOString(),
  page: `${base}/tag/${tag}`,
  files,
};
writeFileSync(join(dir, "forma-update.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`forma-update.json: ${channel} ${version}, ${files.length} files`);
