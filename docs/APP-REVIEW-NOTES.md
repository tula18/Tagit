# Tagit — App Review Notes (Guideline 1.2: User-Generated Content)

Tagit has a peer-to-peer marketplace ("Tagit Market"). Listings, seller names and Tagit chat are user-generated. This document describes the safeguards Apple Guideline 1.2 and Google Play's UGC policy require, and where a reviewer can see each one in the app.

> Status: written in Phase 4 (local build, `APP_ENV=dev`). Demo-account credentials and the production support inbox are filled in at Phase 6/7, before submission.

## 1. Filtering objectionable content (before it is published)

Every listing goes through `POST /listing-publish` on the server. The client cannot skip it: the `listings` table rejects direct inserts.

1. **Stage A safety category.** The AI identification step marks unsafe or prohibited items (`safety_category`). Those scans can't be posted at all (`LISTING_REJECTED`).
2. **Hebrew/English text filter** (`packages/shared/src/market/moderation.ts`). It runs on the title, description, brand and model. Before matching, the text is normalized: Unicode NFKC, lower-cased, Hebrew niqqud and cantillation marks removed, geresh/gershayim removed, final letters folded (ך→כ, ם→מ, ן→נ, ף→פ, ץ→צ), Cyrillic/Greek look-alike letters mapped to Latin, leetspeak decoded (`g4n`), and spaced-out letters re-joined (`g.u.n`). Hebrew terms also match with common prefixes (ו/ה/ב/ל/מ/ש/כ) and suffixes.
   - **Instant reject** (weapons, ammunition, drugs, ID documents): אקדח, רובה, נשק, תחמושת, סכין קפיצית, טייזר, ריטלין, קנאביס, תעודת זהות, מריחואנה, קוקאין, גראס, gun, ammo, ammunition, pistol, rifle, taser, oxy, oxycodone, oxycontin, xanax, weed, cannabis, marijuana, cocaine, ritalin, fake id.
   - **Held for human review** (signs of counterfeit or stolen goods): רפליקה, העתק, חיקוי, ללא חשבונית, בלי שאלות, replica, 1:1, first copy, AAA (case-sensitive, AAA batteries excluded), super clone, no receipt.
   - **Exemptions** for legitimate products that contain a blocked word: glue/heat/massage/nail/paint/water/toy guns, אקדח דבק / עיסוי / סיליקון / מסמרים, רובה מים, weed trimmer/eater, ID-card covers, OxyClean.
3. **Stolen-photo check.** A perceptual hash (dHash) of the front photo is compared with every photo other accounts have used (`similar_photos`, Hamming distance ≤ 6). A match with 3 or more other sellers is rejected and adds an abuse strike. A single match holds the listing for review.
4. **Broker / reseller scoring** (`broker_score`). It scores: many active listings, reused photos, phone numbers or links in the text, "wholesale" or "shipping nationwide" wording, and a new account. A score of 60 or more holds the listing for review.
5. **Posting limits.** 5 active listings and 3 per day (Pro: 25 and 10). Accounts in their first week are limited further. A first listing needs an account at least 24 hours old, at least one completed scan, and an attested (non-emulator) device.
6. **Snapshot integrity.** The price-comparison data shown on a listing (fair value, p25–p75, "Great Deal") is copied from the server-side scan when the listing is published, and the seller can't edit it.

## 2. Reporting

On any listing, **••• → Report listing** offers these reasons: Scam, Prohibited item, Counterfeit, Wrong price, Spam, Other (with an optional note). `POST /listing-report` responds the same way every time ("Thanks — we'll review this listing"), so reporters can't probe the result.

Each report gets a weight, so a few accounts can't take down a competitor:

| Reporter | Weight |
|---|---|
| Attested device, account at least 14 days old, at least one completed scan | 1.0 |
| Attested device, account at least 48 hours old | 0.5 |
| Anyone else (newer account, or unattested / emulator device) | 0.1 |
| Seller with an active listing in the same category within 10 km (competitor) | × 0.3 |
| Reporter linked to the seller by referral, sharing the seller's device, or blocked by the seller | 0 |

Each device and each account can report a listing only once, and each account can file 20 reports per day.

**Automatic hiding** happens only for *Scam* or *Prohibited* reports, when the total weight reaches 2.0 or more from at least 2 different devices and at least 2 different network ranges (reports with weight 0 don't count toward this). The listing becomes `hidden_auto` and is queued for moderators. If no moderator reviews it within **72 hours** and the total weight is still under 3.0, an hourly `pg_cron` job (`listing-auto-restore`) restores it.

## 3. Blocking

From a listing's ••• menu, **Block seller** (confirmed in a dialog) means:
- the blocked user's listings disappear from the blocker's feed and search results, and the blocker's listings disappear for them;
- neither person can open a new chat thread or post in an existing one. The database enforces this with row-level security (`blocked_between()`), not only the app;
- neither person can reveal the other's WhatsApp number (`reveal_seller_phone`).

## 4. Chat safety

- Tagit chat is **text only**: no images, files or voice notes. Only the buyer and the seller can read a thread (RLS), and each account can send 20 messages per minute.
- The server tags messages that match scam patterns (`payment` — Bit/PayBox screenshot requests; `link` — courier or payment links; `overpay` — overpayment-and-refund schemes). Both people see an amber warning chip in Hebrew or English.
- Links from accounts younger than 7 days appear masked as `[•••]`. Links to tagit.app and checkcoverage.apple.com are always allowed.
- Before the WhatsApp hand-off, the buyer sees an amber safety banner (meet in a public place, never pay in advance) and the Safe Deal guide. Each account can reveal a limited number of phone numbers per day.

## 5. Contacting us

- In-app: **My Stuff → Settings → Support** opens an email to `EXPO_PUBLIC_SUPPORT_EMAIL` (default `support@tagit.app`; the owner confirms the production inbox in Phase 6).
- Reports go to the moderation queue (`listing_reports`). The plan is to act on objectionable content within 24 hours.

## 6. Notes for the reviewer (filled in at Phase 6/7)

- **Demo account:** an email-magic-link account that is listed in `APP_REVIEW_ALLOWLIST_EMAILS`. The allowlist skips only the *first-listing* checks (24-hour account age, completed scan, attested device), so a reviewer can post right away. The text filter, photo check, limits and reporting all still apply.
- **What to try:** Market tab → open any listing → ••• → Report / Block. Post a listing whose title contains "אקדח" or "gun" and it is rejected immediately. Use "replica" and the listing is held for review.
- Location is approximate (coarse, when-in-use only) and used only to choose the 5/10/25 km feed radius. A seller's position is rounded to a 500 m grid before it is stored.
