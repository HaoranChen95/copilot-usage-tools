import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const readerPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/usage_reader.py");

test("usage reader reports unsupported or missing sources without inventing usage", (context) => {
  const python = process.env.COPILOTTOOLS_PYTHON || (process.platform === "win32" ? "py" : "python3");
  const args = process.env.COPILOTTOOLS_PYTHON ? [readerPath] : process.platform === "win32" ? ["-3", readerPath] : [readerPath];
  const result = spawnSync(python, args, {
    encoding: "utf8",
    env: {
      ...process.env,
      COPILOT_HOME: path.join(os.tmpdir(), `missing-copilot-home-${process.pid}-${Date.now()}`),
      APPDATA: path.join(os.tmpdir(), `missing-vscode-home-${process.pid}-${Date.now()}`)
    }
  });

  if (result.error?.code === "ENOENT") {
    context.skip("Python 3 is required to run the local usage reader test.");
    return;
  }

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.daily, []);
  assert.deepEqual(report.conversations, []);
  assert.equal(report.sources.length, 2);
  assert.ok(report.sources.every((source) => source.status === "not found"));
});
