import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { fetchUpstreamWithFallback } from "@ccr/core/gateway/upstream/executor.ts";
import { fetchWithSystemProxy } from "@ccr/core/proxy/system-proxy-fetch.ts";

const serverHeaderDelayMs = 2500;
const headersTimeoutCode = "UND_ERR_HEADERS_TIMEOUT";

async function withSlowServer(run) {
  const timers = new Set();
  const server = createServer((_request, response) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true }));
    }, serverHeaderDelayMs);
    timers.add(timer);
    response.on("close", () => {
      clearTimeout(timer);
      timers.delete(timer);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await run(`http://127.0.0.1:${port}/v1/messages`);
  } finally {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function causeCodes(error) {
  const codes = [];
  for (let current = error, depth = 0; current && depth < 6; current = current.cause, depth += 1) {
    if (current.code) {
      codes.push(current.code);
    }
  }
  return codes;
}

async function withRecordingGlobalFetch(run) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ init, input });
    return new Response('{"stub":true}', { headers: { "content-type": "application/json" }, status: 200 });
  };
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function upstreamInput(config, upstreamUrl) {
  return {
    body: Buffer.from('{"model":"test-model","messages":[]}'),
    config,
    coreAuthToken: "core-token",
    fallback: { mode: "off", models: [], retryCount: 0 },
    headers: { "content-type": "application/json" },
    method: "POST",
    path: "/v1/messages",
    routedModel: "test-model",
    upstreamUrl
  };
}

function configWithTimeout(timeoutMs) {
  const config = createDefaultAppConfig();
  config.API_TIMEOUT_MS = timeoutMs;
  return config;
}

test("fetchWithSystemProxy applies timeoutMs as the undici headers timeout on direct requests", async () => {
  await withSlowServer(async (url) => {
    await assert.rejects(
      fetchWithSystemProxy(url, { method: "POST", body: "{}" }, { timeoutMs: 200 }),
      (error) => {
        assert.ok(
          causeCodes(error).includes(headersTimeoutCode),
          `expected ${headersTimeoutCode} in cause chain, got ${JSON.stringify(causeCodes(error))}: ${error}`
        );
        return true;
      }
    );
  });
});

test("fetchWithSystemProxy keeps using globalThis.fetch without a positive timeout", async () => {
  await withRecordingGlobalFetch(async (calls) => {
    const url = "http://127.0.0.1:9/v1/messages";

    const withoutOptions = await fetchWithSystemProxy(url, { method: "POST", body: "{}" });
    assert.equal(withoutOptions.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(String(calls[0].input), url);
    assert.equal(calls[0].init.dispatcher, undefined);

    const zeroTimeout = await fetchWithSystemProxy(url, { method: "POST", body: "{}" }, { timeoutMs: 0 });
    assert.equal(zeroTimeout.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.dispatcher, undefined);

    const emptyOptions = await fetchWithSystemProxy(url, { method: "POST", body: "{}" }, {});
    assert.equal(emptyOptions.status, 200);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].init.dispatcher, undefined);
  });
});

test("fetchUpstreamWithFallback honors API_TIMEOUT_MS for the front to core hop", async () => {
  await withSlowServer(async (url) => {
    await assert.rejects(
      fetchUpstreamWithFallback(upstreamInput(configWithTimeout(200), url)),
      (error) => {
        assert.ok(
          causeCodes(error).includes(headersTimeoutCode),
          `expected ${headersTimeoutCode} in cause chain, got ${JSON.stringify(causeCodes(error))}: ${error}`
        );
        return true;
      }
    );
  });
});

test("fetchUpstreamWithFallback returns a usable response when API_TIMEOUT_MS exceeds the core latency", async () => {
  await withSlowServer(async (url) => {
    const result = await fetchUpstreamWithFallback(upstreamInput(configWithTimeout(5000), url));
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("content-type"), "application/json");
    assert.deepEqual(await result.response.json(), { ok: true });
    assert.deepEqual(result.failedAttempts, []);
  });
});
