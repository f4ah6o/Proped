import fs from "node:fs";
import path from "node:path";

function collectNamedFiles(root, names) {
  const found = new Map([...names].map((name) => [name, []]));
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        visit(candidate);
      } else if (entry.isFile() && found.has(entry.name)) {
        found.get(entry.name).push(candidate);
      }
    }
  };
  visit(root);
  return found;
}

function parseJsonFile(file, label, errors) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    errors.push(`${label}_json_invalid`);
    return null;
  }
}

export function validateStrictSandboxPreflight(preflight) {
  const errors = [];
  const requireEqual = (field, expected) => {
    if (preflight?.[field] !== expected) errors.push(`preflight_${field}_invalid`);
  };
  requireEqual("schemaVersion", 1);
  requireEqual("ok", true);
  requireEqual("runtime", "strict-sandbox-preflight");
  requireEqual("diagnostic", "strict_sandbox_preflight_passed");
  requireEqual("platform", "linux");
  requireEqual("backend", "bubblewrap");
  requireEqual("loopbackAllowed", true);
  requireEqual("networkDenied", true);
  requireEqual("privateWorkspaceOverlay", true);
  requireEqual("stagePersistence", true);
  requireEqual("hostCheckoutImmutable", true);
  for (const capability of ["filesystem", "network", "process"]) {
    if (preflight?.capabilities?.[capability] !== "strict") {
      errors.push(`preflight_capability_${capability}_invalid`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateOssCampaignArtifact(artifactRoot) {
  const root = path.resolve(artifactRoot);
  const errors = [];
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return {
      ok: false,
      diagnostic: "oss_campaign_artifact_invalid",
      root,
      errors: ["artifact_root_missing"],
      preflightPath: null,
      summaryPath: null,
    };
  }

  const files = collectNamedFiles(root, new Set(["runtime-preflight.json", "summary.json"]));
  const preflightFiles = files.get("runtime-preflight.json");
  const summaryFiles = files.get("summary.json");
  if (preflightFiles.length !== 1) errors.push("preflight_file_count_invalid");
  if (summaryFiles.length !== 1) errors.push("summary_file_count_invalid");

  const preflightPath = preflightFiles.length === 1 ? preflightFiles[0] : null;
  const summaryPath = summaryFiles.length === 1 ? summaryFiles[0] : null;
  const preflight = preflightPath ? parseJsonFile(preflightPath, "preflight", errors) : null;
  const summary = summaryPath ? parseJsonFile(summaryPath, "summary", errors) : null;

  if (preflight) {
    const validation = validateStrictSandboxPreflight(preflight);
    errors.push(...validation.errors);
  }
  if (summary) {
    if (summary.ok !== true) errors.push("summary_gate_failed");
    if (summary.schemaVersion !== 3) errors.push("summary_schema_version_invalid");
    if (summary.runtime !== "unknown-web-project-benchmark") errors.push("summary_runtime_invalid");
    if (typeof summary.semanticHash !== "string" || summary.semanticHash.length === 0) {
      errors.push("summary_semantic_hash_missing");
    }
  }

  return {
    ok: errors.length === 0,
    diagnostic: errors.length === 0
      ? "oss_campaign_artifact_valid"
      : "oss_campaign_artifact_invalid",
    root,
    errors,
    preflightPath,
    summaryPath,
    preflight: preflight
      ? {
          schemaVersion: preflight.schemaVersion,
          diagnostic: preflight.diagnostic,
          platform: preflight.platform,
          backend: preflight.backend,
          capabilities: preflight.capabilities,
          loopbackAllowed: preflight.loopbackAllowed,
          networkDenied: preflight.networkDenied,
          privateWorkspaceOverlay: preflight.privateWorkspaceOverlay,
        }
      : null,
    summary: summary
      ? {
          schemaVersion: summary.schemaVersion,
          runtime: summary.runtime,
          ok: summary.ok,
          semanticHash: summary.semanticHash,
          corpus: summary.corpus ?? null,
        }
      : null,
  };
}
