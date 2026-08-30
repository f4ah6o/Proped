# Restore OSS Campaign strict-sandbox execution on hosted Ubuntu

Status: open
Created: 2026-08-31
Priority: P1

## Summary

The scheduled `OSS Campaign` is not reporting a product or corpus regression. Its strict Linux sandbox never starts the target command on GitHub's `ubuntu-24.04` runner when the workflow invokes Bubblewrap as the ordinary `runner` user.

Every attempted strict invocation stops inside Bubblewrap with:

```text
bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted
```

The production matrix then fails its quality gate as a secondary effect. The frontier matrix is reported as successful only because its exploratory thresholds permit zero auto-onboarded targets and a 100% intervention rate; its six runnable targets fail at the same Bubblewrap boundary.

This is a hosted execution-envelope defect. Do not weaken the production gate or reclassify the target failures as project-specific interventions.

## Hosted evidence

| Workflow run | Revision | Production job | Frontier job | Relevant result |
| --- | --- | --- | --- | --- |
| [31965589638](https://github.com/f4ah6o/Proped/actions/runs/31965589638) | `d3d4c141390b12f4499533f95c2efadb62722bf4` | failure | success | First scheduled run; production already had the same `RTM_NEWADDR` diagnostic. |
| [32659157675](https://github.com/f4ah6o/Proped/actions/runs/32659157675) | `e1f6ff7e7ebc53eb8be6d3b22f443ec4a1fe33da` | failure | success | Same sandbox startup failure on the unchanged production corpus. |
| [33335390879](https://github.com/f4ah6o/Proped/actions/runs/33335390879) | `e1f6ff7e7ebc53eb8be6d3b22f443ec4a1fe33da` | failure | success | Same failure for a third consecutive scheduled run. |

The latest run provides the clearest evidence:

- runner image: `ubuntu-24.04` `20260823.283.1`;
- installed backend: Bubblewrap `0.9.0-1ubuntu0.1`;
- pinned corpus materialization completed successfully: 6 checkouts and 11 production targets;
- all 11 production targets recorded the same Bubblewrap diagnostic before their build or generic-browser command could run;
- the four framework builds became `declared_project_build_failed`;
- the seven static targets were left as `completed` with `qualityPassed=false`, zero states, zero transitions, and the same backend diagnostic;
- the production aggregate consequently reported 7/11 auto-onboarded and failed the 11/11, zero-intervention, and deterministic-replay gates;
- six frontier targets reached the sandbox and failed identically; the remaining target stopped earlier because its package-manager runtime was unavailable.

The 7/11 production number and the green frontier job are not valid runtime evidence. They are artifacts of target-level aggregation after a shared infrastructure boundary failed.

## Differential diagnosis

The failure is isolated to the workflow execution envelope:

1. `.github/workflows/oss-campaign.yaml` installs Bubblewrap and then runs `node scripts/proped.mjs web benchmark ... --sandbox-mode strict` directly as the ordinary runner user.
2. `protocol/web-execution-sandbox.mjs` correctly adds `--unshare-net` for strict network denial.
3. Bubblewrap must create and configure a loopback interface when it creates that network namespace. The hosted Ubuntu 24.04 environment rejects its `RTM_NEWADDR` operation before the requested command starts.
4. `strictSandboxCapabilities()` currently proves only that `bwrap` exists on `PATH`; the scheduled workflow has no live backend preflight. It therefore repeats the same infrastructure failure once per target and misattributes it to build/browser stages.
5. The same failure shape is documented upstream for restricted hosts in [bubblewrap issue #745](https://github.com/containers/bubblewrap/issues/745). Removing Bubblewrap's loopback setup is not viable for Proped because the managed browser and local application server must communicate over loopback.

Two repository-controlled comparisons rule out a product regression:

- [CI run 32266006726](https://github.com/f4ah6o/Proped/actions/runs/32266006726) passed the strict sandbox live probe and production baseline on Ubuntu 24.04 with Bubblewrap `0.9.0-1ubuntu0.1` when those commands used the existing `sudo` execution envelope.
- The same run passed `Production external contracts` without `sudo` on `ubuntu-26.04` with Bubblewrap `0.11.1-1ubuntu0.1`.
- [Production contracts run 32269595858](https://github.com/f4ah6o/Proped/actions/runs/32269595858) passed every production shard and both fresh actionable campaigns on `ubuntu-26.04`.
- There is no workflow, protocol, or script diff between that implementation revision `89902ff48733b4f8d4c0c44d8aca369d62210399` and current `e1f6ff7e7ebc53eb8be6d3b22f443ec4a1fe33da`.

## Recommended repair

### 1. Use the established strict-sandbox runner

Pin the OSS campaign matrix to `ubuntu-26.04`, matching `CI / Production external contracts` and `Production contracts`.

This is preferred over elevating the complete benchmark process: it keeps the trusted orchestrator and sandboxed target commands non-root while using the runner/backend combination already proven by the repository's production gates.

Do not leave this job on the moving `ubuntu-latest` alias while strict-sandbox behavior differs across hosted images.

### 2. Add an exact-envelope live preflight

Immediately after installing the browser and Bubblewrap, and before restoring artifacts or materializing any corpus, run:

```yaml
- name: Verify strict sandbox backend
  env:
    PROPED_REQUIRE_PRIVATE_OVERLAY: "1"
  run: node scripts/test_web_execution_sandbox.mjs --live
```

The benchmark must run as the same user with the same relevant runtime paths as this probe. Extend the Linux live probe to assert loopback server/client communication explicitly in addition to external-network denial, filesystem isolation, PID isolation, child-policy inheritance, credential denial, and private overlay persistence.

If the preflight fails, stop once with a stable infrastructure diagnostic such as `strict_sandbox_preflight_failed`. Do not emit per-target `declared_project_build_failed` or `browser_stage_failed` results when no target command started.

### 3. Reject failed campaign artifacts as longitudinal baselines

`Restore previous benchmark summary` currently selects the newest non-expired artifact even when its workflow run failed. All current production artifacts therefore contain an infrastructure-failed summary, and the frontier artifacts can have `summary.ok=true` despite zero valid executions.

Select the newest artifact whose owning workflow run concluded `success` and whose runtime-preflight metadata is valid. Treat existing artifacts without that validity marker as ineligible. Continue uploading failure artifacts for diagnosis, but never use them as the next comparison baseline.

### 4. Pin the workflow contract

Add a dedicated static-workflow regression test for `.github/workflows/oss-campaign.yaml` that verifies:

- the execution job uses `ubuntu-26.04`;
- the strict live preflight occurs before corpus materialization and benchmark execution;
- preflight and benchmark use the same privilege identity and runtime environment;
- both production and frontier paths require a valid preflight;
- the benchmark remains `--sandbox-mode strict`;
- no fallback to `caller-enforced`, removal of `--unshare-net`, threshold relaxation, or retry-based masking is introduced;
- previous-summary restoration accepts only successful, runtime-valid campaign artifacts.

### 5. Keep a bounded Ubuntu 24.04 fallback

If `ubuntu-26.04` cannot remain available, use the already-proven Ubuntu 24.04 `sudo env ... node` pattern for both the live preflight and benchmark, with an explicit environment allowlist for `PATH`, `PLAYWRIGHT_BROWSERS_PATH`, `MOON_HOME`, `COREPACK_HOME`, and any registered managed runtime paths.

This fallback must additionally prove checkout immutability, output ownership/readability, cleanup, credential denial, and capability dropping. It is not the first choice because elevating the trusted orchestrator broadens the privilege boundary.

Do not change host user-namespace/AppArmor sysctls globally, patch Bubblewrap to skip loopback setup, or run the campaign in a weaker sandbox mode.

## Acceptance criteria

- [ ] The OSS workflow has a deterministic strict-sandbox live preflight on its actual hosted runner.
- [ ] The Linux preflight proves both loopback communication and external-network denial.
- [ ] A backend startup failure terminates before corpus execution with one infrastructure-level diagnostic.
- [ ] Failed or runtime-invalid artifacts are never selected as `--previous` input.
- [ ] Production external corpus runs all 11 pinned targets with 11/11 auto-onboarding, zero interventions, deterministic replay for every observed target, and adapter LOC 0.
- [ ] Frontier results reflect target/runtime capability rather than a shared Bubblewrap startup failure.
- [ ] A manual `OSS Campaign` dispatch is green before waiting for the next schedule.
- [ ] No production/frontier threshold, network-denial rule, filesystem/process isolation rule, privacy rule, or target revision is weakened.
- [ ] The static workflow regression test and relevant sandbox/benchmark tests pass.
- [ ] Hosted completion evidence records the exact revision, runner image/version, Bubblewrap version, preflight result, production/frontier job results, and workflow run URL.
