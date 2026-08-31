#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const workflowPath = new URL("../.github/workflows/oss-campaign.yaml", import.meta.url);
const workflow = fs.readFileSync(workflowPath, "utf8");

const stepIndex = (name) => {
  const index = workflow.indexOf(`      - name: ${name}\n`);
  assert.notEqual(index, -1, `missing workflow step: ${name}`);
  return index;
};
const stepBlock = (name, nextName) => {
  const start = stepIndex(name);
  const end = stepIndex(nextName);
  assert.ok(end > start, `${nextName} must follow ${name}`);
  return workflow.slice(start, end);
};

assert.match(workflow, /runs-on: ubuntu-26\.04/);
assert.doesNotMatch(workflow, /runs-on: ubuntu-latest/);
assert.ok(workflow.includes("PLAYWRIGHT_BROWSERS_PATH: ${{ github.workspace }}/.cache/ms-playwright"));

const order = [
  "Install browser runtime",
  "Verify strict sandbox backend",
  "Restore previous benchmark summary",
  "Materialize pinned OSS corpus",
  "Run OSS benchmark",
  "Validate campaign artifact",
  "Publish KPI summary",
].map(stepIndex);
assert.deepEqual(order, [...order].sort((left, right) => left - right));

const preflight = stepBlock("Verify strict sandbox backend", "Restore previous benchmark summary");
assert.match(preflight, /PROPED_REQUIRE_PRIVATE_OVERLAY: "1"/);
assert.match(preflight, /test_web_execution_sandbox\.mjs --live/);
assert.match(preflight, /--output "\$OUTPUT_ROOT\/runtime-preflight\.json"/);
assert.doesNotMatch(preflight, /sudo/);

const benchmark = stepBlock("Run OSS benchmark", "Validate campaign artifact");
assert.match(benchmark, /--sandbox-mode strict/);
assert.doesNotMatch(benchmark, /sudo/);

const restore = stepBlock("Restore previous benchmark summary", "Materialize pinned OSS corpus");
assert.match(restore, /actions\/runs\/\$\{candidate_run_id\}/);
assert.match(restore, /run_conclusion" != "success"/);
assert.match(restore, /run_name" != "OSS Campaign"/);
assert.match(restore, /run_branch" != "main"/);
assert.match(restore, /validate_oss_campaign_artifact\.mjs .* --summary-path/);
assert.match(restore, /\.workflow_run\.id/);

const validation = stepBlock("Validate campaign artifact", "Publish KPI summary");
assert.match(validation, /validate_oss_campaign_artifact\.mjs "\$OUTPUT_ROOT"/);

assert.match(workflow, /schemaVersion: 2,/);
assert.match(workflow, /strictSandboxPreflight:/);
assert.match(workflow, /loopbackAllowed: preflight\.loopbackAllowed/);
assert.match(workflow, /privateWorkspaceOverlay: preflight\.privateWorkspaceOverlay/);
assert.match(workflow, /Strict sandbox preflight/);
assert.doesNotMatch(workflow, /continue-on-error/);
assert.doesNotMatch(workflow, /caller-enforced/);

const ruby = spawnSync(
  "ruby",
  ["-e", "require 'yaml'; YAML.load_file(ARGV[0]); puts 'yaml-ok'", workflowPath.pathname],
  { encoding: "utf8", shell: false },
);
assert.equal(ruby.status, 0, ruby.stderr);
assert.equal(ruby.stdout.trim(), "yaml-ok");

console.log(JSON.stringify({
  ok: true,
  runtime: "oss-campaign-workflow-test",
  runner: "ubuntu-26.04",
  strictSandboxIdentity: "workflow-user",
  validatedBaselineArtifact: true,
  yamlParsed: true,
}));
