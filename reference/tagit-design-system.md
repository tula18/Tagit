# Tagit (טאגאיט) — Visual Design System & UI Blueprint

**Brand Aesthetic (v4 — Whoop / Revolut editorial):** Whoop × Revolut × Robinhood — serious, calm, architectural, high-trust. Matte obsidian surfaces separated by crisp hairlines, editorial typography with monumental tabular prices, restrained Electric Emerald, and zero neon glow or badge clutter. Palette unchanged from v3: `#090A0C` canvas + `#00E599` Electric Emerald.

---

## 1. Design Principles
1. **Instrument, not marketplace clutter:** Prices look like a live financial ticker (tabular numerals, clean hierarchy), never like a noisy classifieds site.
2. **Camera is the home screen:** App opens straight to the viewfinder with zero onboarding carousels or popups blocking the first scan.
3. **Emerald means money & truth — used sparingly:** Reserve Electric Emerald strictly for (a) the single primary CTA per screen, (b) the active tab indicator, (c) the selected-state 1px border / subtle tint, and (d) key positive signal dots or price-delta text. Never smear green across 5+ pills on one screen.
6. **Zero neon glow:** No radial emerald halos, glow `box-shadow`s, pulsing neon borders, or translucent glowing card backgrounds. Depth comes from matte surface steps + `1px` hairlines.
7. **Badge discipline:** No stacked bubbly `999px` candy pills. Status is communicated with crisp typography, uppercase tracked micro-labels, and understated `5–6px` micro-tags (1px hairline, no bright fill).
8. **Structured lists over nested cards:** Use crisp `1px` horizontal dividers inside lists (Market details, My Stuff rows, Paywall, Share Card top items) instead of cards inside cards.
4. **Native RTL & LTR parity:** Hebrew (`he-IL`, RTL) and English (`en-US`, LTR) are first-class citizens — logical margins (`marginStart`/`marginEnd`), mirrored chevrons/back icons, and currency numerals always rendered left-to-right (`₪1,250`, `$340`).
5. **Tactile & fast:** Every camera snap, question tap, price reveal, and tier switch pairs subtle spring motion with native Expo Haptics.

---

## 2. Color & Semantic Tokens (Dark-Only v1)

### Surfaces & Backgrounds
| Token | Hex | Usage |
|---|---|---|
| `bg.canvas` | `#090A0C` | Root app background (OLED-friendly obsidian, softer than pure `#000`) |
| `bg.surface1` | `#111317` | Primary cards (Result Hero, Market listing card, Vault summary, plans) |
| `bg.surface2` | `#181B21` | Modals, bottom sheets, incoming chat bubbles, inputs, secondary buttons |
| `bg.frame` | `#14171D` | Studio frames for item thumbnails (10px radius, 1px hairline) |
| `bg.shareCard` | `#0C0E12` | 9:16 Share Story Card matte background |
| `bg.cameraScrim` | `rgba(9, 10, 12, 0.72)` | Translucent frosted HUD bars over live camera viewfinder |

### Borders & Dividers
| Token | Value | Usage |
|---|---|---|
| `border.hairline` | `rgba(255, 255, 255, 0.07)` | Default 1px card / control border (defines matte cards without shadows) |
| `border.hairlineStrong` | `rgba(255, 255, 255, 0.11)` | Secondary button stroke, inputs, option chips |
| `divider` | `rgba(255, 255, 255, 0.06)` | 1px horizontal dividers inside structured lists and hero strips |
| `border.shareCard` | `rgba(255, 255, 255, 0.12)` | 1px border of the 9:16 Share Story Card |
| `border.emeraldSelected` | `#00E599` (1px) + fill `rgba(0, 229, 153, 0.08)` | Selected option / plan / tier state only |

### Text Hierarchy
| Token | Hex | Usage |
|---|---|---|
| `text.primary` | `#F7F8FA` | Headings, hero prices, item titles |
| `text.secondary` | `#9AA1AC` | Metadata, condition subtitles, city/distance, timestamps |
| `text.muted` | `#8B929E` | Uppercase micro-labels, captions, placeholders |
| `text.onEmerald` | `#07090B` | Bold dark ink on Electric Emerald primary buttons |

### Brand & Semantic Accents
| Token | Hex | Soft Tint (12% bg) | Usage |
|---|---|---|---|
| `accent.emerald` | `#00E599` | `rgba(0, 229, 153, 0.08)` | Single primary CTA, active tab indicator, selected state, signal dots, positive deltas |
| `accent.emeraldPressed` | `#00C482` | — | Pressed state for primary CTA |
| `semantic.amber` | `#F59E0B` | `rgba(245, 158, 11, 0.14)` | Low-confidence warning, "Snap model label" prompt, "Fair Price" / market estimate pill |
| `semantic.coral` | `#EF4444` | `rgba(239, 68, 68, 0.14)` | Destructive actions (delete account, report/block), blur-retake alert |
| `semantic.sky` | `#38BDF8` | `rgba(56, 189, 248, 0.12)` | Info badges, Smart Listing Pack export chips (eBay/FB/Yad2) |

---

## 3. Typography System

- **English / Latin & Numerals:** `Plus Jakarta Sans` (Weights: `500 Medium`, `600 SemiBold`, `700 Bold`, `800 ExtraBold`)
- **Hebrew (RTL):** `Heebo` (Weights: `400 Regular`, `500 Medium`, `700 Bold`, `800 ExtraBold`)
- **Weight discipline (v4):** Prefer `600 SemiBold` for titles and `700 Bold` for prices/CTAs; `800 ExtraBold` is retired from UI text to avoid the loud "toy" look.
- **Uppercase micro-labels:** `10–10.5px`, weight `600`, `letter-spacing: 0.1em` (up to `0.14em` on the Share Card), color `#8B929E`. In Hebrew (`dir=rtl`) letter-spacing is reset to `0` so glyphs don't break.
- **Price & Currency Rule:** Always apply `fontVariant: ['tabular-nums']` (`font-feature-settings: "tnum" 1`) and tight letter-spacing (`-0.03em`; `-0.04em` on hero prices) on all prices, counts, and vault totals. Currency symbols (`₪`, `$`) sit at 65% of the integer font size, top-aligned (`baseline` offset).

| Role | Size / Line-Height | Weight | Tracking | Usage |
|---|---|---|---|---|
| `display.price` | `42–46px / 48–50px` | `700` | `-0.04em` | Hero valuation (`₪1,830`), Vault total, Share Card total (`₪13,940`) — crisp white, never green |
| `display.tierPrice` | `16px` | `700` | `-0.02em` | Price inside each segment of the 3-tier selector |
| `title.lg` | `24px / 30px` | `600` | `-0.6px` | Screen titles |
| `title.item` | `17px / 22px` | `600` | `-0.2px` | Item title in the Condition Sheet header and Result item row |
| `title.md` | `16–18px / 24px` | `600` | `-0.3px` | Section headers ("Active Market Listings") |
| `body.md` | `15px / 22px` | `500` | `0px` | Descriptions, tap-question prompts, listing copy |
| `body.sm` | `13px / 18px` | `500` | `0px` | Card subtitles, city/distance, comp dates |
| `label.caps` | `10–10.5px / 14px` | `600` | `+0.1em` | Uppercase micro-labels (`ESTIMATED RESALE VALUE`, `DEMAND`, `GAMING · AI SPEC`, `TOP ITEMS`) |
| `tag.micro` | `9.5px` | `700` | `+0.09em` | Understated micro-tags (`GREAT DEAL`, `FAIR PRICE`, `SOLD`) — 5px radius, 1px hairline, dark translucent fill |

---

## 4. Layout, Spacing & Radii
- **Base grid:** strict `8px` rhythm (`4, 8, 12, 16, 20, 24, 32, 40`), with generous whitespace.
- **Screen horizontal padding:** `16px` (`20px` on sheets).
- **Card padding:** `16–20px` inside cards; `16–20px` vertical gaps between sections.
- **Border Radius (v4, tighter & more confident):**
  - Cards & Containers: `14px` (Market feed cards, comp cards, plan cards: `12px`)
  - Bottom sheets: `20px` top corners
  - Buttons, Inputs, Option chips, HUD buttons: `10px`
  - Filter chips: `8px` · Category/step chips: `6px`
  - Tags / micro-tags / referral counter: `5–6px`
  - Item studio frames (thumbnails): `10px`
  - `999px` pills are retired except true circles (avatars, shutter, round FAB).
- **Elevation:** No shadows as decoration and **zero emerald glow anywhere**. Use matte surface stepping (`#090A0C → #111317 → #181B21`) + `1px solid rgba(255,255,255,0.07)` hairlines. Only black drop shadows are allowed for modal depth (sheets, toasts, phone frame, share modal).

---

## 5. Core Component Library

1. **Primary CTA Button:** Full-width, `54px` height, `10px` radius, solid `#00E599` fill, `#07090B` Bold text, **no glow**, subtle scale-down (`0.97`) + medium haptic on press. Only one per screen.
2. **Secondary / Ghost Button:** `50px` height, `#181B21` fill, `1px` `rgba(255,255,255,0.11)` border, `10px` radius, white text.
3. **3-Tier Price Selector (Hero Component):**
   - **v4:** a clean 3-column **segmented strip** placed below the price, bounded by hairline top/bottom dividers, with the 3 equal columns (**Quick Sale** `p25` · **Fair Price** `median`, default · **Top Dollar** `p75`) separated by `1px` vertical hairlines. No pill track.
   - Each column: tier name (`11.5px`), tabular price (`16px`, 700), days-to-sell (`11px`, muted).
   - Active column gets a subtle `rgba(0,229,153,0.08)` tint + a crisp `2px` emerald underline; the `46px` hero price above updates.
   - Tapping any tier triggers light haptic + updates the pre-filled price for **Post to Market**.
   - Each tab shows its **est. days-to-sell** as a small sub-label (`1–2 days` / `4–7 days` / `2+ weeks`); switching tiers updates the price and the `Est. time to sell` pill together.
4. **Confidence & Proof Pill:**
   - Rendered as understated `6px` hairline micro-tags (no bright fills).
   - **High Confidence (Pro / Sold Comps):** Hairline tag + checkmark icon — `"High confidence · 14 real sales"`.
   - **Free / Asking Estimate:** Neutral slate/amber tint pill — `"Market estimate · Active listings"` + subtle `"Unlock real sold proof →"` Pro chip.
   - **Uncertain (<0.85):** Amber pill — `"Confirm exact model"` + 2–3 tappable model disambiguation chips + `"Snap model label"` mini-CTA.
5. **Comp Proof Card (Horizontal Carousel):** `156px` wide, `#1A1D24` surface, `88px` top thumbnail (or clean category icon fallback), 2-line title, bold tabular price (`₪1,290`), condition + date (`Used · 6d ago`), external link icon.
6. **Deal Badge (Tagit Market Feed):**
   - **Great Deal** (priced ≤ `p25` / Quick Sale): `5px` micro-tag, dark translucent fill, `1px` emerald hairline, uppercase tracked emerald text + lightning icon. No solid green fill.
   - **Fair Price** (between `p25` and `median`): `5px` micro-tag, `1px` white hairline, light-gray uppercase text.
8. **Item Visuals (v4):** Item artwork is rendered monochrome/metallic (grayscale) on dark `#14171D` studio frames (`10px` radius, `1px` hairline) in My Stuff, Market, Result, Condition Sheet and Share Card, so every item looks cohesive and studio-clean rather than cartoonish.
9. **Inline status indicator (v4):** Short emerald status text preceded by a `5px` emerald dot (e.g. `● FROM LABEL`, `● VERIFIED`), `10px`, uppercase, tracked — replaces clunky pill boxes.
10. **Segmented tabs (My Stuff):** Underline tabs (Saved Items | My Listings) on a hairline baseline; active tab = white text + `2px` emerald underline.
11. **Outer prototype header bar:** The EN/HE, Free/Pro, Sample Item, Currency and Reset controls stay, rendered low-contrast (transparent background, `1px rgba(255,255,255,0.05)` border, muted 11–12px labels) so they never distract from the phone.
7. **Quota / Scan Counter Pill (Top-Right of Scan Screen):** Compact frosted pill showing remaining scans (`3 left` / `PRO`), tapping opens either the **Watch Ad (+1 lite scan)** / **5-Scan Pack (₪9.90)** / **Go Pro** sheet.

---

## 6. Motion & Haptics
- **Camera Shutter:** Crisp flash overlay (`80ms`) + `ImpactFeedbackStyle.Medium` + thumbnail flies into the bottom photo tray (`1/3`, `2/3`, `3/3`).
- **Angle Advance:** After each guided snap the viewfinder swaps to the next angle with a ~`380ms` fade/scale transition; after the 3rd photo (or skipping Label) the `Get Price` button is shown (no pulsing glow in v4).
- **Blur / Darkness Gate:** Instant non-blocking toast pill in coral (`"Too blurry — hold steady"`) + `NotificationFeedbackType.Warning` before upload so bad photos never waste API cost.
- **Scanning State:** Live subtle emerald laser-sweep line over the captured photo while Stage A runs (takes ~1.5–2.5s), then smooth slide-up into the 2–3 tap questions.
- **Price Reveal:** Hero number counts up smoothly (`320ms` ease-out) + `NotificationFeedbackType.Success` haptic.

---

## 7. Bottom Navigation (3 Tabs)
Floating frosted dark bar (`#121418` at 92% opacity + `1px` top border `#1F232C`, `64px` height + safe area):
1. **Market** (Storefront/Tag icon) — Local Tagit Market feed.
2. **Scan** (Center raised circular `#00E599` camera/tag button, `56px` diameter — active on app launch).
3. **My Stuff** (Vault/Layers icon) — Personal item vault + My Listings tracker.

---

## 8. Screen-by-Screen Visual Blueprints

### Screen 1: Scan (Home / Launch Screen) — Guided 3-Angle Capture (Front → Detail → Extra / Label)
- **Layout:** Full-bleed live camera viewfinder (`100%` screen height). The viewfinder changes per step, and each captured angle is stored and shown as its own thumbnail (Front, Detail and Label are always distinct photos, never duplicates).
- **Top HUD:** Minimal translucent bar — left: Flash toggle + Language/Settings gear; right: Remaining scans pill (`1 free` for guest / `3 left` / `PRO`).
- **Coaching Pill (top center, under HUD):** Frosted pill with the step in emerald bold:
  - Step 1: `"Step 1/3 · Front view — center whole item"` (HE: `"שלב 1/3 · צילום חזית — מרכזו את כל הפריט"`)
  - Step 2: `"Step 2/3 · Close-up detail — show wear or ports"` (HE: `"שלב 2/3 · תקריב — הראו בלאי או חיבורים"`)
  - Step 3: `"Step 3/3 · Extra angle, tag, or barcode (optional)"` (HE: `"שלב 3/3 · זווית נוספת, תווית או ברקוד (רשות)"`)
  - Finished: `"All set · tap Get Price"`. Retake mode: `"Retake n/3 · <angle>"`.
- **Accuracy Indicator Pill (under coaching pill):** Mini 3-bar emerald signal + text that upgrades as photos are added: `1/3 · Good accuracy` → `2/3 · High accuracy` → `3/3 · Max accuracy` (HE: `1/3 · דיוק טוב` → `2/3 · דיוק גבוה` → `3/3 · דיוק מקסימלי`). Before any photo: `"Add photos for better accuracy"`.
- **Center Reticle:** Minimal thin rounded corner brackets (`24px` corners, white 40% opacity; turns `#00E599` once the first photo is captured or on the Label step).
- **Label Step OCR Lock:** On Step 3 the model label / barcode is framed by an animated emerald OCR bounding box (dashed emerald rect + corner ticks) and a static `"Model ID detected"` micro-tag (no pulse in v4) (HE: `"זוהה מזהה דגם"`).
- **Walk-through behavior:**
  1. **Step 1 · Front:** Shutter snaps Front into Thumbnail Slot 1, marks `1. Front` done, unlocks `"Get Price →"`, and auto-advances the live viewfinder to Step 2 with a smooth ~`380ms` swap transition.
  2. **Step 2 · Detail:** Shutter snaps Detail into Slot 2 and advances to Step 3. A **`Skip`** button sits at the end of the step-chip bar; Skip marks Detail as skipped (dashed chip + dashed "Skipped" slot) and jumps to Step 3.
  3. **Step 3 · Extra / Label (optional):** If the item has a model tag or barcode, on-device OCR locks it for $0; if not (e.g. furniture, clothing, bikes), the user can snap another angle/box or tap **`Skip`** to go straight to `"Get Price"`.
  4. Tapping `Get Price` always runs the 1.2s laser sweep and then opens the **Quick Tap Questions** sheet before any price is shown.
- **Thumbnail Tray:** 3 slots, each rendering the actual captured angle. Tapping a filled slot opens a **preview sheet** (`Photo n · <angle>`) with **Retake** (returns the viewfinder to that angle) and **Remove** (clears that slot; the walk-through returns to the first missing angle). Tapping a skipped slot starts capturing that angle.
- **Bottom Guidance Strip:** Step chips (`1. Front` · `2. Detail` · `3. Extra / Label (opt)`) + `Skip` (steps 2–3), thumbnail tray, big centered shutter ring, gallery picker icon on left, and `"Get Price →"` emerald pill once ≥1 photo is snapped.

### Screen 2: Quick Tap Questions — Modular Per-Item 3-Tap Questions (Background Prefetch Running)
- **Layout:** Clean dark sheet over blurred photo preview.
- **Header:** Identified item name + thumbnail at top (`"PlayStation 5 Slim 1TB"` + small `"Not right?"` edit chip), **v4 Whoop-style header:** crisp `17px`/600 item title, and beneath it a single muted uppercase tracked subtitle (`10px`, `0.1em`, `#8B929E`) instead of stacked pills: `TAILORED FOR HEADPHONES` (HE `מותאם לאוזניות`) · `Tailored for Gaming · AI Spec` (HE `מותאם לגיימינג · מפרט AI`) · `Tailored for Earbuds · AI Spec` (HE `מותאם לאוזניות אלחוטיות · מפרט AI`).
- **Body:** 3 item-specific single-tap pill rows (question sets come from the category spec; the AI returns modular `missing_price_driver` specs for categories like consoles and earbuds):
  - **Sony WH-1000XM5:** *Sound & Battery* `Works great` ×1.0 / `Minor issue` ×0.72 / `For parts` ×0.30 · *Ear pads & Body* `Like New` ×1.10 / `Light wear` ×1.0 / `Visible scuffs` ×0.84 · *Extras* `Box + Carry Case` ×1.06 / `Case only` ×1.0 / `Headphones only` ×0.92.
  - **PlayStation 5 Slim:** *Edition* (emerald `AI Spec` badge) `Disc Edition` +₪180/+$50 / `Digital Edition` base · *Condition* `Works great` ×1.0 / `Noisy fan / minor issue` ×0.80 / `For parts` ×0.32 · *Controllers* `2 Controllers` +₪160/+$45 / `1 Controller` base / `Console only` −₪140/−$40.
  - **AirPods Pro 2:** *Case Port* (emerald `AI Spec` badge) `USB-C (2nd Gen)` +₪70/+$20 / `Lightning` base · *Condition & Sound* `Like New` ×1.10 / `Light wear` ×1.0 / `Weak battery / worn` ×0.72 · *Extras* `Box + Ear tips` ×1.06 / `Case + Buds` ×1.0 / `Single bud / case only` ×0.48.
  - **Label auto-detect:** if Step 3 (`Extra / Label`) was captured, the AI-spec question shows an inline text indicator `● FROM LABEL` (HE `● מהתווית`) at the end of the question title row (10px tracked emerald text, not a pill). The separate `AI Spec` badge is removed in v4; (HE `זוהה אוטומטית מהתווית`) and pre-selects `Disc Edition` (PS5, CFI-2000) or `USB-C (2nd Gen)` (AirPods, A2968). If Step 3 was skipped, nothing is pre-selected.
  - Delta options show the amount as a small sub-label inside the chip (`+₪180`). `See Value` stays disabled until all 3 are answered.
  - Other vault items keep the generic Works / Condition / Accessories set with the same pricing formula as before.
  - **Result summary:** the `Adjusted for:` line lists the chosen modular answers, e.g. `Adjusted for: Disc Edition · Works great · 2 Controllers` (HE `מותאם לפי: …`). Smart Listing Pack copy also includes the Edition / Case Port line.
- **Footer:** `"See Value"` emerald CTA (instant transition because comps already prefetched in the background!).

### Screen 3: Scan Result & "Post to Market" (Scrollable Hero Screen)
- **Section A — Price Hero (above the fold):** Item photo thumbnail + title + photo count, then a **Revolut / Robinhood-style asset header:** uppercase muted label `ESTIMATED RESALE VALUE`, monumental left-aligned `46px` white tabular price (700, `-0.04em`), a tier/eta sub-line, the `Adjusted for:` line, then the hairline-segmented 3-tier selector (*Quick Sale / Fair Price / Top Dollar*) and a hairline-divided Demand / Best place strip. Flat `#111317` card, `14px` radius, `1px` hairline, no glow.
  - **Est. days-to-sell per tier:** each tier tab shows its estimate underneath, and an `"Est. time to sell · <eta>"` pill under the hero price updates when the tier changes: **Quick Sale** `1–2 days` (HE `1–2 ימים`) · **Fair Price** `4–7 days` (HE `4–7 ימים`) · **Top Dollar** `2+ weeks` (HE `שבועיים+`).
  - **Demand + Best place micro-row** below the price range bar: two hairline-divided columns (no nested tiles) — **Demand** (per item, e.g. Sony `High demand · 92/100`, PS5 `Very high · 96/100`, AirPods `High demand · 89/100`) with a flat 5-segment emerald signal meter (no glow), and **Best place to sell** (`Tagit Market · 0% fee`, sub-line `or compare Yad2 / Facebook`).
  - **Confidence & Proof Pill** at the bottom of the hero (Pro: `"High confidence · 14 real sales"`; Free: `"Market estimate · Active listings"` + `"Unlock sold proof →"`).
- **Section B — Sell / Save CTAs (directly under the Hero, above the fold):**
  - Primary full-width emerald button: **"Post to Tagit Market (1-Tap)"** — opens inline quick-confirm sheet (pre-filled title, selected tier price, city, optional WhatsApp contact, instant publish).
  - Compact secondary row: **"Save"** (Save to My Stuff) + **"Listing Packs"** (scrolls to the Yad2 / FB / eBay Smart Listing Packs).
  - Above-the-fold order: Item → 3-Tier Price + Days-to-Sell + Demand → Sell/Save CTAs, with no scrolling needed.
- **Section C — Comps Proof:** Horizontal carousel of real sold comps (Pro) or active market listings (Free, with subtle Pro upgrade card at end of strip).
- **Section D — Quick Specs & Notes:** Compact 2-column dark key-value grid (Brand, Model, Category, Condition, Demand level).
- **Section E — Smart Listing Packs:** **Yad2**, **Facebook Marketplace**, **eBay** cards (1 tap saves EXIF-free photos to "Tagit" album, copies tailored Hebrew/English listing copy, and opens the app with a 3-step coach overlay).

### Screen 4: Tagit Market (Local Feed)
- **Top Bar:** Search bar + compact **City / Radius pill** (`Tel Aviv · 15km`) + category filter chips (`All`, `Tech`, `Gaming`, `Home`, `Appliances`).
- **Feed:** 2-column responsive dark card grid (`10px` gap). Each card (`12px` radius, `#111317`, hairline): dark studio frame with monochrome item image, top-left understated **AI Deal micro-tag** (`GREAT DEAL`), then bold white tabular price first (`₪1,220`), crisp 1-line title, single muted metadata line (`Tel Aviv · 2h`).
- **Listing Detail:** Full photo carousel, bold price vs. Tagit Fair Value bar (`"18% below market"`), seller city, plus `•••` menu with **Report** and **Block Seller** (Guideline 1.2).
  - **Contact stack (sticky bottom):** primary green **"WhatsApp Seller"** (HE `וואטסאפ למוכר`) with a secondary outlined **"Message in Tagit"** (HE `הודעה בטאגאיט`) below it. If the seller has no WhatsApp, **"Message in Tagit"** becomes the single primary emerald button.
  - **WhatsApp safety banner:** tapping `WhatsApp Seller` shows a dismissible 1-line amber banner just above the buttons: `"Tip: Pay only in person after checking the item"` (HE `"טיפ: שלמו רק במסירה פנים-אל-פנים, אחרי בדיקת הפריט"`).
  - **Clone check (high-clone items, e.g. AirPods Pro 2):** subtle collapsible 1-line sky tip under the description: `"Clone check: verify serial at checkcoverage.apple.com & test pairing in person"` (HE `"בדיקת מקוריות: אמתו מספר סידורי ב-Apple ובדקו חיבור במקום"`).
- **In-App Chat (minimal, text-only):** full-screen dark chat opened from `Message in Tagit`. Header: back, seller avatar + name, item + price, `Verified` pill. Body: `Today` divider, small `Text only` note, message bubbles (mine muted emerald `#0E3A2C` with light text on the end side, seller `#181B21` with hairline on the start side); header is a crisp hairline-separated bar with a `● VERIFIED` inline indicator, 1 pre-filled starter exchange. No media/attachment button. Above the input: 2 quick-reply chips (`Still available?` / `I sent Bit transfer`; HE `עדיין זמין?` / `שלחתי העברה בביט`), then a rounded text input + emerald round Send button.
  - **Live scam-warning chip:** if any message contains `bit`, `paybox`, `transfer`, `http`, `העברתי`, `ביט`, `שליח` (or `פייבוקס`), a slim inline amber banner appears (`rgba(245,158,11,0.08)` bg, `1px solid rgba(245,158,11,0.35)` border, `3px` amber accent line on the start edge): `"Screenshot isn't payment — verify funds inside your Bit/PayBox app"` (HE `"צילום מסך אינו תשלום — בדקו שהכסף הופיע באפליקציית ביט/פייבוקס"`).

### Screen 5: My Stuff (Vault & My Listings)
- **Top Hero Card:** Portfolio-style dark header: `"YOUR STUFF IS WORTH"` in `label.caps`, giant `44px` tabular emerald/white total (`₪14,820`), count of items, and a subtle monthly delta pill (`+₪320 this month`).
  - **Share Card button:** small hairline `6px` tag at the end of the label row (`Share Card`, HE `כרטיס שיתוף`). Opens a modal with a **9:16 Story Card** (270×480 preview), **v4 Whoop Monthly Performance / Revolut Wealth-wrap style:** matte `#0C0E12` card, `1px solid rgba(255,255,255,0.12)` border, `18px` radius, subtle `2px` emerald hairline bar across the top, tracked wordmark `TAGIT` with `טאגאיט` at the end, no glow or inner frame, `MY STUFF VALUE` (HE `הדברים שלי שווים`), big tabular total (live vault total), **Top items** = top 3 saved items as a hairline-divided list with monochrome studio thumbnails and right-aligned emerald tabular prices, understated footer `SCANNED IN 2 MIN · TAGIT.APP`. Actions: close (×) + `Copy / Share to Stories` (copies the text, shows a toast).
- **Segmented Toggle:** **Saved Items** | **My Listings** (shows active Tagit Market listings with `"Mark as Sold"` button that logs final sale price, plus cross-post checklist badges for Yad2/FB/eBay).

### Screen 6: Paywall & Extra Scans Sheet (Bottom Sheet)
- **Header:** Clean flat dark sheet (`#181B21`, no glow) — `"Know what everything is worth."`
- **3 Clear Value Bullets:** Unlimited-feeling **100 scans/mo**, **Real Sold Comps Proof**, **100% Ad-Free**.
- **Plan Cards:**
  - **Annual (Highlighted with `BEST VALUE · 7-DAY FREE TRIAL` emerald badge):** `₪179.90/yr` (`₪14.99/mo`) / `$59.99/yr`
  - **Monthly:** `₪34.90/mo` / `$9.99/mo`
- **Alternative Row (for non-subscribers):**
  - Compact 2-button footer: **"5-Scan Pack · ₪9.90"** | **"Watch Ad → +1 Scan"** (shows `0/2 ads` progress badge in Israel).
  - **WhatsApp referral row** under it: WhatsApp icon + `Invite a Friend on WhatsApp → Both get +2 Lite Scans` (HE `הזמינו חבר בוואטסאפ ← שניכם מקבלים ‎+2 סריקות לייט`) with a hairline `5px` counter tag `0/3 this month` (HE `0/3 החודש`). Each tap simulates sending an invite, adds +2 lite scans and increments the counter; at `3/3` the row is disabled and further taps show a cap notice.

---

## 9. App Icon Direction
- **Background:** `#090A0C` deep obsidian with a subtle dark radial vignette.
- **Mark:** Minimal geometric price-tag silhouette formed by a crisp `#00E599` viewfinder corner + tag hole — instantly reads as both *camera scan* and *price tag* at 24px and on a crowded iPhone home screen. Zero text inside the icon.
