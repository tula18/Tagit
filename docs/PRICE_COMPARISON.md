# Tagit prices vs Israeli asking prices

Tagit's price today (2026-12-23) for 8 test items, from the same code and sources as Price Check. Nothing was saved to the server.
The asking prices come from listings the owner collects by hand (see `PRICING_ENGINE.md` section 4).

| Item searched | Tagit: like new | Tagit: good | Tagit: fair | Used listings abroad (middle price) | New in Israel (middle price) | Israeli asking price | Looks right? |
|---|---|---|---|---|---|---|---|
| Logitech G923 | ₪550 | ₪500 | ₪400 | 50, $150 | ₪1,578 | | |
| iPhone 13 128GB | ₪800 | ₪730 | ₪580 | 50, $220 | ₪1,699 | | |
| PlayStation 5 | ₪150 | ₪150 | ₪150 | 50, $600 | ₪178 (mostly games) | | **No, see 1** |
| Sony WH-1000XM4 | ₪410 | ₪370 | ₪300 | 50, $116 | ₪897 | | |
| Jolida JD102B | none | none | none | 0 | none | | **No price, see 2** |
| Dyson V11 | ₪520 | ₪480 | ₪380 | 50, $139 | ₪2,215 | | |
| Xiaomi Electric Scooter 4 | none | none | none | 0 | ₪1,409 | | **No price, see 2** |
| IKEA Kivik sofa | ₪480 | ₪440 | ₪350 | 45, $200 | ₪3,435 | | Probably low, see 3 |

## What stands out
1. **PlayStation 5 is wrong.** Tagit never prices a used item above 92% of the new price. The shopping search for "PlayStation 5" returned
   mostly games and controllers, so the "new price" came out at about ₪160 and pulled the console down to ₪150.
2. **No price without exact used listings abroad.** eBay had none for these two searches, so there is nothing to calculate from. New prices alone
   are not used. (A photo scan of the amp gave ₪2,450 on 2026-12-22: it searched differently.)
3. **Spare parts and covers count as the item.** The sofa results include sofa covers at $40 to $110.

## Before and after the listing cleanup (2026-12-23, good condition)

The same live listings, priced by the old and the new rules. The AI check ran 4 times per item to see whether the price stays the same.
The formula is the same.

| Item | Before | After (4 runs) | Used listings kept | New prices kept |
|---|---|---|---|---|
| Aqara Hub M3 | ₪90 | ₪270 every time | 2 of 8 | 11 of 15 |
| PlayStation 5 | ₪210 | ₪2,000 every time | 39 of 50 | 1 to 2 of 40 |
| Dyson V11 | ₪470 | ₪590 to ₪640 | 21 to 24 of 50 | 33 of 40 |
| IKEA Kivik sofa | ₪360 | ₪2,800 to ₪2,900 | 12 to 13 of 45 | 13 of 40 |
| Google Nest Hub | ₪210 | ₪270 to ₪280 | 30 to 31 of 50 | 7 of 19 |
| Logitech G923 | ₪490 | ₪490 to ₪500 | 37 to 40 of 50 | 24 to 27 of 39 |
| iPhone 13 128GB | ₪710 | ₪710 to ₪720 | 37 to 40 of 50 | 9 of 40 |
| Sony WH-1000XM4 | ₪370 | ₪360 every time | 46 to 47 of 50 | 12 to 15 of 40 |
| Jolida JD102B | none | none | 0 | 0 |

The first version of the AI check returned a list of matching numbers and was not steady: on the same 71 sofa listings it kept 71, 36, 6 and 54.
It was replaced the same day by one letter per listing.

Still open: the prices start from used listings abroad, so they are not yet Israeli used prices, and an item with no used listings gets no price.

## With and without the new-price estimate (2026-12-23, good condition)

The same cleaned live listings, priced twice. "New price alone" is the middle new price in Israel × the share for that type.

| Item | Used listings only | New price alone | Combined | Used listings |
|---|---|---|---|---|
| Aqara Hub M3 | ₪270 | ₪280 | ₪280 | 2 |
| Logitech G923 | ₪490 | ₪450 | ₪470 | 34 |
| iPhone 13 128GB | ₪710 | ₪930 | ₪790 | 37 |
| Samsung Galaxy S24 128GB | ₪800 | ₪920 | ₪850 | 34 |
| Sony WH-1000XM4 | ₪360 | ₪470 | ₪390 | 44 |
| Dyson V11 | ₪590 | ₪1,150 | ₪830 | 23 |
| MacBook Air M2 256GB | ₪1,800 | ₪3,060 | ₪2,200 | 41 |
| PlayStation 5 | ₪2,000 | none (2 new prices) | ₪2,000 | 29 |
| IKEA Kivik sofa | ₪2,900 | none (1 shop) | ₪2,900 | 12 |
| Google Nest Hub | ₪290 | none (too few shops) | ₪290 | 24 |
| Xiaomi Electric Scooter 4 | **none** | ₪960 | ₪960 | 0 |
| Bosch WAN28282 washing machine | **none** | ₪1,200 | ₪1,200 | 0 |
| Makita DDF484 (body only) | **none** | ₪230 | ₪230 | 0 |
| Jolida JD102B | none | none | none | 0 |

No Israeli used price has been checked against these yet.
