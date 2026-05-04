# standdown.js

Affiliate stand-down detection for cashback browser extensions. Detects
when a user has already been attributed by another affiliate publisher
and refuses to overwrite their attribution — the behavior that separates
a legitimate cashback extension from the Honey-style attribution hijack
that got that whole category sued in 2024 and forced Google to overhaul
Chrome Web Store policy in 2025.

This is the public mirror of the stand-down module bundled in the
[GrowRo](https://growro.com) Chrome extension. Released under MIT so any
cashback extension can vendor it and meet the same compliance bar
without rewriting from scratch.

If you ship it in your own extension and find network-specific affiliate
markers we missed, **PRs welcome**.

## What it does

Two signals, evaluated on every supported-retailer page load:

1. **Affiliate URL parameters** on the landing page:
   `afsrc`, `cjevent`, `irclickid`, `irgwc`, `awc`, `ranmid`, `raneaid`,
   `ransiteid`, `sscid`, `xs`, `xtz`, `clickref`. Case-insensitive.
2. **Affiliate redirector domains** as `document.referrer`:
   39 domains across CJ, Awin, Rakuten, ShareASale, Pepperjam,
   Partnerize, Sovrn, Skimlinks, FlexOffers, Webgains, Howl.

If either fires and the chain isn't ours (no self-marker on the URL,
referrer isn't one of our own domains), `recordAffiliation()` writes a
session-length cooldown to `chrome.storage.session`. While the cooldown
is active, the calling content script is expected to suppress its
activation prompt. The cooldown clears automatically when the user
closes the browser.

## Window choice: session-length

[Impact's published spec](https://help.impact.com/brand/what-would-you-like-to-learn-about/platform-features/tracking/stand-down-policy-explained)
accepts "minimum 30 minutes OR the full browser session, whichever is
longer." We chose session-length (`chrome.storage.session`, cleared when
the browser closes) over a fixed timer because it matches how users
actually think about "this shopping session" — if you close the browser
and come back later, fresh start.

## API

```js
import {
  detectAffiliation,
  recordAffiliation,
  getCooldown,
  clearCooldown,
} from "./standdown.js";

// On every retailer page load:
const hit = detectAffiliation(window.location.href, document.referrer);
if (hit) {
  await recordAffiliation(retailerDomain, hit);
}
const cooldown = await getCooldown(retailerDomain);
if (cooldown) { /* render stand-down indicator instead of activation prompt */ }
```

`detectAffiliation(url, referrer) → { source, detail } | null`
- Returns `null` if the chain is ours or no affiliation detected.
- Returns `{ source: "param" | "redirector", detail: string }` otherwise.

`recordAffiliation(retailerDomain, info) → Promise<void>`
- Writes a session-length cooldown keyed by the eTLD+1 of `retailerDomain`.
- Cleared when the browser session ends (uses `chrome.storage.session`).

`getCooldown(retailerDomain) → Promise<{ source, detail, detectedAt } | null>`
- Returns the active cooldown record or null.
- No expiry math — `chrome.storage.session` clears the entire store on
  browser close, so individual entries don't need TTLs.

`clearCooldown(retailerDomain) → Promise<void>`
- Drops our cooldown record for one retailer. **Don't expose this to
  users as an "ignore stand-down" override** — that would recreate the
  Honey-style hijack this module exists to prevent. Reserved for clean-
  state operations (test fixtures, settings-panel reset, dev tooling).

## How to use it in your own extension

1. Copy `standdown.js` into your extension's source tree.
2. Adjust `OUR_DOMAINS` to your domains (so you don't stand down to
   yourself when your own redirect chain runs through your own splash
   page).
3. Stamp your outbound destination URLs with `afsrc=1` and a marker
   only your code knows (e.g. `mybrand_clk=<id>`). Update
   `detectAffiliation()` to recognize your marker as "self" — see
   `OUR_CLICK_PARAM` in this file.
4. Make sure your manifest declares the `storage` permission (which
   covers both `chrome.storage.local` and `chrome.storage.session`).
   `chrome.storage.session` requires Chrome 102+, well below any
   reasonable Manifest V3 baseline.

The detection rule lists are flat data — `AFFILIATE_PARAMS` and
`AFFILIATE_REDIRECTORS`. Add networks as you discover them. The upstream
community list at
[piedotorg/standdown-domains](https://github.com/piedotorg/standdown-domains)
is the original seed but has been frozen since Feb 2025; supplement
yours.

## Tests

```
npm test
```

Pure-function tests via Node's built-in test runner. No dependencies; no
DOM. Covers the three contract groups:

1. Other-publisher chains MUST detect.
2. Our own chain MUST be skipped (self-marker, our domain referrers).
3. No signal MUST return null (clean URL, non-affiliate params, malformed
   inputs).

## References

- [Chrome Web Store affiliate-ads policy](https://developer.chrome.com/docs/webstore/program-policies/affiliate-ads)
- [Pie blog — `afsrc=1` advocacy](https://blog.pie.org/afsrc-1-a-simple-option-for-consistent-stand-down-in-affiliate-marketing/)
- [Impact Stand-Down Policy](https://help.impact.com/brand/what-would-you-like-to-learn-about/platform-features/tracking/stand-down-policy-explained)
- [Awin Soft Click](https://www.awin.com/us/compliance-and-regulations/soft-click)
- [Honey lawsuit (consolidated)](https://www.cohenmilstein.com/case-study/in-re-paypal-honey-browser-extension-litigation/)

## License

MIT — see [LICENSE](./LICENSE).

Copyright (c) 2024-2026 Shotai, LLC. GrowRo is a product of Shotai, LLC.
