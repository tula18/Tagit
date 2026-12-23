# Known problems

Open problems found while testing. Move an entry to "Fixed" (with the date) once it is fixed and checked.

## Open

### 1. Developer gear covers buttons (development builds only)
- The floating gear is the Expo developer tools button, not part of Tagit. It overlaps "Get Price" and the listing button. It can be
  dragged elsewhere or switched off in the developer menu. Release builds do not have it.

### 2. Few used prices for Israel
- No permitted Israeli source of used prices yet; see `PRICING_ENGINE.md`.

### 3. Scrapingdog refuses photo search
- Staging got HTTP 403 from Scrapingdog on 2026-12-22, on all 3 photo searches checked. SearchAPI took over, so the correction still worked. Check the account and key.

## Planned

- **Better antique scanning:** see `PRICING_ENGINE.md` → Antiques and collectibles.

## Tested, not adopted

- **2026-12-22 · Web search for the escalation model (Sonnet).** Tested outside the app on the owner's photos (amp, Corsair headset,
  B&W speaker, fan heater), 3 runs per photo and setting. Nothing was changed on the server.

  | Setting | Searched | Median time (slowest) | Over the 8 s limit | Cost per call |
  |---|---|---|---|---|
  | No search (today) | - | 5.7 s (6.5 s) | 0 of 21 | $0.016 |
  | Search allowed | 1 of 21 | 5.2 s (9.5 s) | 1 of 21 | $0.024 |
  | Told it must search when unsure | 5 of 18 | 5.5 s (9.2 s) | 2 of 18 | $0.039 |
  | Same, with low thinking | 15 of 18 | 7.6 s (12.1 s) | 7 of 18 | $0.055 |

  - Angled amp photo (name too small to read): right in 0 of 3 without search and 1 of 3 at best with it. One search made it answer
    a different model (JD302B). It searches for the misread name, so the results follow the mistake.
  - The same photo plus a close-up of the name: right in 3 of 3 without search, for $0.017. The straight front photo: also 3 of 3.
  - Speaker: no better with search. Headset and heater: it added a model (Virtuoso SE, EL-35) that nobody has confirmed.
  - Conclusion: a readable label photo fixes what search does not (that path is fixed, see below).

## Fixed

- **2026-12-23 · One wrong "new" price could sink a price.** A used price may not exceed 92% of new, and any single new price set that limit: an
  accessory at ₪99 turned ₪1,000 into ₪90. The limit now needs new prices from at least 3 different shops (owner decision). With 1 or 2 shops there is no limit.
- **2026-12-23 · The order of the listings could change a price.** The same listings in another order gave ₪1,800 or ₪2,000 in a test. Equal prices are now
  always put in the same order. Of 14 real items, one moved (iPhone 13, ₪790 to ₪780).
- **2026-12-23 · Listings without a readable date could crash the price.** If none had one, there was no price at all. They now count half.
- **2026-12-23 · The scan counter said "1 free" again after a restart.** Only the label was wrong; the server still refused the extra scan.
  The used guest scan is now remembered on the device. Unit tested; not seen on a device yet (needs a guest with a scan left).
- **2026-12-23 · Prices sat on the left in Hebrew.** The big price and the prices on listing cards ignored the right-to-left layout.
  Fixed in `Money.tsx`; seen on the emulator in My Stuff and Price Check (the Price Check picture used sample numbers).
- **2026-12-23 · Price Check did not say when a price rests on little data.** Only the scan result did. Price Check now shows the same notice.
- **2026-12-23 · Prices from the wrong listings.** Other models, games, covers and unrelated goods counted as the item, and stayed saved for
  weeks. See `PRICING_ENGINE.md` section 5, step 0; before and after in `PRICE_COMPARISON.md`. Checked in the app: Aqara Hub M3 went from ₪90 to ₪280.
- **2026-12-23 · Foreign prices read as shekels.** Photo search returned prices in rupees and Tagit saved ₹24,746 as ₪24,746. Photo-search
  prices that do not clearly say shekels or US dollars are now dropped. Old saved prices are not used for pricing, but two items
  (Logitech G502 and G915 TKL) keep a wrong "~₪" hint in the Price Check list until they are priced again.
- **2026-12-22 · The question sheet kept a misread name after photo search corrected it.** The sheet now updates itself while it is
  open and says "Name updated from photo search". Checked on the emulator against staging with the angled amp photo alone:
  "Kolida KTA-30 Tube Amplifier" became "Jolida JD102B" a few seconds after the sheet opened.
  Photo search also runs now when prices for the misread name are already saved; before, the second scan of the same item kept the
  wrong name.
- **2026-12-22 · Changing only the detail or label photo did not change the identification.** The front photo matched the earlier scan
  (30-day repeat check), so its first answer came back. Now a new detail or label photo makes the stronger model look at all photos
  and update that same scan: no extra scan is used, at most 3 times per scan. The earlier answer stays if the look fails, if the new
  photo shows something else, or if the model is less sure. Checked on the emulator against staging with the amp: "Xiaolida Tube
  Amplifier" (0.45 sure) became "Jolida JD102B" (0.9) after adding a close-up of the name.
- **2026-12-22 · Old wrong suggestions after a photo-search name correction.** "Which model is it?" kept offering the misread names.
- **2026-12-22 · Racing wheel got the console "Controllers" question.** The item was saved as `gaming|logitech|g923|playstation pc`
  and the rule took "playstation" for the item itself. A platform named only in the variant, or after "for", no longer counts as a
  console, and the AI now writes the questions (`AI_QUESTIONS.md`). Checked on the emulator against staging: the G923 is asked
  whether it works, how worn it is and whether the pedals are included. A photo scanned before the fix can still show its old
  questions for 30 days (the repeat check returns the saved scan).
