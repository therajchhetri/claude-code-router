import assert from "node:assert/strict";
import childProcess from "node:child_process";
import test from "node:test";
import {
  isProfileAppMainProcessCommandForTest,
  isProfileAppRunningWithProbeForTest,
  windowsProfileAppMainPidForTest
} from "@ccr/core/profiles/launch-service.ts";

const userDataDir = "/Users/example/.claude-code-router/profiles/codex/codex/.claude-code-router/codex-app-user-data/codex";

test("profile app process detection ignores persistent Chromium helper processes", () => {
  const main = `/Applications/ChatGPT.app/Contents/MacOS/ChatGPT --remote-debugging-port=0 --user-data-dir=${userDataDir}`;
  const renderer = `/Applications/ChatGPT.app/Contents/Frameworks/Codex (Renderer) --type=renderer --user-data-dir=${userDataDir}`;
  const crashpad = `/Applications/ChatGPT.app/Contents/Frameworks/Codex Framework.framework/Helpers/browser_crashpad_handler --monitor-self --database=${userDataDir}/Crashpad --monitor-self-annotation=ptype=crashpad-handler`;

  assert.equal(isProfileAppMainProcessCommandForTest(main, userDataDir), true);
  assert.equal(isProfileAppMainProcessCommandForTest(renderer, userDataDir), false);
  assert.equal(isProfileAppMainProcessCommandForTest(crashpad, userDataDir), false);
  assert.equal(isProfileAppMainProcessCommandForTest("/Applications/ChatGPT.app/Contents/MacOS/ChatGPT", userDataDir), false);
});

test("profile app liveness prefers a tracked application pid before process discovery", () => {
  let discoveryCalls = 0;
  const running = isProfileAppRunningWithProbeForTest(
    { pid: 1234, pidIsLauncher: false, userDataDir },
    {
      isProcessAlive: () => true,
      profileAppMainPid: () => {
        discoveryCalls += 1;
        return undefined;
      }
    }
  );

  assert.equal(running, true);
  assert.equal(discoveryCalls, 0);
});

test("profile app liveness falls back to process discovery after the tracked pid exits", () => {
  let discoveryCalls = 0;
  const running = isProfileAppRunningWithProbeForTest(
    { pid: 1234, pidIsLauncher: false, userDataDir },
    {
      isProcessAlive: () => false,
      profileAppMainPid: () => {
        discoveryCalls += 1;
        return 5678;
      }
    }
  );

  assert.equal(running, true);
  assert.equal(discoveryCalls, 1);
});

test("profile app liveness uses process discovery for launcher pids", () => {
  let pidChecks = 0;
  let discoveryCalls = 0;
  const running = isProfileAppRunningWithProbeForTest(
    { pid: 1234, pidIsLauncher: true, userDataDir },
    {
      isProcessAlive: () => {
        pidChecks += 1;
        return true;
      },
      profileAppMainPid: () => {
        discoveryCalls += 1;
        return undefined;
      }
    }
  );

  assert.equal(running, false);
  assert.equal(pidChecks, 0);
  assert.equal(discoveryCalls, 1);
});

function windowsProfileLookup(t, powershellResult) {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  const lookups = [];
  t.mock.method(childProcess, "spawnSync", (_command, args, options) => {
    lookups.push({ args, options });
    return powershellResult;
  });
  const pid = windowsProfileAppMainPidForTest("C:\\Users\\example\\codex-app-user-data\\codex");
  return { lookups, pid };
}

test("#1576 Windows profile app lookup bounds PowerShell with a timeout and still finds the main pid", (t) => {
  const { lookups, pid } = windowsProfileLookup(t, { status: 0, stdout: "1234\n", stderr: "" });
  assert.equal(lookups.length, 1);
  assert.ok(lookups[0].args.some((arg) => String(arg).includes("Get-CimInstance Win32_Process")));
  const { timeout } = lookups[0].options;
  assert.ok(Number.isFinite(timeout) && timeout > 0, `expected a positive timeout, got ${timeout}`);
  assert.equal(pid, 1234);
});

test("#1576 Windows profile app lookup treats a timed-out PowerShell as not running and ignores partial output", (t) => {
  const { lookups, pid } = windowsProfileLookup(t, {
    error: Object.assign(new Error("spawnSync powershell.exe ETIMEDOUT"), { code: "ETIMEDOUT" }),
    signal: "SIGTERM",
    status: null,
    stderr: "",
    stdout: "1234\n"
  });
  assert.equal(lookups.length, 1);
  assert.equal(pid, undefined);
});
