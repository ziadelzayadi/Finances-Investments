# My Spending for iPhone

The same app as the Android "My Spending" (it uses the same `app.js`, `parser.js` and `style.css`
from `sms-spending-app/app/src/main/assets/`), served as a Home Screen web app.

iPhones do not let any app read SMS. A Shortcuts automation ("When I get a message containing
المتاح / حسابك", Run Immediately, action *Append to Text File* → `MySpending.txt`) saves each bank SMS
into a file on the phone. In the app, **Add new bank messages** reads that file; messages already
added are skipped. Step-by-step setup is inside the app (Settings › How to set up the Shortcut).

Privacy: no server. The page's Content-Security-Policy blocks every network request
(`connect-src 'none'`). Data is kept in the Home Screen app's own storage on the phone, with a
backup/restore file option. This repository holds only code, never anyone's data.
