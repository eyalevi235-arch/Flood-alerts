# אבטחה — שיטפון בדרך

האתר ציבורי. הוא כלי עזר ניסיוני, לא מערכת התרעה רשמית. הדיווח על בעיה אבטחה לא צריך לכלול מפתח פרטי, כתובת Push, או תוכן של גיליון ההרשמות.

אם יש חשבון GitHub: Settings → Code security → Private vulnerability reporting. אפשר גם לפתוח דיווח פרטי לבעל המאגר. לא לפרסם סוד ב-Issue ציבורי.

## מה כבר מוגדר בקוד

- הרשמות נשמרות רק ב-Google Sheet פרטי. הקובץ `subscriptions/*.json` לא נקרא על ידי העבודה השעתית ולא נשמר בגיט.
- `doGet` מחזיר את הרשימה רק עם `TOKEN`. בלי הטוקן חוזרת רשימה ריקה.
- פוסט ציבורי יכול רק לרשום או למחוק את אותה כתובת Push, או לשלוח דיווח שיטפון / משוב. אין פעולה ששולחת התראה.
- דיווחים ותמונות נשמרים בגיליון הפרטי (לשוניות `reports` ו-`feedback`) ובתיקיית Drive (`FOLDER_ID`). הם לא נכתבים למאגר ולא לאתר הציבורי. מיקום חייב להיות בתוך מסגרת ישראל, ותמונה אחרי הקטנה עד 3MB.
- כתובת Push חייבת להיות `https` על `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com` או `*.notify.windows.com`. שדות אחרים נזרקים. יש תקרת גודל, תקרת שורות, והגבלה לפי כתובת ולפי שעה (`CacheService`).
- שליחה קורית רק ב-GitHub Action כש-`VAPID_PRIVATE_KEY` מוגדר. הטקסט נבנה משדות התחזית שלנו. כתובת שמחזירה 404 או 410 נמחקת מהגיליון.
- הספריות MapLibre GL JS 5.24.1 (גרסת CSP, בלי blob:) ו-maplibre-gl-leaflet 0.1.4 מאוחסנות מקומית ב-site/vendor, נטענות רק כשצריך, וכל תג טעינה נושא SRI (sha384). ה-SHA-256 של הקבצים מופיע ב-site/vendor/VENDOR.md, וה-tools/check_vendor_sri.js בודק שהכול תואם. אין CDN. אריחי הרקע: EOX Sentinel-2 cloudless 2016 בלבד (לוויין, ברירת המחדל, tiles.maps.eox.at), OpenFreeMap (טופוגרפיה, tiles.openfreemap.org, MapLibre נטען רק כשבוחרים אותו) ו-Esri World_Topo_Map (תבליט, server.arcgisonline.com, רק ב-img-src). אין לוויין של Esri, אין שרתי האריחים של OpenStreetMap ואין CARTO.
- Content-Security-Policy ב-meta: `script-src 'self' https://gc.zgo.at` (מונה GoatCounter עם SRI; שליחה ל-`flood-alerts.goatcounter.com`). `style-src` כולל `'unsafe-inline'` כי Leaflet כותב סגנון על המפה עצמה. תג meta לא יכול לקבוע `frame-ancestors`; GitHub Pages לא נותן כותרות HTTP משלנו.
- `Referrer-Policy: strict-origin-when-cross-origin`, כדי שספקי האריחים יראו את מקור האתר בלי לקבל את הנתיב המלא.
- טקסט שמגיע מהנתונים נכנס לעמוד דרך `textContent`, לא דרך `innerHTML`.
- ה-workflow מצמיד Actions ל-SHA, נועל את חבילות Python עם hash, ומפצל הרשאות: עבודת החישוב `contents: write`, עבודת הפרסום `pages: write` ו-`id-token: write`.
- Dependabot מוגדר ל-`github-actions` ול-`pip` (קובץ `.github/dependabot.yml`).
- סריקת סודות (secret scanning) פועלת במאגרי ציבור ב-GitHub.

## מה הבעלים צריך לעשות ידנית

1. להפעיל אימות דו-שלבי (2FA) על חשבון GitHub, וגם על חשבון Google שמחזיק את הגיליון.
2. להגן על הענף `main`: Settings → Rules → Rulesets. מומלץ לחסום force-push ומחיקת הענף, ולבקש Pull Request לפני מיזוג. העבודה השעתית דוחפת את `state/push_sent.json` עם `GITHUB_TOKEN`. צריך לאפשר ל-GitHub Actions לעקוף את כלל ה-PR (bypass), אחרת שמירת מצב השליחה תיכשל. הפרסום לאתר עדיין ימשיך.
3. לאשר ש-secret scanning דולק. אם יש מתג Push protection תחת Settings → Code security and analysis, להפעיל אותו.
4. להפעיל Dependabot security updates באותו מסך (קובץ Dependabot מכסה עדכוני גרסה; עדכוני אבטחה הם מתג נפרד).
5. להפעיל Private vulnerability reporting.
6. להדביק מחדש את `tools/subscriptions_apps_script.gs` ב-Apps Script ולפרוס deployment חדש. אם בגיליון הישן עמודה A הייתה מזהה משתמש, למחוק את השורות הישנות. המפתח עכשיו הוא כתובת ה-Push.
7. לא לשים במאגר מפתח פרטי, קובץ PEM, או רשומת התראה. `SUBSCRIBE_URL` חייב להיות כתובת `https://script.google.com/...` בלבד.
8. אם Pages עוד לא הוגדר: Settings → Pages → Source → GitHub Actions, ואז Run workflow.
9. לעבור על Pull Requests של Dependabot לפני מיזוג.

## מגבלות

- האתר והנתונים ציבוריים. מיקום נקודות התצפית גלוי.

- קובץ הדגל הציבורי `segment_radar.json` (ועותקו בענף `radar-live`) מכיל רק דגל בוליאני/ריק לכל מקטע — «גשם משמעותי נמדד במכ״ם במעלה הנחל (צבירה ב־6 השעות האחרונות או עוצמה בשעה האחרונה)», כן/לא/אין כיסוי. אסור לפרסם בו כמויות גשם, ערכי תאים, או את רשת המכ״ם עצמה. רשת הגשם של השירות המטאורולוגי (`radar_rain_grid`) נשארת פנימית במכונה בלבד.
- בלי כותרות HTTP אי אפשר לנעול `frame-ancestors`. ה-CSP יושב בתג meta.
- Leaflet דורש `'unsafe-inline'` לסגנון. אין `'unsafe-inline'` לסקריפטים.
- הטוקן של הגיליון נשלח כפרמטר `token` ב-GET של העבודה השעתית. הוא צריך להיות ארוך (לפחות 16 תווים, עדיף 32), והוא לא נכתב ללוג שלנו.
