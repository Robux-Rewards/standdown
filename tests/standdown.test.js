// Stand-down detection tests.
//
// `standdown.js` is the load-bearing compliance code that decides whether to
// suppress activation on a retailer page. These cases mirror the smoke test
// documented in the README's "Behavior contract" so the public test suite
// catches future regressions automatically.
//
// Pure-function tests — no DOM, no chrome.* APIs (those are exercised by
// the consuming extension's own integration tests).

import { test, describe } from "node:test";
import assert from "node:assert/strict";

const { detectAffiliation } = await import("../standdown.js");

describe("detectAffiliation — other-publisher chains MUST detect", () => {
  test("CJ cjevent param on landing", () => {
    const hit = detectAffiliation("https://walmart.com/?cjevent=abc123");
    assert.deepEqual(hit, { source: "param", detail: "cjevent" });
  });

  test("Impact irclickid param on landing", () => {
    const hit = detectAffiliation("https://walmart.com/?irclickid=xyz");
    assert.deepEqual(hit, { source: "param", detail: "irclickid" });
  });

  test("Awin awc param on landing", () => {
    const hit = detectAffiliation("https://walmart.com/?awc=12345");
    assert.deepEqual(hit, { source: "param", detail: "awc" });
  });

  test("Rakuten ranMID param (case-insensitive)", () => {
    const hit = detectAffiliation("https://macys.com/?ranMID=1234");
    assert.deepEqual(hit, { source: "param", detail: "ranmid" });
  });

  test("CJ redirector domain as referrer", () => {
    const hit = detectAffiliation("https://walmart.com/", "https://anrdoezrs.net/click");
    assert.deepEqual(hit, { source: "redirector", detail: "anrdoezrs.net" });
  });

  test("Skimlinks redirector as referrer", () => {
    const hit = detectAffiliation("https://walmart.com/", "https://go.skimresources.com/?id=abc");
    assert.deepEqual(hit, { source: "redirector", detail: "go.skimresources.com" });
  });

  test("Awin redirector with www. prefix", () => {
    const hit = detectAffiliation("https://walmart.com/", "https://www.awin1.com/cread.php?...");
    assert.deepEqual(hit, { source: "redirector", detail: "awin1.com" });
  });

  test("Rakuten LinkSynergy redirector", () => {
    const hit = detectAffiliation("https://macys.com/", "https://click.linksynergy.com/deeplink?...");
    assert.deepEqual(hit, { source: "redirector", detail: "click.linksynergy.com" });
  });
});

describe("detectAffiliation — our own chain MUST be skipped", () => {
  test("URL contains our growro_clk marker", () => {
    const hit = detectAffiliation("https://walmart.com/?afsrc=1&growro_clk=clk_abc");
    assert.equal(hit, null);
  });

  test("growro_clk wins even when a competing param is present", () => {
    // If we successfully attributed via our chain, the upstream cjevent
    // shouldn't matter — the marker tells us to skip detection.
    const hit = detectAffiliation("https://walmart.com/?cjevent=abc&growro_clk=clk_x");
    assert.equal(hit, null);
  });

  test("referrer is our production domain", () => {
    const hit = detectAffiliation("https://walmart.com/?afsrc=1", "https://growro.fly.dev/r/clk_abc");
    assert.equal(hit, null);
  });

  test("referrer is our marketing domain", () => {
    const hit = detectAffiliation("https://walmart.com/", "https://growro.com/something");
    assert.equal(hit, null);
  });

  test("referrer is localhost (dev environment)", () => {
    const hit = detectAffiliation("https://walmart.com/", "http://localhost:3000/r/clk");
    assert.equal(hit, null);
  });
});

describe("detectAffiliation — no signal MUST return null", () => {
  test("clean URL with no params, no referrer", () => {
    assert.equal(detectAffiliation("https://walmart.com/cart"), null);
  });

  test("URL with non-affiliate params (e.g. utm_source)", () => {
    assert.equal(detectAffiliation("https://walmart.com/?utm_source=email"), null);
  });

  test("non-affiliate referrer (e.g. google)", () => {
    assert.equal(detectAffiliation("https://walmart.com/", "https://google.com/search"), null);
  });

  test("malformed URL doesn't throw", () => {
    assert.equal(detectAffiliation("not-a-url"), null);
  });

  test("malformed referrer doesn't throw", () => {
    assert.equal(detectAffiliation("https://walmart.com/", "not-a-url"), null);
  });
});
