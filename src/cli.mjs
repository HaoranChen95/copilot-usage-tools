#!/usr/bin/env node
import { createReport, formatReport } from "./usage.mjs";

const args = new Set(process.argv.slice(2));
if ([...args].some((arg) => arg !== "--json")) {
  console.error("Usage: npm run usage [-- --json]");
  process.exitCode = 2;
} else {
  const report = await createReport();
  if (args.has("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatReport(report)}\n`);
  }
  if (report.errors.length) {
    process.exitCode = 1;
  }
}
