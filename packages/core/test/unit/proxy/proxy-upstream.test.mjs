import assert from "node:assert/strict";
import test from "node:test";
import { Buffer } from "node:buffer";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import {
  customUpstreamProxyFromConfig,
  upstreamProxyAuthorizationHeader,
  upstreamProxyUrl
} from "@ccr/core/proxy/system-proxy.ts";

test("custom upstream proxy config creates authenticated proxy URLs", () => {
  const config = createDefaultAppConfig();
  config.proxy.upstream = {
    custom: {
      password: "pa:ss",
      port: 8888,
      server: "http://proxy.example.com:8888",
      username: "alice@example.com"
    },
    mode: "custom"
  };

  const upstream = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(upstream?.https);
  assert.equal(
    upstreamProxyUrl(upstream.https),
    "http://alice%40example.com:pa%3Ass@proxy.example.com:8888"
  );
  assert.equal(
    upstreamProxyAuthorizationHeader(upstream.https),
    `Basic ${Buffer.from("alice@example.com:pa:ss").toString("base64")}`
  );
});

test("custom upstream proxy prefers an explicit port in the server string over the port field", () => {
  const config = createDefaultAppConfig();
  config.proxy.upstream = {
    custom: {
      password: "",
      port: 7890,
      server: "127.0.0.1:7891",
      username: ""
    },
    mode: "custom"
  };

  const upstream = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(upstream?.https);
  assert.ok(upstream.http);
  assert.equal(upstreamProxyUrl(upstream.https), "http://127.0.0.1:7891");
  assert.equal(upstream.http.port, 7891);

  config.proxy.upstream.custom.server = "http://proxy.example.com:3128";
  const withScheme = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(withScheme?.https);
  assert.equal(upstreamProxyUrl(withScheme.https), "http://proxy.example.com:3128");

  config.proxy.upstream.custom.server = "127.0.0.1:80";
  const defaultPort = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(defaultPort?.https);
  assert.equal(upstreamProxyUrl(defaultPort.https), "http://127.0.0.1:80");

  config.proxy.upstream.custom.server = "  127.0.0.1:7891/  ";
  const withPath = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(withPath?.https);
  assert.equal(upstreamProxyUrl(withPath.https), "http://127.0.0.1:7891");

  config.proxy.upstream.custom.server = "127.0.0.1:7891\\";
  const withBackslash = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(withBackslash?.https);
  assert.equal(upstreamProxyUrl(withBackslash.https), "http://127.0.0.1:7891");

  config.proxy.upstream.custom.server = "[::1]:8080";
  const ipv6 = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(ipv6?.https);
  assert.equal(ipv6.https.host, "::1");
  assert.equal(upstreamProxyUrl(ipv6.https), "http://[::1]:8080");
});

test("custom upstream proxy falls back to the port field when the server string has no port", () => {
  const config = createDefaultAppConfig();
  config.proxy.upstream = {
    custom: {
      password: "",
      port: 7897,
      server: "127.0.0.1",
      username: ""
    },
    mode: "custom"
  };

  const upstream = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(upstream?.https);
  assert.equal(upstreamProxyUrl(upstream.https), "http://127.0.0.1:7897");

  config.proxy.upstream.custom.server = "127.0.0.1:0";
  const zeroPort = customUpstreamProxyFromConfig(config.proxy.upstream);
  assert.ok(zeroPort?.https);
  assert.equal(upstreamProxyUrl(zeroPort.https), "http://127.0.0.1:7897");
});

test("none and incomplete custom upstream proxy configs do not create proxy servers", () => {
  const config = createDefaultAppConfig();
  config.proxy.upstream = {
    ...config.proxy.upstream,
    mode: "none"
  };
  assert.equal(customUpstreamProxyFromConfig(config.proxy.upstream), undefined);

  config.proxy.upstream = {
    custom: {
      password: "",
      port: 8888,
      server: "",
      username: ""
    },
    mode: "custom"
  };
  assert.equal(customUpstreamProxyFromConfig(config.proxy.upstream), undefined);
});
