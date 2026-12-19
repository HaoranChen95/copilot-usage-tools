import assert from "node:assert/strict";
import test from "node:test";
import { formatReport, normalizeQuotaSnapshots, quotaAdvice } from "../src/usage.mjs";

test("quota snapshots report used and remaining requests and percentages", () => {
  const [quota] = normalizeQuotaSnapshots({
    premium_interactions: {
      entitlementRequests: 300,
      usedRequests: 42,
      remainingPercentage: 86,
      resetDate: "2027-01-01T00:00:00Z",
      isUnlimitedEntitlement: false
    }
  });

  assert.equal(quota.remaining, 258);
  assert.equal(quota.remainingPercentage, 86);
  assert.equal(quota.usedPercentage, 14);
  assert.equal(quota.isUnlimited, false);
});

test("unlimited and absent quota data are not displayed as zero", () => {
  const snapshots = normalizeQuotaSnapshots({
    unlimited: {
      entitlementRequests: -1,
      usedRequests: 17,
      remainingPercentage: 100,
      isUnlimitedEntitlement: true
    },
    unavailable: undefined
  });

  assert.equal(snapshots[0].isUnlimited, true);
  assert.equal(snapshots[0].remaining, null);
  assert.equal(snapshots[0].usedPercentage, null);
  assert.equal(snapshots[1].used, null);
  assert.equal(snapshots[1].remaining, null);
  assert.equal(snapshots[1].remainingPercentage, null);
});

test("quota advice recommends conserving a low balance with time before reset", () => {
  const [quota] = normalizeQuotaSnapshots({
    premium_interactions: {
      entitlementRequests: 300,
      usedRequests: 270,
      remainingPercentage: 10,
      resetDate: "2027-01-01T00:00:00Z",
      isUnlimitedEntitlement: false
    }
  });

  const advice = quotaAdvice([quota], new Date("2026-12-19T00:00:00Z"));
  assert.equal(advice.level, "conserve");
  assert.match(advice.message, /conserve premium requests/);
});

test("quota advice prioritizes planned work when substantial quota resets soon", () => {
  const [quota] = normalizeQuotaSnapshots({
    premium_interactions: {
      entitlementRequests: 300,
      usedRequests: 60,
      remainingPercentage: 80,
      resetDate: "2026-12-19T12:00:00Z",
      isUnlimitedEntitlement: false
    }
  });

  const advice = quotaAdvice([quota], new Date("2026-12-19T01:00:00Z"));
  assert.equal(advice.level, "use-before-reset");
  assert.match(advice.message, /do not generate work just to spend it/);
});

test("CLI report distinguishes token history from quota pacing advice", () => {
  const [quota] = normalizeQuotaSnapshots({
    premium_interactions: {
      entitlementRequests: 300,
      usedRequests: 42,
      remainingPercentage: 86,
      resetDate: "2027-01-01T00:00:00Z",
      isUnlimitedEntitlement: false
    }
  });
  const report = formatReport({
    errors: [],
    quota: [quota],
    advice: quotaAdvice([quota], new Date("2026-12-19T00:00:00Z")),
    daily: [],
    conversations: [],
    sources: [],
    warnings: []
  });

  assert.match(report, /42 used \(14\.0% used\)/);
  assert.match(report, /normal use is fine/);
  assert.match(report, /Daily local usage/);
});
