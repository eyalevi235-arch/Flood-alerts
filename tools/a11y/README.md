# בדיקות נגישות אוטומטיות

בדיקת axe-core בכרום headless, בתצוגת טלפון (390 פיקסלים) ובתצוגת מחשב (1366), על כל לשוניות האתר ועל עמודי המידע המשפטי. הבדיקה האוטומטית תופסת רק חלק מהבעיות, והיא לא מחליפה בדיקה ידנית עם קורא מסך.

```
mkdir /tmp/a11y && cd /tmp/a11y && npm i axe-core puppeteer-core
cp <repo>/tools/a11y/*.js . && mkdir out
(cd <repo>/site && python3 -m http.server 8099 &)
node audit_views.js http://localhost:8099/ out        # לשוניות האתר
node audit_legal_pages.js http://localhost:8099/ out  # עמודי הנגישות, הפרטיות, התנאים והקרדיטים
```
