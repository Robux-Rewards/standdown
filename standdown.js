// Stand-down compliance for cashback browser extensions.
//
// SPDX-License-Identifier: MIT
// Copyright (c) 2024-2026 Shotai, LLC (GrowRo is a product of Shotai, LLC)
//
// Free to copy under the MIT license. Bundled in the GrowRo Chrome
// extension; designed to be extractable as a standalone module — see
// STANDDOWN_README.md for the standalone-repo bootstrapping notes. If
// you ship it in your own extension and find network-specific affiliate
// markers we missed, PRs welcome.
//
// Networks (CJ, Impact, Awin, Rakuten, Sovrn, FlexOffers, ShareASale, etc.)
// require us to detect when a user was already attributed to another publisher
// and "stand down" — suppress our prompt, don't fire our affiliate redirect —
// for that retailer for the duration of the upstream attribution window.
// This is the load-bearing wrong Honey was sued for: silent affiliate-cookie
// overwrite. Chrome Web Store policy (June 10, 2025) makes it a removal-class
// violation independent of the lawsuit.
//
// Detection strategy: every time we evaluate whether to show the banner on a
// supported retailer, we check (a) the current URL's query params and (b) the
// document.referrer (or in background, the navigation source) against a list
// of known affiliate parameters and redirector domains. If either matches, we
// record the affiliation in chrome.storage.session keyed by the retailer's
// domain. While the cooldown is active, content.js suppresses all activation
// prompts on that retailer.
//
// Sources:
//   - https://github.com/piedotorg/standdown-domains  (MIT, vendored + augmented)
//   - https://app.impact.com/pcontent/stand-down-policy.ihtml
//   - https://www.awin.com/us/compliance-and-regulations/soft-click
//   - https://blog.pie.org/afsrc-1-a-simple-option-for-consistent-stand-down-in-affiliate-marketing/
//
// Window choice: session-length. Impact's spec accepts minimum 30 minutes OR
// the full browser session, whichever is longer. We chose session-length
// (chrome.storage.session, cleared when the browser closes) over a fixed
// timer because it matches how users actually think about "this shopping
// session" — if you close the browser and come back later, fresh start.

// ---------------------------------------------------------------------------
// Detection rules
// ---------------------------------------------------------------------------

// Affiliate query parameters. If any is present on a retailer landing URL,
// the user was sent there by an affiliate publisher.
//
// Verified against each network's published parameter doc — see citations in
// docs/COMPLIANCE.md. Lowercase comparison.
const AFFILIATE_PARAMS = [
  "afsrc",      // Universal stand-down flag (Pie, Impact, Wildfire honor)
  "cjevent",    // CJ Affiliate landing param
  "irclickid",  // Impact (modern landings)
  "irgwc",      // Impact (legacy landings)
  "awc",        // Awin Click Checksum
  "ranmid",     // Rakuten Advertising
  "raneaid",    // Rakuten Advertising
  "ransiteid",  // Rakuten Advertising
  "sscid",      // ShareASale server-to-server click ID
  "xs",         // Skimlinks
  "xtz",        // Skimlinks / Sovrn
  "clickref",   // Partnerize
];

// Affiliate redirector domains. If document.referrer (or the navigation
// source URL) matches one, the user just came from another publisher's
// affiliate redirect.
//
// Vendored from piedotorg/standdown-domains, augmented with networks the
// upstream list misses (Skimlinks, FlexOffers, Impact-tenant variations,
// Sovrn redirector). Match is on the eTLD+1 — strip "www." prefix.
const AFFILIATE_REDIRECTORS = new Set([
  // CJ Affiliate (rotating fleet)
  "anrdoezrs.net", "dpbolvw.net", "jdoqocy.com", "kqzyfj.com", "tkqlhce.com",
  "apmebf.com", "qksrv.net", "qksz.net", "afcyhf.com", "awltovhc.com",
  "ftjcfx.com", "lduhtrp.net", "tqlkg.com", "awxibrm.com", "cualbr.com",
  "rnsfpw.net", "vofzpwh.com", "yceml.net", "commission-junction.com",
  // Awin
  "awin1.com", "tk.awin.com",
  // Rakuten Advertising (LinkSynergy)
  "click.linksynergy.com", "linksynergy.jrs5.com", "tk.jrs5.com",
  // ShareASale
  "shareasale.com", "shrsl.com",
  // Pepperjam / Partnerize
  "gopjn.com", "pjtra.com", "pjatr.com", "pntra.com", "pntrac.com",
  "pntrs.com", "pepperjamnetwork.com", "prf.hn",
  // Sovrn / VigLink
  "redirect.viglink.com", "redirectingat.com",
  // Skimlinks
  "go.skimresources.com", "go.redirectingat.com",
  // FlexOffers
  "track.flexlinkspro.com",
  // Webgains
  "track.webgains.com",
  // Howl
  "go.howl.link",
]);

// Our own domains — never stand down to ourselves (e.g. when our /r/:clickId
// splash page redirects through to a retailer).
const OUR_DOMAINS = new Set([
  "growro.com",
  "growro.fly.dev",
  "localhost",
]);

// ---------------------------------------------------------------------------
// Detection helpers
// ---------------------------------------------------------------------------

function eTLDPlus1(hostname) {
  return String(hostname || "").toLowerCase().replace(/^www\./, "");
}

function isOurDomain(hostname) {
  const host = eTLDPlus1(hostname);
  // Match localhost with or without port; everything else is exact.
  if (host.startsWith("localhost")) return true;
  return OUR_DOMAINS.has(host);
}

// Our own attribution marker — server stamps this on every outbound
// destination URL alongside afsrc=1 (see server/lib/affiliateLinks.js).
// Its presence tells us "this attribution chain is ours" and we should
// not stand down to our own afsrc.
const OUR_CLICK_PARAM = "growro_clk";

// Returns { source: "param" | "redirector", detail: string } if the URL or
// referrer indicates a prior affiliate attribution by *another* publisher;
// null otherwise (including when the chain is ours).
//
// `referrer` is optional — pass document.referrer in the content script, or
// the previous-URL from webNavigation events in the background.
export function detectAffiliation(url, referrer = "") {
  let u;
  try { u = new URL(url); } catch { return null; }

  // First: is this OUR attribution chain? If our growro_clk marker is on
  // the URL, the user got here via our /api/activate redirect — even if
  // the URL also has afsrc=1 (we put it there) and the referrer is a
  // network redirector (we routed through Sovrn, etc.). Treat as not-
  // affiliated-to-anyone-else.
  if (u.searchParams.has(OUR_CLICK_PARAM)) return null;

  // Also skip if the referrer is one of our own domains — covers the
  // /r/:clickId splash → retailer hop where we don't go through a
  // network redirector.
  if (referrer) {
    try {
      const r = new URL(referrer);
      if (isOurDomain(r.hostname)) return null;
    } catch {}
  }

  // 1. URL query params on the current landing.
  for (const [key] of u.searchParams) {
    if (AFFILIATE_PARAMS.includes(key.toLowerCase())) {
      return { source: "param", detail: key.toLowerCase() };
    }
  }

  // 2. Referrer is one of our affiliate redirectors.
  if (referrer) {
    try {
      const r = new URL(referrer);
      const host = eTLDPlus1(r.hostname);
      if (AFFILIATE_REDIRECTORS.has(host)) {
        return { source: "redirector", detail: host };
      }
    } catch {}
  }

  return null;
}

// ---------------------------------------------------------------------------
// Cooldown storage
// ---------------------------------------------------------------------------
//
// Cooldowns live in chrome.storage.session, which is automatically cleared
// when the browser session ends. That gives us the "session-length" stand-
// down window — if a user was attributed to another publisher and shops at
// the same retailer 30 minutes later in the same browser session, we still
// stand down. Once they close the browser and come back, fresh start.
//
// chrome.storage.session is available in Chrome 102+ and doesn't require any
// additional permissions beyond the existing "storage" manifest entry.

const COOLDOWN_KEY = "growro_standdown_cooldowns";

async function readAll() {
  const data = await chrome.storage.session.get(COOLDOWN_KEY);
  return data[COOLDOWN_KEY] || {};
}

async function writeAll(map) {
  await chrome.storage.session.set({ [COOLDOWN_KEY]: map });
}

// Record an affiliation for `retailerDomain`. Called from background or
// content script when detectAffiliation() returns a hit.
export async function recordAffiliation(retailerDomain, info) {
  const host = eTLDPlus1(retailerDomain);
  if (!host) return;
  const map = await readAll();
  map[host] = {
    detectedAt: Date.now(),
    source: info?.source || "unknown",
    detail: info?.detail || "",
  };
  await writeAll(map);
  console.log(`[standdown] recorded ${host} (${info?.source}/${info?.detail}) — session-length cooldown`);
}

// Returns the active cooldown record for this retailer, or null. Caller
// renders nothing on the page if non-null.
export async function getCooldown(retailerDomain) {
  const host = eTLDPlus1(retailerDomain);
  if (!host) return null;
  const map = await readAll();
  const entry = map[host];
  if (!entry) return null;
  return { ...entry };
}

// Drops our cooldown record for one retailer. Use this for clean-state
// operations (test fixtures, a settings-panel reset, dev tooling) — not
// to offer users a "use my extension anyway" override, which would
// recreate the Honey-style attribution hijack this module exists to
// prevent. We never overwrite the upstream affiliate cookie itself;
// this only clears OUR session-storage entry.
export async function clearCooldown(retailerDomain) {
  const host = eTLDPlus1(retailerDomain);
  if (!host) return;
  const map = await readAll();
  delete map[host];
  await writeAll(map);
  console.log(`[standdown] user cleared cooldown for ${host}`);
}
