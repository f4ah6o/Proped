#!/usr/bin/env node
import { validateOssCampaignArtifact } from "../protocol/oss-campaign-artifact.mjs";

function usage(message = null) {
  if (message) console.error(message);
  console.error("Usage: node scripts/validate_oss_campaign_artifact.mjs <artifact-directory> [--summary-path]");
  process.exit(2);
}

const args = process.argv.slice(2);
const summaryPathOnly = args.includes("--summary-path");
const positional = args.filter((arg) => arg !== "--summary-path");
if (positional.length !== 1) usage();

const result = validateOssCampaignArtifact(positional[0]);
if (!result.ok) {
  console.error(JSON.stringify(result));
  process.exit(1);
}
if (summaryPathOnly) console.log(result.summaryPath);
else console.log(JSON.stringify(result));
