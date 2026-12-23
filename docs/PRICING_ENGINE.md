# Tagit Price Engine v2 — design proposal (Israel first)

Status: **partly built** (section 5, steps 0 and 1); the rest is a proposal. Replaces spec §7.4 step 6 (flat `market_factor` 1.15 on US eBay comps) and the comps
sources feeding it. Everything below stays **deterministic Stage B** (locked): same inputs + same parameter file → same price.
No LLM decides a price.

## 1. Why v1 fails in Israel

| Problem | Evidence (Dec 2026) |
|---|---|
| Too low | iPhone 13 128GB → ₪620. Israeli dealers sell used / display units from ~₪1,000; iPhone 14 used/refurb ₪1,149–1,450 (Zap). |
| One flat factor | Measured gaps differ by category: EU/US used ≈ 1.18 (consoles) … 1.46 (laptops); IL/US new ≈ 0.94 (tools) … 1.34 (appliances). |
| eBay licence | eBay API License §9.5 forbids using eBay content "to suggest or model prices"; §8.1(d) needs written permission to derive average prices; §8.1(b)(2) bans mixing with other sources. v1 does all three. |
| Single source | When eBay misses (Jolida amp: 2 rows), there is no price at all. |

## 2. Architecture — several independent estimators, one deterministic blend

```
Stage A identity ──► Signal collectors (parallel, cached) ──► Estimators ──► Blend + guards ──► tiers
                     • IL new retail (Serper gl=il)             E1 anchor × retention
                     • IL refurb/display/used dealer rows       E2 foreign used × category factor
                     • Foreign used asking (Google Shopping)     E3 IL dealer-used ceiling/anchor
                     • Tagit sold (own data)                     E4 Tagit sold (grows over time)
                     • Model facts (release year, launch price)
```

Each estimator returns `{ value_ils, n, dispersion, weight }` or nothing. The blend is a **weighted median** of the
available estimates, then clamped by guards. Every number used comes from real listings or a versioned parameter file.

### Estimators

**E1 — Israeli anchor × retention (works for almost everything, incl. appliances).**
`E1 = P_newIL × R(category, brandTier, ageYears)`
- `P_newIL`: p25 of matched Serper `gl=il` new-retail rows (already fetched today). If the model is no longer sold new
  (iPhone 13), use its **launch price**: `launch_usd × fx × newFactorIL[category]` (measured IL/US new ≈ 1.0–1.35).
- `R`: retention curve `max(floor, R0 × (1−d)^age)` per category/brand tier, measured from 60 models (e.g. iPhone:
  R0 0.92, d 0.23 → 1y 0.71, 3y 0.42, 5y 0.25; MacBook 0.88/0.15; over-ear headphones 0.45/0.07; large appliances
  0.55/0.12). Parameters live in `pricing/params.il.ts`.
- Needs `release_year` and `launch_price_usd` per model: new optional Stage A fields (facts the vision model already
  knows; validated ranges), with a small curated table overriding them for the top ~300 models.

**E2 — Foreign used market × category factor.**
`E2 = median(foreign used asking) × fx × usedFactorIL[category] × activeToSold 0.85`
- Source: Google Shopping used/refurbished rows (SearchAPI, gl=us) — the same SERP-API basis the spec already uses for
  Serper. **Not eBay Browse** (licence). eBay stays only for showing linked listings, if at all.
- `usedFactorIL` starts from measured EU/US used ratios (phones 1.37, laptops 1.46, audio 1.37, consoles 1.18,
  home 1.31) and is then tuned on the Israeli test set (§4).

**E3 — Israeli dealer used/refurb/display rows.**
Serper `gl=il` rows whose titles carry `משומש|מחודש|תצוגה|refurbished|open box` and pass the model match.
Dealer prices include warranty, so they are a **ceiling** for private sale: `E3 = p25 × dealerToPrivate` (start 0.85, tuned).
Used both as an estimate (low weight) and as an upper guard.

**E4 — Tagit sold.** Spec `tagit_sold` rows; weight grows with n (0 at n=0 → dominant at n≥10). Over time this replaces
the others, as Mercari-style marketplaces do.

### Blend & guards (deterministic)
1. Weights: `w = base[estimator] × matchQuality × min(1, n/5) × 1/(1 + IQR/median)`; base E4 1.3, E2 1.0, E1 0.8, E3 0.5.
2. `fair = weightedMedian(estimates)`; quick/top from pooled comps as today (p25 / min(p75, 1.35×median)).
3. Guards: `fair ≤ 0.92 × P_newIL` (retail ceiling; since 2026-12-23 only with new prices from 3 shops or more); `fair ≤ E3 ceiling` when E3 exists;
   `fair ≥ floor[category] × P_newIL`.
4. Confidence = agreement between estimators (spread of the estimates) × total n. Labels: "Market estimate · Active
   listings" / "Limited data" as in the spec.
5. Condition multipliers, ceilings, bundle/parts guards, rounding: unchanged from spec §7.4 steps 4, 5, 7.

### Identity quality (feeds every estimator)
- Lens consensus correction (shipped 21 Dec) + "Not right?" name drives the search (shipped).
- Relevance filter per spec step 1 (trigram ≥ 0.6) applied per estimator.

### Antiques and collectibles (owner request, 2026-12-22)
Antiques break the main method: there is no new price to start from, and age can add value. They get their own path.

**Recognising them.** Stage A adds `item_era` (`modern` / `vintage` / `antique` / `unknown`), `maker`, `period`, `origin`,
`materials`, and the visible evidence for each (maker's mark, signature, construction). No evidence → "unknown", never a guess.
No new category: the spec's category list stays, `item_era` switches the path.

**Photos.** For `vintage` / `antique`, photo 3 asks for the maker's mark, signature or underside instead of a barcode.

**Questions** (kinds for `AI_QUESTIONS.md`; multipliers are first guesses, to be tuned):

| Kind | Codes → multiplier |
|---|---|
| `age_proof` | `documented` (papers, receipt, appraisal) 1.15 · `marked` (mark or signature) 1.0 · `unproven` 0.7 |
| `restoration` | `original` 1.0 · `old_repair` 0.85 · `refinished` 0.7 · `damaged` 0.5 |

**Price.**
- E1 (new price × retention), the new-price ceiling and the new-price floor are **off**.
- Main source: similar pieces matched on maker + type + period, from Google Shopping used rows and photo search (Lens) matches that show a
  price. Asking prices for antiques often sit far above sale prices, so they need their own asking-to-sold factor (start 0.6, tuned).
- Auction results would be the best source; use one only if its terms allow it (none checked yet).
- E4 (Tagit sold) as for other items.

**Result.** Always a range with "Estimate, not an appraisal". Fewer than 5 matching pieces, or `unknown` era → no price; the app says what
would help (a photo of the mark, the maker's name) and suggests an appraiser. Such a scan is not counted against the user.

**Limits.** Photos cannot prove age or authenticity; the app never says "authentic". Pieces that may be archaeological, and ivory or other
protected-species materials, are refused. Israel restricts trade in antiquities (the law's cut-off is the year 1700, as far as we
know): confirm the rules with a lawyer before release.

## 3. Worked example — iPhone 13 128GB, good condition (illustrative, untuned)
- E1: launch $799 × 3.32 × 1.19 = ₪3,157 × R(iPhone, 5y) 0.25 → **₪790**
- E2: Google Shopping used median ~$245 × 3.32 × 1.37 × 0.85 → **₪945**
- E3: dealer used/display p25 ~₪1,000 × 0.85 → **₪850** (and ceiling ₪1,000)
- Blend → **~₪850** fair (vs ₪620 today). Tuning on real Israeli listings decides the final factors.

## 4. Calibration — Israeli test scenarios (Yad2 / Facebook Marketplace)
Yad2 and Facebook terms ban automated collection, so **no scraping and no browser automation**. The owner browses and
records listings by hand; they are used **only offline for tuning**, never shipped, displayed or stored in production.

- File: `tools/calibration/il-listings.json` (dev-only, outside the app and functions bundles).
- One row per listing:
  ```json
  { "item": "iPhone 13 128GB", "category": "phones", "condition": "good", "askingIls": 1100,
    "source": "yad2", "seenOn": "2026-12-22", "notes": "battery 86%" }
  ```
- Target: 20–30 rows to start, 3–5 per category (phones, laptops, consoles/gaming, audio, small + large appliances,
  tools), mixing ages. Plus 5–10 antiques / vintage pieces whose sale price or appraisal is known.
- `pnpm calibrate` (Deno): runs the real engine (live signals, cached) on every row and reports per-category median
  absolute % error and bias vs `askingIls × askToSold` (start 0.9).
- Tuning: grid-search over `usedFactorIL`, `newFactorIL`, retention `R0/d`, `dealerToPrivate`, blend base weights;
  minimise median abs error with a leave-one-out check so it doesn't over-fit 30 rows. The winning parameters are
  written to `pricing/params.il.ts` with a version + date; the app uses that file (deterministic).
- Re-run monthly; later replaced by Tagit sold data (spec's "auto-calibrated monthly from Tagit Market sold rows").

## 5. Build plan (after approval)
0. **Built 2026-12-23: clean listings** (does not change the price formula).
   - Title rule: the item's model number must be in the listing title, and "Pro", "Max" or "Mini" right after the name is another model. Resale sites in the shopping results do not count as new prices.
   - AI check (`LISTING_SORT=on`): the fast model reads titles only, never prices, and removes other models, accessories and used units
     sold as new. If it fails, the title rule alone is used. It gives every title its own letter, in groups of 34. Tested on 7 items, 4 runs
     each, against a careful answer from the stronger model (which is not perfect either):

     | Way of asking | Wrong listings kept | Good listings dropped | Median time |
     |---|---|---|---|
     | List the matching numbers (first version) | 44% | 7% | 1.5 s |
     | One letter per title, all at once | 17% | 8% | 1.5 s |
     | One letter per title, groups of 34 (used) | 11% | 7% | 1.2 s |
     | One letter per title, groups of 20 | 16% | 6% | 1.0 s |
   - Bad shopping search (fewer than 3 matching new prices): searched once more with the plain name. Still bad, or the AI check failed:
     saved for 1 day instead of weeks. Prices saved before this are no longer used.
1. **Built 2026-12-23: price from today's new price in Israel (E1)**, switch `NEW_PRICE_ESTIMATE` (blank = no new-price estimate).
   - `estimate = middle new price in Israel × the share a used item in good condition keeps`. One price per shop (its lowest), at least 3 shops,
     and not when the prices are too far apart. Code: `packages/shared/src/pricing/newPrice.ts`.
   - **Changed from the design above:** no release year and no launch price. Used prices were compared with today's new price for 40 models
     (US used asking median × 0.85 ÷ US new median). The share hardly depends on the model's age, because the new price has already dropped:
     iPhone 13 to 16 kept 0.69 to 0.81 with no trend. So there is one share per type and nothing is asked of the AI.
   - Combined with the used listings as a weighted geometric mean. Weights: used `min(1, n/8) / (1 + spread)`, new `0.8 × min(1, shops/8) / (1 + spread)`,
     × 0.6 when the share is a guess. Tagit sales push the new-price part out as they reach 10.
   - No used listings: the new-price estimate alone, range −25% / +30%, shown as limited data.
   - The two estimates more than 2× apart: shown as limited data, confidence at most 45.

   | Type | Share | Basis (measured share, middle prices) |
   |---|---|---|
   | iPhone | 0.60 | 0.62 to 0.81; set lower because the oldest "new" iPhones in the US cost close to used ones |
   | Other phones | 0.50 | 0.43 to 0.71; same reason |
   | Mac | 0.70 | 0.68 to 0.85 |
   | Headphones | 0.45 | 0.36, 0.51 |
   | Earbuds | 0.30 | 0.24, 0.30 |
   | Console | 0.52 | 0.41 to 0.64 |
   | Camera | 0.55 | 0.45 to 0.73 |
   | Cordless vacuum | 0.45 | 0.36 to 0.52 |
   | Worn shoes and clothes | 0.30 | 0.22 to 0.34 of the launch price (2 models) |
   | Computers, gaming gear, audio, robot vacuums, smart home, tools, appliances, furniture, bikes, other | 0.25 to 0.50 | **first guesses** or 1 to 3 weak measurements; they count 40% less |

   **Before launch:** the US used prices behind the measured shares came from eBay (21 Dec), so the licence problem in section 1 applies to
   them too. Measure the shares again from another source, or tune them on Israeli listings (section 4).
2. Collectors: IL dealer-used rows from Serper (free, already fetched); Google Shopping used as the primary foreign source.
3. Estimators E2–E4 + blend + guards in `computeValuation` (pure functions; existing tests kept, new golden tests).
   Antiques path: `item_era` fields, E1 and new-price guards off, own factor, range-only result (after `AI_QUESTIONS.md` is built).
4. eBay Browse removed from pricing (kept behind a flag for display-only listings, or dropped).
5. Calibration tool + first tuning on the owner's test set; ASSUMPTIONS.md updated with every parameter's source.
6. verify:staging extended with an Israeli golden set (iPhone 13, G923, Jolida amp, an appliance, a marked antique, an unmarked old piece).

## 6. Decisions needed
- Approve replacing spec §7.4 step 6 (flat 1.15) with this blend — it changes the spec's pricing method (still deterministic).
- eBay: drop from pricing (recommended) or keep and ask eBay for written permission.
- Antiques: range only, no price below 5 matching pieces, and that scan is free — OK?
- Model facts from the vision model (release year, launch price) with a curated override table — OK?

## Tests

```powershell
pnpm test:pricing
```
Runs offline, free, in seconds: the engine suite, the older unit tests, and the server tests for listing cleanup and Price Check.
The suite is `packages/shared/src/pricing/engine.test.ts`: one price worked out by hand, 8 whole items with exact prices, junk listings that
must not move a price, and rules checked on 400 random markets. Its listings are made up; no vendor data is stored in the project.
On 2026-12-23 the engine was broken on purpose in 19 ways (in a copy) and the suite noticed all 19.

A changed price in the suite must be a decision, not an accident. The suite proves the engine follows its rules; it cannot prove the prices are
right for Israel. That needs real Israeli used prices (section 4).
