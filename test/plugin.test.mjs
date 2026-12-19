import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const allowedManifestKeys = new Set([
  "$schema", "name", "version", "description", "author", "homepage",
  "repository", "license", "keywords", "extensions"
]);

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  assert.ok(match, "SKILL.md must start with YAML frontmatter");
  return Object.fromEntries(
    match[1].split(/\r?\n/).filter(Boolean).map((line) => {
      const index = line.indexOf(":");
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    })
  );
}

test("plugin.json follows the Agent Plugins 1.0 manifest schema", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "plugin.json"), "utf8"));
  const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.match(manifest.name, /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
  assert.ok(manifest.name.length <= 64);
  assert.deepEqual(Object.keys(manifest).filter((key) => !allowedManifestKeys.has(key)), []);
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
  assert.equal(manifest.version, packageJson.version);
});

test("each skill is discoverable and its name matches its directory", () => {
  const skillsDir = path.join(root, "skills");
  const skills = readdirSync(skillsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  assert.ok(skills.length > 0);
  for (const skill of skills) {
    const file = path.join(skillsDir, skill.name, "SKILL.md");
    assert.ok(existsSync(file), `${skill.name} is missing SKILL.md`);
    const text = readFileSync(file, "utf8");
    const meta = frontmatter(text);
    assert.equal(meta.name, skill.name);
    assert.match(meta.name, /^[a-z0-9-]{1,64}$/);
    assert.ok(meta.description && meta.description.length <= 1024);
    assert.doesNotMatch(text, /^\s*You are\b/im, "skills state purpose instead of a persona line");
  }
});

test("copilot-usage skill runs only the fixed allowlisted CLI command", () => {
  const text = readFileSync(path.join(root, "skills", "copilot-usage", "SKILL.md"), "utf8");
  assert.match(text, /node "<plugin-root>\/src\/cli\.mjs" --json/);
  assert.match(text, /unavailable/);
  assert.match(text, /copilot login/);
  assert.ok(existsSync(path.join(root, "src", "cli.mjs")));
});
