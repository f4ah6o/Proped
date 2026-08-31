#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  validateOssCampaignArtifact,
  validateStrictSandboxPreflight,
} from "../protocol/oss-campaign-artifact.mjs";

const validPreflight = {
  schemaVersion: 1,
  ok: true,
  runtime: "strict-sandbox-preflight",
  diagnostic: "strict_sandbox_preflight_passed",
  platform: "linux",
  backend: "bubblewrap",
  capabilities: {
    filesystem: "strict",
    network: "strict",
    process: "strict",
  },
  loopbackAllowed: true,
  networkDenied: true,
  privateWorkspaceOverlay: true,
  stagePersistence: true,
  hostCheckoutImmutable: true,
};

const validSummary = {
  schemaVersion: 3,
  ok: true,
  runtime: "unknown-web-project-benchmark",
  semanticHash: "fixture-semantic-hash",
  corpus: { id: "external-production", schemaVersion: 1 },
};

assert.deepEqual(validateStrictSandboxPreflight(validPreflight), { ok: true, errors: [] });
for (const [field, value, expectedError] of [
  ["ok", false, "preflight_ok_invalid"],
  ["diagnostic", "strict_sandbox_preflight_failed", "preflight_diagnostic_invalid"],
  ["platform", "darwin", "preflight_platform_invalid"],
  ["loopbackAllowed", false, "preflight_loopbackAllowed_invalid"],
  ["privateWorkspaceOverlay", false, "preflight_privateWorkspaceOverlay_invalid"],
]) {
  const result = validateStrictSandboxPreflight({ ...validPreflight, [field]: value });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes(expectedError), field);
}
const weakCapability = validateStrictSandboxPreflight({
  ...validPreflight,
  capabilities: { ...validPreflight.capabilities, network: "constrained" },
});
assert.ok(weakCapability.errors.includes("preflight_capability_network_invalid"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proped-oss-artifact-"));
try {
  const valid = path.join(tmp, "valid");
  fs.mkdirSync(valid);
  fs.writeFileSync(path.join(valid, "runtime-preflight.json"), `${JSON.stringify(validPreflight)}\n`);
  fs.writeFileSync(path.join(valid, "summary.json"), `${JSON.stringify(validSummary)}\n`);
  const validResult = validateOssCampaignArtifact(valid);
  assert.equal(validResult.ok, true);
  assert.equal(validResult.diagnostic, "oss_campaign_artifact_valid");
  assert.equal(validResult.summaryPath, path.join(valid, "summary.json"));

  const cli = spawnSync(process.execPath, [
    "scripts/validate_oss_campaign_artifact.mjs",
    valid,
    "--summary-path",
  ], { cwd: process.cwd(), encoding: "utf8", shell: false });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout.trim(), path.join(valid, "summary.json"));

  const missingPreflight = path.join(tmp, "missing-preflight");
  fs.mkdirSync(missingPreflight);
  fs.writeFileSync(path.join(missingPreflight, "summary.json"), `${JSON.stringify(validSummary)}\n`);
  assert.ok(validateOssCampaignArtifact(missingPreflight).errors.includes("preflight_file_count_invalid"));

  const failedPreflight = path.join(tmp, "failed-preflight");
  fs.mkdirSync(failedPreflight);
  fs.writeFileSync(path.join(failedPreflight, "runtime-preflight.json"), `${JSON.stringify({ ...validPreflight, ok: false })}\n`);
  fs.writeFileSync(path.join(failedPreflight, "summary.json"), `${JSON.stringify(validSummary)}\n`);
  assert.ok(validateOssCampaignArtifact(failedPreflight).errors.includes("preflight_ok_invalid"));

  const failedSummary = path.join(tmp, "failed-summary");
  fs.mkdirSync(failedSummary);
  fs.writeFileSync(path.join(failedSummary, "runtime-preflight.json"), `${JSON.stringify(validPreflight)}\n`);
  fs.writeFileSync(path.join(failedSummary, "summary.json"), `${JSON.stringify({ ...validSummary, ok: false })}\n`);
  assert.ok(validateOssCampaignArtifact(failedSummary).errors.includes("summary_gate_failed"));

  const legacy = path.join(tmp, "legacy");
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, "summary.json"), `${JSON.stringify(validSummary)}\n`);
  const legacyCli = spawnSync(process.execPath, [
    "scripts/validate_oss_campaign_artifact.mjs",
    legacy,
    "--summary-path",
  ], { cwd: process.cwd(), encoding: "utf8", shell: false });
  assert.equal(legacyCli.status, 1);
  assert.match(legacyCli.stderr, /preflight_file_count_invalid/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  runtime: "oss-campaign-artifact-test",
  rejectsFailedWorkflowEvidence: true,
  requiresStrictPreflight: true,
}));
