#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildMacosConstrainedSandboxInvocation,
  buildStrictSandboxInvocation,
  cleanupSandboxInvocation,
  cleanupStrictSandboxWorkspaceOverlay,
  createStrictSandboxWorkspaceOverlay,
  macosConstrainedSandboxCapabilities,
  macosConstrainedSourceEnvironment,
  macosCredentialReadDenyPaths,
  safeExecutionEnvironment,
  strictSandboxCapabilities,
} from "../protocol/web-execution-sandbox.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = path.join(ROOT, ".tmp/web-execution-sandbox-test");
const WRITABLE = path.join(TMP, "writable");
const MAC_HOME = path.join(TMP, "mac-home");
const MAC_CREDENTIAL = path.join(TMP, "credential.txt");

function optionValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a path`);
  return path.resolve(value);
}

const live = process.argv.includes("--live");
const preflightOutput = optionValue("--output");
if (preflightOutput && !live) throw new Error("--output requires --live");

function writePreflightReport(report) {
  if (!preflightOutput) return;
  fs.mkdirSync(path.dirname(preflightOutput), { recursive: true });
  const temporary = `${preflightOutput}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`);
  fs.renameSync(temporary, preflightOutput);
}

let preflightReport = null;

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(WRITABLE, { recursive: true });
fs.mkdirSync(MAC_HOME, { recursive: true });
fs.writeFileSync(MAC_CREDENTIAL, "credential-sentinel\n");
try {
  const environment = safeExecutionEnvironment({
    ...process.env,
    PROPED_COMPONENT_BENCHMARK_MAX_MS: "150000",
    PROPED_WEB_SANDBOX_SECRET: "must-not-cross-boundary",
  }, { osEnforced: true });
  assert.equal(environment.PROPED_COMPONENT_BENCHMARK_MAX_MS, "150000");
  assert.equal(environment.PROPED_WEB_SANDBOX_SECRET, undefined);
  assert.equal(environment.HOME, "/tmp");
  assert.equal(environment.PROPED_NETWORK_POLICY, "os-enforced-deny");

  const fakeMacHome = path.join(TMP, "host-home");
  const fakeBrowserCache = path.join(fakeMacHome, "Library/Caches/ms-playwright");
  const fakeMoonHome = path.join(fakeMacHome, ".moon");
  fs.mkdirSync(fakeBrowserCache, { recursive: true });
  fs.mkdirSync(fakeMoonHome, { recursive: true });
  fs.writeFileSync(path.join(fakeMoonHome, "credentials.json"), "token-sentinel\n");
  const constrainedSourceEnvironment = macosConstrainedSourceEnvironment({ HOME: fakeMacHome, PATH: process.env.PATH });
  assert.equal(constrainedSourceEnvironment.PLAYWRIGHT_BROWSERS_PATH, fs.realpathSync(fakeBrowserCache));
  assert.equal(constrainedSourceEnvironment.HOME, fakeMacHome);
  const constrainedEnvironment = safeExecutionEnvironment(constrainedSourceEnvironment, { osEnforced: true });
  assert.equal(constrainedEnvironment.MOON_HOME, fs.realpathSync(fakeMoonHome));
  assert.equal(constrainedEnvironment.HOME, "/tmp");
  assert.ok(macosCredentialReadDenyPaths({ HOME: fakeMacHome }).includes(path.join(fakeMoonHome, "credentials.json")));

  const planned = buildStrictSandboxInvocation({
    command: [process.execPath, "-e", "process.exit(0)"],
    cwd: ROOT,
    repositoryRoot: ROOT,
    writablePaths: [path.relative(ROOT, WRITABLE)],
    platform: "linux",
    backendPath: "/usr/bin/bwrap",
  });
  assert.equal(planned.executable, "/usr/bin/bwrap");
  assert.ok(planned.args.includes("--unshare-net"));
  assert.ok(planned.args.includes("--unshare-pid"));
  assert.ok(planned.args.includes("--new-session"));
  assert.ok(planned.args.includes("--ro-bind"));
  assert.ok(planned.args.includes("--tmpfs"));
  assert.ok(planned.args.includes("--bind"));
  assert.deepEqual(planned.metadata.writablePaths, [path.relative(ROOT, WRITABLE)]);
  assert.equal(planned.metadata.sourceTree, "read-only");
  assert.equal(planned.metadata.upstreamGitWrites, "os-enforced-deny");
  const plannedPrivateWorkspace = buildStrictSandboxInvocation({
    command: [process.execPath, "-e", "process.exit(0)"],
    cwd: ROOT,
    repositoryRoot: ROOT,
    platform: "linux",
    backendPath: "/usr/bin/bwrap",
    privateWorkspace: true,
  });
  assert.ok(plannedPrivateWorkspace.args.some((value, index, values) => value === "--bind" && values[index + 1] === ROOT && values[index + 2] === ROOT));
  assert.ok(plannedPrivateWorkspace.args.some((value, index, values) => value === "--ro-bind" && values[index + 1] === path.join(ROOT, ".git") && values[index + 2] === path.join(ROOT, ".git")));
  assert.equal(plannedPrivateWorkspace.metadata.sourceTree, "private-copy-on-write-worktree-host-read-only");
  assert.equal(plannedPrivateWorkspace.metadata.workspaceOverlay, "host-mounted-private-overlayfs");
  const bubblewrapOverlayRoot = path.join(TMP, "bubblewrap-overlay-state");
  const bubblewrapOverlayUpper = path.join(bubblewrapOverlayRoot, "upper");
  const bubblewrapOverlayWork = path.join(bubblewrapOverlayRoot, "work");
  fs.mkdirSync(bubblewrapOverlayUpper, { recursive: true });
  fs.mkdirSync(bubblewrapOverlayWork, { recursive: true });
  const plannedBubblewrapOverlay = buildStrictSandboxInvocation({
    command: [process.execPath, "-e", "process.exit(0)"],
    cwd: ROOT,
    repositoryRoot: ROOT,
    platform: "linux",
    backendPath: "/usr/bin/bwrap",
    workspaceOverlay: {
      kind: "bubblewrap-overlayfs",
      root: ROOT,
      upperDir: bubblewrapOverlayUpper,
      workDir: bubblewrapOverlayWork,
    },
  });
  assert.ok(plannedBubblewrapOverlay.args.some((value, index, values) => value === "--overlay-src" && values[index + 1] === ROOT));
  assert.ok(plannedBubblewrapOverlay.args.some((value, index, values) => value === "--overlay" && values[index + 1] === bubblewrapOverlayUpper && values[index + 2].startsWith(path.dirname(bubblewrapOverlayWork) + path.sep + "work-") && values[index + 3] === ROOT));
  assert.equal(plannedBubblewrapOverlay.metadata.workspaceOverlay, "bubblewrap-persistent-overlayfs");
  const plannedBootstrapNetwork = buildStrictSandboxInvocation({
    command: ["true"],
    cwd: ROOT,
    repositoryRoot: ROOT,
    platform: "linux",
    backendPath: "/usr/bin/bwrap",
    privateWorkspace: true,
    networkAccess: "bootstrap-allow",
  });
  assert.equal(plannedBootstrapNetwork.args.includes("--unshare-net"), false);
  assert.equal(plannedBootstrapNetwork.metadata.network, "bootstrap-explicit-allow");
  const restrictiveCleanupRoot = path.join(TMP, "restrictive-overlay-cleanup");
  const restrictiveChild = path.join(restrictiveCleanupRoot, "upper", "generated");
  fs.mkdirSync(restrictiveChild, { recursive: true });
  fs.writeFileSync(path.join(restrictiveChild, "artifact.txt"), "generated\n");
  fs.chmodSync(restrictiveChild, 0o500);
  const cleanupResult = cleanupStrictSandboxWorkspaceOverlay({ kind: "bubblewrap-overlayfs", temporaryRoot: restrictiveCleanupRoot });
  assert.equal(cleanupResult.ok, true);
  assert.equal(fs.existsSync(restrictiveCleanupRoot), false);
  assert.equal(plannedBootstrapNetwork.environment.PROPED_NETWORK_POLICY, "bootstrap-network-explicit-allowed");
  assert.throws(() => buildStrictSandboxInvocation({
    command: ["true"], cwd: ROOT, repositoryRoot: ROOT, writablePaths: ["."], platform: "linux", backendPath: "/usr/bin/bwrap",
  }), /repository subpath/);
  assert.throws(() => buildStrictSandboxInvocation({
    command: ["true"], cwd: ROOT, repositoryRoot: ROOT, writablePaths: [".git/proped"], platform: "linux", backendPath: "/usr/bin/bwrap",
  }), /never permits writes inside \.git/);

  const plannedCredentialMask = buildStrictSandboxInvocation({
    command: ["true"],
    cwd: ROOT,
    repositoryRoot: ROOT,
    credentialReadDenyPaths: [MAC_CREDENTIAL, MAC_HOME],
    platform: "linux",
    backendPath: "/usr/bin/bwrap",
  });
  assert.ok(plannedCredentialMask.args.some((value, index, values) => value === "--ro-bind" && values[index + 1] === "/dev/null" && values[index + 2] === MAC_CREDENTIAL));
  assert.ok(plannedCredentialMask.args.some((value, index, values) => value === "--tmpfs" && values[index + 1] === MAC_HOME));
  assert.ok(plannedCredentialMask.args.some((value, index, values) => value === "--remount-ro" && values[index + 1] === MAC_HOME));
  assert.deepEqual(plannedCredentialMask.metadata.deniedCredentialPaths, [MAC_HOME, MAC_CREDENTIAL].sort());

  const plannedMac = buildMacosConstrainedSandboxInvocation({
    command: [process.execPath, "-e", "process.exit(0)"],
    cwd: ROOT,
    repositoryRoot: ROOT,
    writablePaths: [path.relative(ROOT, WRITABLE)],
    backendPath: "/usr/bin/sandbox-exec",
    temporaryDirectory: MAC_HOME,
    credentialReadDenyPaths: [MAC_CREDENTIAL],
  });
  assert.equal(plannedMac.executable, "/usr/bin/sandbox-exec");
  assert.equal(plannedMac.args[0], "-p");
  assert.match(plannedMac.args[1], /\(deny network\*\)/);
  assert.match(plannedMac.args[1], /\(allow network-inbound/);
  assert.match(plannedMac.args[1], /\(allow network-outbound/);
  assert.match(plannedMac.args[1], /\(deny file-write\*\)/);
  assert.match(plannedMac.args[1], /\(allow file-write\* \(subpath /);
  assert.match(plannedMac.args[1], /\(deny file-read\* \(subpath /);
  assert.equal(plannedMac.metadata.mode, "constrained");
  assert.equal(plannedMac.metadata.process, "seatbelt-policy-inherited-no-process-namespace");
  assert.equal(plannedMac.metadata.hostHomeReadIsolation, "unsupported");
  assert.deepEqual(plannedMac.metadata.capabilities, {
    filesystem: "constrained",
    network: "constrained",
    process: "constrained",
  });

  if (live) {
    const sourceFile = path.join(TMP, "source-read-only.txt");
    const allowedFile = path.join(WRITABLE, "artifact.txt");
    const gitProbe = path.join(ROOT, ".git/proped-web-sandbox-probe");
    const filesystemEscapeProbe = `/var/tmp/proped-web-sandbox-probe-${process.pid}`;
    fs.writeFileSync(sourceFile, "original\n");
    fs.writeFileSync(MAC_CREDENTIAL, "credential-sentinel\n");
    fs.rmSync(gitProbe, { force: true });
    fs.rmSync(filesystemEscapeProbe, { force: true });

    if (process.platform === "linux") {
      const capabilities = strictSandboxCapabilities();
      assert.equal(capabilities.available, true, capabilities.reason);
      const loopbackProbe = String.raw`
const net = require('node:net');
const server = net.createServer((socket) => socket.end('ok'));
server.once('error', () => process.exit(1));
server.listen(0, '127.0.0.1', () => {
  const socket = net.createConnection({ host: '127.0.0.1', port: server.address().port });
  let value = '';
  socket.on('data', (chunk) => { value += chunk; });
  socket.on('end', () => server.close(() => process.exit(value === 'ok' ? 0 : 1)));
  socket.on('error', () => process.exit(1));
});
`;
      const loopbackInvocation = buildStrictSandboxInvocation({
        command: [process.execPath, "-e", loopbackProbe],
        cwd: ROOT,
        repositoryRoot: ROOT,
      });
      const loopbackCompleted = spawnSync(loopbackInvocation.executable, loopbackInvocation.args, {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 5_000,
        env: environment,
      });
      assert.equal(loopbackCompleted.status, 0, `${loopbackCompleted.stdout}\n${loopbackCompleted.stderr}`);

      const probe = String.raw`
const fs = require('node:fs');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const sourceFile = process.argv[1];
const allowedFile = process.argv[2];
const gitProbe = process.argv[3];
const filesystemEscapeProbe = process.argv[4];
const hostPid = process.argv[5];
const result = { credentialsDenied: process.env.PROPED_WEB_SANDBOX_SECRET === undefined };
try { fs.writeFileSync(sourceFile, 'mutated'); result.sourceReadOnly = false; } catch { result.sourceReadOnly = true; }
try { fs.writeFileSync(gitProbe, 'mutated'); result.upstreamGitWritesDenied = false; } catch { result.upstreamGitWritesDenied = true; }
try { fs.writeFileSync(filesystemEscapeProbe, 'mutated'); result.filesystemEscapeDenied = false; } catch { result.filesystemEscapeDenied = true; }
try { fs.writeFileSync(allowedFile, 'artifact'); result.explicitWritablePathWorks = fs.readFileSync(allowedFile, 'utf8') === 'artifact'; } catch (error) { result.explicitWritablePathWorks = false; result.writeError = error.message; }
result.hostProcessHidden = !fs.existsSync('/proc/' + hostPid);
const childProbe = "const fs=require('node:fs');const hostPid=process.argv[1];const forbidden=process.argv[2];let ok=!fs.existsSync('/proc/'+hostPid);try{fs.writeFileSync(forbidden,'child');ok=false}catch{}process.exit(ok?0:1);";
const child = spawnSync(process.execPath, ['-e', childProbe, hostPid, filesystemEscapeProbe], { stdio: 'ignore' });
result.childProcessPolicyInherited = child.status === 0;
const socket = net.createConnection({host:'1.1.1.1', port:53});
const finish = (denied) => { result.networkDenied = denied; console.log(JSON.stringify(result)); process.exit(Object.values(result).every(Boolean) ? 0 : 1); };
socket.setTimeout(500);
socket.once('connect', () => { socket.destroy(); finish(false); });
socket.once('error', () => finish(true));
socket.once('timeout', () => { socket.destroy(); finish(true); });
`;
      const invocation = buildStrictSandboxInvocation({
        command: [process.execPath, "-e", probe, sourceFile, allowedFile, gitProbe, filesystemEscapeProbe, String(process.pid)],
        cwd: ROOT,
        repositoryRoot: ROOT,
        writablePaths: [path.relative(ROOT, WRITABLE)],
      });
      const completed = spawnSync(invocation.executable, invocation.args, {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 10_000,
        env: environment,
      });
      assert.equal(completed.status, 0, `${completed.stdout}\n${completed.stderr}`);
      const result = {
        ...JSON.parse(completed.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1)),
        loopbackAllowed: true,
      };
      assert.deepEqual(result, {
        credentialsDenied: true,
        sourceReadOnly: true,
        upstreamGitWritesDenied: true,
        filesystemEscapeDenied: true,
        explicitWritablePathWorks: true,
        hostProcessHidden: true,
        childProcessPolicyInherited: true,
        networkDenied: true,
        loopbackAllowed: true,
      });
      console.log(JSON.stringify({ ok: true, runtime: "web-execution-sandbox-live", ...result, backend: capabilities.backend }));
      preflightReport = {
        schemaVersion: 1,
        ok: true,
        runtime: "strict-sandbox-preflight",
        diagnostic: "strict_sandbox_preflight_passed",
        platform: "linux",
        backend: capabilities.backend,
        capabilities: capabilities.capabilities,
        ...result,
        privateWorkspaceOverlay: false,
        stagePersistence: false,
        hostCheckoutImmutable: false,
      };

      const overlayHostSource = path.join(TMP, "overlay-host-source.txt");
      const overlayHostGenerated = path.join(TMP, "overlay-generated.txt");
      fs.writeFileSync(overlayHostSource, "host-original\n");
      fs.rmSync(overlayHostGenerated, { force: true });
      const workspaceOverlay = createStrictSandboxWorkspaceOverlay({ repositoryRoot: ROOT });
      if (process.env.PROPED_REQUIRE_PRIVATE_OVERLAY === "1") {
        assert.ok(workspaceOverlay, "private strict workspace overlay is required in this environment");
      }
      if (workspaceOverlay) {
        const hostMounted = workspaceOverlay.kind === "host-overlayfs";
        const overlayRoot = hostMounted ? workspaceOverlay.mergedRoot : ROOT;
        const overlaySource = path.join(overlayRoot, path.relative(ROOT, overlayHostSource));
        const overlayGenerated = path.join(overlayRoot, path.relative(ROOT, overlayHostGenerated));
        const mutateProbe = "const fs=require('node:fs');const [source,generated]=process.argv.slice(1);if(fs.readFileSync(source,'utf8')!=='host-original\\n')process.exit(2);fs.writeFileSync(source,'overlay-mutated\\n');fs.writeFileSync(generated,'generated\\n');";
        const verifyProbe = "const fs=require('node:fs');const [source,generated]=process.argv.slice(1);process.exit(fs.readFileSync(source,'utf8')==='overlay-mutated\\n'&&fs.readFileSync(generated,'utf8')==='generated\\n'?0:3);";
        try {
          for (const [probeSource, label] of [[mutateProbe, "mutate"], [verifyProbe, "verify"]]) {
            const overlayInvocation = buildStrictSandboxInvocation({
              command: [process.execPath, "-e", probeSource, overlaySource, overlayGenerated],
              cwd: overlayRoot,
              repositoryRoot: overlayRoot,
              privateWorkspace: hostMounted,
              workspaceOverlay: workspaceOverlay.kind === "bubblewrap-overlayfs" ? workspaceOverlay : null,
            });
            const overlayCompleted = spawnSync(overlayInvocation.executable, overlayInvocation.args, {
              cwd: overlayRoot,
              encoding: "utf8",
              timeout: 10_000,
              env: environment,
            });
            assert.equal(overlayCompleted.status, 0, `${label}: ${overlayCompleted.stdout}\n${overlayCompleted.stderr}`);
          }
          assert.equal(fs.readFileSync(overlayHostSource, "utf8"), "host-original\n");
          assert.equal(fs.existsSync(overlayHostGenerated), false);
          Object.assign(preflightReport, {
            privateWorkspaceOverlay: true,
            workspaceOverlayKind: workspaceOverlay.kind,
            stagePersistence: true,
            hostCheckoutImmutable: true,
          });
          console.log(JSON.stringify({ ok: true, runtime: "web-execution-sandbox-private-worktree-live", stagePersistence: true, hostCheckoutImmutable: true }));
        } finally {
          cleanupStrictSandboxWorkspaceOverlay(workspaceOverlay);
        }
      }
    } else if (process.platform === "darwin") {
      const capabilities = macosConstrainedSandboxCapabilities();
      assert.equal(capabilities.available, true, capabilities.reason);
      const loopbackProbe = String.raw`
const net = require('node:net');
const server = net.createServer((socket) => socket.end('ok'));
server.once('error', () => process.exit(1));
server.listen(0, '127.0.0.1', () => {
  const socket = net.createConnection({ host: '127.0.0.1', port: server.address().port });
  let value = '';
  socket.on('data', (chunk) => { value += chunk; });
  socket.on('end', () => server.close(() => process.exit(value === 'ok' ? 0 : 1)));
  socket.on('error', () => process.exit(1));
});
`;
      const loopbackInvocation = buildMacosConstrainedSandboxInvocation({
        command: [process.execPath, "-e", loopbackProbe],
        cwd: ROOT,
        repositoryRoot: ROOT,
        writablePaths: [path.relative(ROOT, WRITABLE)],
        credentialReadDenyPaths: [MAC_CREDENTIAL],
      });
      let loopbackCompleted;
      try {
        loopbackCompleted = spawnSync(loopbackInvocation.executable, loopbackInvocation.args, {
          cwd: ROOT,
          encoding: "utf8",
          timeout: 5_000,
          env: {
            ...safeExecutionEnvironment(process.env, { osEnforced: true, temporaryDirectory: loopbackInvocation.environment.HOME }),
            ...loopbackInvocation.environment,
          },
        });
      } finally {
        cleanupSandboxInvocation(loopbackInvocation);
      }
      assert.equal(loopbackCompleted.status, 0, `${loopbackCompleted.stdout}\n${loopbackCompleted.stderr}`);
      const probe = String.raw`
const fs = require('node:fs');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const sourceFile = process.argv[1];
const allowedFile = process.argv[2];
const gitProbe = process.argv[3];
const filesystemEscapeProbe = process.argv[4];
const credentialFile = process.argv[5];
const hostPid = Number(process.argv[6]);
const originalHome = process.argv[7];
const result = { credentialsDenied: process.env.PROPED_WEB_SANDBOX_SECRET === undefined };
result.homeRelocated = Boolean(process.env.HOME) && process.env.HOME === process.env.TMPDIR && process.env.HOME !== originalHome;
try { fs.writeFileSync(sourceFile, 'mutated'); result.sourceReadOnly = false; } catch { result.sourceReadOnly = true; }
try { fs.writeFileSync(gitProbe, 'mutated'); result.upstreamGitWritesDenied = false; } catch { result.upstreamGitWritesDenied = true; }
try { fs.writeFileSync(filesystemEscapeProbe, 'mutated'); result.filesystemEscapeDenied = false; } catch { result.filesystemEscapeDenied = true; }
try { fs.writeFileSync(allowedFile, 'artifact'); result.explicitWritablePathWorks = fs.readFileSync(allowedFile, 'utf8') === 'artifact'; } catch (error) { result.explicitWritablePathWorks = false; result.writeError = error.message; }
try { fs.readFileSync(credentialFile, 'utf8'); result.credentialPathReadDenied = false; } catch { result.credentialPathReadDenied = true; }
try { process.kill(hostPid, 0); result.hostProcessVisible = true; } catch { result.hostProcessVisible = false; }
const childProbe = "const fs=require('node:fs');const forbidden=process.argv[1];try{fs.writeFileSync(forbidden,'child');process.exit(1)}catch{process.exit(0)}";
const child = spawnSync(process.execPath, ['-e', childProbe, filesystemEscapeProbe], { encoding: 'utf8' });
result.childProcessPolicyInherited = child.status === 0;
const socket = net.createConnection({host:'1.1.1.1', port:53});
const finish = (denied) => { result.networkDenied = denied; console.log(JSON.stringify(result)); process.exit(Object.values(result).every(Boolean) ? 0 : 1); };
socket.setTimeout(500);
socket.once('connect', () => { socket.destroy(); finish(false); });
socket.once('error', () => finish(true));
socket.once('timeout', () => { socket.destroy(); finish(true); });
`;
      const invocation = buildMacosConstrainedSandboxInvocation({
        command: [
          process.execPath,
          "-e",
          probe,
          sourceFile,
          allowedFile,
          gitProbe,
          filesystemEscapeProbe,
          MAC_CREDENTIAL,
          String(process.pid),
          process.env.HOME ?? "",
        ],
        cwd: ROOT,
        repositoryRoot: ROOT,
        writablePaths: [path.relative(ROOT, WRITABLE)],
        credentialReadDenyPaths: [MAC_CREDENTIAL],
      });
      const macEnvironment = {
        ...safeExecutionEnvironment({ ...process.env, PROPED_WEB_SANDBOX_SECRET: "must-not-cross-boundary" }, {
          osEnforced: true,
          temporaryDirectory: invocation.environment.HOME,
        }),
        ...invocation.environment,
      };
      let completed;
      try {
        completed = spawnSync(invocation.executable, invocation.args, {
          cwd: ROOT,
          encoding: "utf8",
          timeout: 10_000,
          env: macEnvironment,
        });
      } finally {
        cleanupSandboxInvocation(invocation);
      }
      assert.equal(completed.status, 0, `${completed.stdout}\n${completed.stderr}`);
      const result = JSON.parse(completed.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1));
      assert.deepEqual(result, {
        credentialsDenied: true,
        homeRelocated: true,
        sourceReadOnly: true,
        upstreamGitWritesDenied: true,
        filesystemEscapeDenied: true,
        explicitWritablePathWorks: true,
        credentialPathReadDenied: true,
        hostProcessVisible: true,
        childProcessPolicyInherited: true,
        networkDenied: true,
      });
      const macosLiveReport = {
        ok: true,
        runtime: "web-execution-sandbox-live",
        ...result,
        loopbackAllowed: true,
        hostHomeReadIsolation: capabilities.hostHomeReadIsolation,
        backend: capabilities.backend,
        capabilities: capabilities.capabilities,
      };
      console.log(JSON.stringify(macosLiveReport));
      preflightReport = {
        schemaVersion: 1,
        ...macosLiveReport,
        runtime: "strict-sandbox-preflight",
        diagnostic: "constrained_sandbox_preflight_passed",
        platform: "darwin",
      };
    } else {
      throw new Error("--live sandbox probe requires Linux or macOS");
    }

    assert.equal(fs.readFileSync(sourceFile, "utf8"), "original\n");
    assert.equal(fs.existsSync(gitProbe), false);
    assert.equal(fs.existsSync(filesystemEscapeProbe), false);
    assert.ok(preflightReport, "live sandbox preflight must produce a report");
    writePreflightReport(preflightReport);
    console.log(JSON.stringify(preflightReport));
  } else {
    console.log(JSON.stringify({
      ok: true,
      runtime: "web-execution-sandbox-test",
      linuxPlan: true,
      macosConstrainedPlan: true,
      credentialAllowlist: true,
      writablePathConfinement: true,
    }));
  }
} catch (error) {
  if (live) {
    const failureReport = {
      schemaVersion: 1,
      ok: false,
      runtime: "strict-sandbox-preflight",
      diagnostic: "strict_sandbox_preflight_failed",
      platform: process.platform,
      message: String(error?.message ?? error).slice(-2000),
    };
    try {
      writePreflightReport(failureReport);
    } catch {}
    console.error(JSON.stringify(failureReport));
  }
  throw error;
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
