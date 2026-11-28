import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CONFIGDIR } from "@ccr/core/config/constants.ts";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import {
  gatewayConfigAcceptanceTimeoutMs,
  spawnGatewayProcess
} from "@ccr/core/gateway/core-runtime/supervisor.ts";

test("gateway config acceptance timeout defaults to 30s when env is unset", () => {
  assert.equal(gatewayConfigAcceptanceTimeoutMs({}), 30_000);
});

test("gateway config acceptance timeout honors CCR_GATEWAY_CONFIG_TIMEOUT_MS", () => {
  assert.equal(
    gatewayConfigAcceptanceTimeoutMs({ CCR_GATEWAY_CONFIG_TIMEOUT_MS: "60000" }),
    60_000
  );
});

test("gateway config acceptance timeout trims whitespace and truncates fractions", () => {
  assert.equal(
    gatewayConfigAcceptanceTimeoutMs({ CCR_GATEWAY_CONFIG_TIMEOUT_MS: "  12345.9  " }),
    12_345
  );
});

test("gateway config acceptance timeout rejects invalid or too-small overrides", () => {
  for (const raw of ["", "   ", "abc", "0", "-5000", "999", "NaN", "Infinity"]) {
    assert.equal(
      gatewayConfigAcceptanceTimeoutMs({ CCR_GATEWAY_CONFIG_TIMEOUT_MS: raw }),
      30_000,
      `expected default for ${JSON.stringify(raw)}`
    );
  }
});

test("gateway config acceptance timeout rejection includes captured child output", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "ccr-gateway-timeout-"));
  const stuckEntry = path.join(tempDir, "stuck-gateway.cjs");
  // Write a distinctive stderr line synchronously, then block the event loop so
  // require() never returns: the child neither accepts the config nor exits in time.
  writeFileSync(stuckEntry, [
    'require("node:fs").writeSync(2, "fake gateway stuck loading\\n");',
    "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);",
    ""
  ].join("\n"));

  const previousEntry = process.env.CCR_GATEWAY_ENTRY;
  const previousTimeout = process.env.CCR_GATEWAY_CONFIG_TIMEOUT_MS;
  process.env.CCR_GATEWAY_ENTRY = stuckEntry;
  process.env.CCR_GATEWAY_CONFIG_TIMEOUT_MS = "1000";
  let child;
  try {
    // The child runs with cwd CONFIGDIR, which exists in a real install.
    mkdirSync(CONFIGDIR, { recursive: true });
    const spawned = spawnGatewayProcess(
      // API_TIMEOUT_MS: 0 skips the fetch preload, keeping child startup fast.
      { ...createDefaultAppConfig({}), API_TIMEOUT_MS: 0 },
      {},
      undefined,
      "gateway-config-timeout-test",
      "test-core-auth-token"
    );
    child = spawned.child;
    await assert.rejects(
      spawned.configAccepted,
      (error) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /did not accept runtime config within 1000ms/);
        assert.ok(
          error.message.includes("fake gateway stuck loading"),
          `expected child stderr in timeout message, got: ${error.message}`
        );
        return true;
      }
    );
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    restoreEnv("CCR_GATEWAY_ENTRY", previousEntry);
    restoreEnv("CCR_GATEWAY_CONFIG_TIMEOUT_MS", previousTimeout);
    rmSync(tempDir, { force: true, recursive: true });
  }
});

function restoreEnv(name, value) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
