#!/usr/bin/env node
// Rewrites the Homebrew cask for a release tag, using the sha256 digests
// GitHub reports for the uploaded DMGs (no download needed).
//
//   node scripts/update-cask.mjs v0.2.4 --cask ../homebrew-agentdeck/Casks/agentdeck.rb
//
// The tap is a separate repository; the release workflow clones it and runs
// this script whenever the TAP_TOKEN secret is configured.

import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const tag = args.find((arg) => !arg.startsWith("--"));
const caskIndex = args.indexOf("--cask");
const caskPath = caskIndex >= 0 ? args[caskIndex + 1] : "Casks/agentdeck.rb";

if (!tag) {
  console.error("usage: node scripts/update-cask.mjs <tag> [--cask <path>]");
  process.exit(2);
}

const version = tag.replace(/^v/, "");
const repo = process.env.GITHUB_REPOSITORY ?? "Luzhaotian/agentdeck";
const headers = {
  accept: "application/vnd.github+json",
  "user-agent": "agentdeck-cask",
};
if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, {
  headers,
});
if (!response.ok) {
  console.error(`GitHub API returned ${response.status} for ${tag}`);
  process.exit(1);
}

const release = await response.json();
const digest = (pattern) => {
  const asset = (release.assets ?? []).find((item) => pattern.test(item.name));
  if (!asset?.digest) throw new Error(`no sha256 digest for ${pattern} in ${tag}`);
  return asset.digest.replace(/^sha256:/, "");
};

const arm = digest(/_aarch64\.dmg$/);
const intel = digest(/_x64\.dmg$/);

const cask = `cask "agentdeck" do
  arch arm: "aarch64", intel: "x64"

  version "${version}"
  sha256 arm:   "${arm}",
         intel: "${intel}"

  url "https://github.com/${repo}/releases/download/v#{version}/AgentDeck_#{version}_#{arch}.dmg",
      verified: "github.com/${repo}/"
  name "AgentDeck"
  desc "One window for Claude Code, Codex and Cursor Agent"
  homepage "https://github.com/${repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :big_sur"

  app "AgentDeck.app"

  caveats <<~EOS
    This build is not signed or notarized. If macOS says AgentDeck is damaged:
      xattr -dr com.apple.quarantine #{appdir}/AgentDeck.app
  EOS

  zap trash: [
    "~/Library/Application Support/AgentDeck",
    "~/Library/Caches/dev.agentdeck.app",
    "~/Library/Preferences/dev.agentdeck.app.plist",
    "~/Library/Saved Application State/dev.agentdeck.app.savedState",
    "~/Library/WebKit/dev.agentdeck.app",
  ]
end
`;

writeFileSync(caskPath, cask);
console.log(
  `wrote ${caskPath} for ${version} (arm ${arm.slice(0, 8)}…, intel ${intel.slice(0, 8)}…)`,
);
