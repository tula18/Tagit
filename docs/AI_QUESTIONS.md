# AI-written questions

Status: **built and on in staging** (approved by the owner 2026-12-22; switch `AI_QUESTIONS=on`, off everywhere else).
Replaces spec §7.3 (8 fixed category templates), which stay as the fallback. Test results are in §8.
Stage B stays **deterministic** (locked): the AI writes the questions, a fixed table decides what each answer does to the price.

## 1. What was wrong

| Problem | Evidence (staging, Dec 2026) |
|---|---|
| Questions follow the category, not the item | A G923 wheel gets "2 Controllers / 1 Controller / Console only" and "Noisy fan". A tube amp got ear-pad questions. |
| Every odd item needs a new hand-written rule | `isConsole` and `isHeadphones` are word lists; "g923 · playstation pc" slipped past the first one. |
| The AI already sets amounts in slot 1 | `missing_price_driver` carries its own `delta_ils` (up to ±₪5,000) and `multiplier`. For the same G923 the Xbox version came back as −₪100, −₪50 and ₪0 on different scans. |

## 2. The idea

The AI picks the 3 questions and writes the words (English + Hebrew). For each answer it may only choose an **effect code**
from a fixed list. It never sends a number.

```
Photos ──► Stage A (AI) ──► 3 questions, each answer = words + effect code
                               │
                               ▼
                     Checks (fail → today's template)
                               │
                               ▼
              Saved with the scan, and per model for reuse
                               │
User taps 3 answers ──► fixed table: code → multiplier ──► Stage B price
```

Example for the G923:

| Question | Answers (effect code) |
|---|---|
| Does everything work? | All works (`works`) · Weak force feedback or button issue (`minor`) · Doesn't work (`parts`) |
| What's included? | Wheel + pedals + power supply (`complete`) · Something small is missing (`missing_small`) · Wheel only (`main_only`) |
| Which version? | PlayStation / PC (`same`) · Xbox / PC (`same`) |

## 3. Question kinds and effect codes

Values marked * are used in today's templates; the others are first guesses, to be tuned with the test listings
(`PRICING_ENGINE.md` §4). They live in `packages/shared/src/templates/aiQuestions.ts`.

| Kind | Codes → multiplier |
|---|---|
| `function` | `works` 1.0* · `minor` 0.8* · `major` 0.55 · `parts` 0.32* |
| `cosmetic` | `new` 1.18* (unused, tags or seal on) · `like_new` 1.08* · `normal` 1.0* · `worn` 0.85* · `heavy` 0.7 |
| `included` | `extras` 1.05* · `complete` 1.0* · `missing_small` 0.8* · `main_only` 0.65* |
| `version` | `much_lower` 0.8 · `lower` 0.9 · `same` 1.0 · `higher` 1.1 · `much_higher` 1.25 |
| `age_proof`, `restoration` | not built; see `PRICING_ENGINE.md` |

The `version` multiplier is applied outside the condition ceiling: a better version is not a better condition.

Unchanged: the condition ceiling (nobody can claim better than the photos show), the multiplier caps, and "for parts" handling.

## 4. Checks before a question is shown

Any failure → the whole set falls back to today's template for that category, so a scan never breaks.
- Exactly 3 questions of 3 different kinds; one must be `function`, or `cosmetic` when the item has nothing to work (never for phones, computers, audio, gaming, appliances).
- 2–4 answers each; every code belongs to the question's kind and is used once (`version` may repeat `same`).
- One answer per question has multiplier 1.0, so the normal case is always possible.
- No "not sure" answers: an answer that says nothing must not move the price.
- English and Hebrew both present, up to 60 characters, no prices, links or requests for personal details.
- Text inside the photos stays data, never instructions. Even if it slips through, it can only pick from the fixed codes.

## 5. Keeping prices steady

- **Same model → same questions.** The first set that passes is saved per model (`canonical_key`, table `item_questions`) and reused.
  Only a confident identification with brand and model saves a set, because every user who scans that model gets it.
- **Same questions and answers + same listings → same price**, as today.
- **The set shown is the set priced.** It is saved with the scan (`scans.questions_json`).
- **"Not right?" with a new name:** the `version` answer is dropped (it was about the other model); the other two stay.
- The +$45 / −$40 hints on the buttons go away; showing the effect invites picking the better-paying answer.
- Remaining risk: the AI can pick the wrong code for a version (at most −20% / +25%). Later, the chosen version should filter the
  listings themselves instead of using a multiplier.

## 6. Cost and speed

- No extra AI call: the questions are part of the existing identification answer.
- Measured: Haiku 5.5 writes about 350 more tokens and takes about 5 s instead of 3 s (limit 8 s).
- Only Haiku writes the questions. When Sonnet has to step in, it only identifies the item: writing them too took it past the 8 s
  limit in most tries. Haiku's set is kept, unless the item turned out to be another kind of thing, or the set has a version question
  about another model; then the template questions are shown.

## 7. Build plan (done)

1. Fix the wheel rule in today's templates; they remain the fallback.
2. Shared: effect table, question schema, checks, unit tests.
3. Stage A: replace `missing_price_driver` with `questions` in the schema and prompt; keep reading old saved scans.
4. Server: save the set with the scan and per model; use the saved set in `/scan-valuate`.
5. App: question sheet without amounts; label pre-select ("From label") kept for `version`.
6. Test set, each item 3 times: G923, PS5, Jolida amp, iPhone, AirPods, sofa, sneakers, drill, washing machine, an old clock.
   Pass = every set passes the checks or falls back, no question that doesn't fit the item, Hebrew read by the owner.
7. Staging first behind a switch (`AI_QUESTIONS=on`), then compare with today's questions before beta.

Needs a staging server update. The app part is JavaScript only, so no new phone build.

## 8. Test results (2026-12-22)

12 items × 3 runs with the final wording (the planned ten, plus a fan heater and a floor speaker): 33 of 36 sets passed.
The other 3 used the template questions: Mantel clock (`missing`), PS5 (`unsure_answer`), Washing machine (`missing`).
The wheel, amp, heater and speaker are the owner's photos; the rest are Wikimedia Commons photos.

Known weak spots:
- The amp name was misread every time (Xiaolida, Yoshida, Yoruda) from the angled photo alone. Sonnet reads it from the straight front
  photo or with a close-up of the name (see `PROBLEMS.md` → Tested, not adopted).
- The phone storage is now asked, but the name can still show a guessed size ("256GB").
- Hebrew is sometimes clumsy.

Hebrew for the owner to read (one passing set per item):

| Item | Question | Hebrew | Answers (effect) |
|---|---|---|---|
| Logitech G923 | Are the pedals included? | יש גם את הדוושות? | הגה ודוושות (`complete`) · רק ההגה (`main_only`) · הגה, דוושות וקופסה (`extras`) |
|  | Does it work fine? | זה עובד תקין? | עובד תקין (`works`) · משוב הכוח חלש (`minor`) · לא עובד כראוי (`major`) |
|  | How worn is the wheel? | כמה ההגה שחוק? | כמו חדש (`like_new`) · שחיקה רגילה (`normal`) · שחיקה רבה בעור (`heavy`) |
| PS5 | Does it power on and play? | האם הקונסולה נדלקת ומשחקת? | עובדת מצוין (`works`) · יש בעיות מסוימות (`minor`) · לא נדלקת בכלל (`major`) |
|  | How worn does it look? | באיזה מצב היא נראית? | כמו חדשה (`like_new`) · שחיקה רגילה לשימוש (`normal`) · שריטות רבות (`heavy`) |
|  | What comes with it? | מה כלול במכירה? | קונסולה ובקר (`complete`) · קופסה מקורית ותוספות (`extras`) · קונסולה בלבד בלי בקר (`main_only`) |
| Tube amp | Does it work fully? | האם הוא עובד לגמרי? | עובד תקין (`works`) · יש קראקלים או רעש (`minor`) · ערוץ או צליל לא עובדים (`major`) |
|  | How worn does it look? | כמה הוא שחוק? | כמו חדש (`like_new`) · סימני שימוש רגילים (`normal`) · שריטות או שקעים רבים (`heavy`) |
|  | What comes with it? | מה כלול במכירה? | קופסה מקורית ושלט (`extras`) · המגבר בלבד עם כבל חשמל (`complete`) · חסר כבל או חלק (`missing_small`) |
| iPhone | Does the phone work fully? | האם הטלפון עובד תקין לגמרי? | כן, הכול עובד (`works`) · הסוללה מתרוקנת מהר (`minor`) · חלק מהתכונות לא עובדות (`major`) |
|  | How worn is the body? | כמה הגוף של הטלפון משומש? | כמעט חדש, בלי סימנים (`like_new`) · סימני שימוש קלים בקצוות (`normal`) · שריטות ומכות (`worn`) |
|  | What comes with the phone? | מה כלול עם הטלפון? | טלפון עם קופסה וכבל (`extras`) · רק הטלפון (`complete`) · חסר מטען (`missing_small`) |
| AirPods | Do both earbuds work? | שני האוזניות עובדות? | כן, שתיהן עובדות טוב (`works`) · באחת הקול חלש (`minor`) · באחת אין טעינה או חיבור (`major`) |
|  | How worn does it look? | כמה הוא נראה משומש? | כמעט חדש, בלי סימנים (`like_new`) · סימני שימוש קלים (`normal`) · שריטות על הנרתיק או האוזניות (`worn`) |
|  | What comes with it? | מה כלול במכירה? | נרתיק, אוזניות, כבל, קופסה (`extras`) · נרתיק ואוזניות בלבד (`complete`) · חסר כבל או קצוות סיליקון (`missing_small`) |
| Sofa | Does the sofa's recliner or mechanism work? | המנגנון של הספה עובד? | עובד לגמרי (`works`) · תקלה קטנה (`minor`) · תקלה גדולה (`major`) |
|  | How worn does the upholstery look? | עד כמה הריפוד נראה משומש? | כמו חדש (`like_new`) · בלאי שימוש רגיל (`normal`) · שחוק מאוד (`heavy`) |
|  | Are all cushions and legs included? | כל הכריות והרגליים כלולים? | סט מלא (`complete`) · חסרים חלקים קטנים (`missing_small`) · רק הספה עצמה (`main_only`) |
| Sneakers | Is the original box included? | האם הקופסה המקורית כלולה? | כן, עם הקופסה המקורית (`extras`) · לא, רק הנעליים (`complete`) |
|  | How worn are the shoes? | כמה הנעליים משומשות? | כמו חדש, לא נלבשו (`like_new`) · סימני שימוש קלים (`normal`) · קמטים וסימני בלאי נראים (`worn`) |
|  | Which size is printed on the label? | איזה מידה מודפסת על התווית? | מידה 10 US / 44 EU (`same`) · מידה אחרת (`same`) |
| Drill | Does the drill work? | המקדחה עובדת? | כן, עובדת מצוין (`works`) · המנוע חלש או איטי (`minor`) · לא נדלקת (`major`) |
|  | How worn does it look? | כמה היא נראית משומשת? | כמו חדשה (`like_new`) · סימני שימוש רגילים (`normal`) · שריטות רבות (`heavy`) |
|  | What comes with it? | מה כלול במכירה? | מקדחה עם סוללה ומטען (`complete`) · מקדחה עם מזוודה ובits (`extras`) · מקדחה בלבד בלי סוללה (`missing_small`) |
| Washing machine | Does the washing machine work? | המכונה עובדת? | עובדת מצוין (`works`) · תקלה קטנה (`minor`) · תקלה גדולה (`major`) |
|  | How worn does it look? | במה מצבה הפיזי? | כמו חדשה (`like_new`) · שחיקה רגילה (`normal`) · שחיקה כבדה (`heavy`) |
|  | Is the manual and hoses included? | האם יש מדריך ושרוולים? | שלמה עם השרוולים (`complete`) · חסר מדריך (`missing_small`) · רק המכונה, בלי שרוולים (`main_only`) |
| Mantel clock | Does the clock run and chime? | האם השעון עובד ומצלצל? | עובד ומצלצל (`works`) · עובד, הצלצול חלש (`minor`) · לא עובד (`major`) |
|  | How is the wood case? | מצב מארז העץ? | כמו חדש, בלי סימנים (`like_new`) · בלאי רגיל לגילו (`normal`) · סדקים או פירור פורניר (`heavy`) |
|  | Is the key included? | האם המפתח כלול? | המפתח כלול (`complete`) · המפתח חסר (`missing_small`) |
| Fan heater | Does it heat and blow air? | האם הוא מחמם ומפיץ אוויר? | כן, עובד טוב (`works`) · מחמם חלש (`minor`) · לא נדלק (`major`) |
|  | How worn does it look? | כמה הוא נראה משומש? | כמו חדש (`like_new`) · שחיקה רגילה (`normal`) · אבק וסימנים רבים (`heavy`) |
|  | What comes with it? | מה כלול? | שלם, עם כבל (`complete`) · רק המכשיר, בלי כבל (`missing_small`) |
| Floor speaker | Does it produce sound? | האם הרמקול משמיע צליל? | כן, עובד בסדר (`works`) · יש רעשים או קול חלש (`minor`) · אין קול בכלל (`major`) |
|  | How does the cabinet look? | איך נראה המארז? | כמו חדש (`like_new`) · בלאי רגיל קל (`normal`) · שריטות או סימני מכה (`worn`) |
|  | Is it one speaker or a pair? | האם זה רמקול בודד או זוג? | זוג שלם (`complete`) · רמקול בודד בלבד (`main_only`) · זוג עם קרטון מקורי (`extras`) |
