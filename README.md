# Spending Coach

A personal spending app for your phone. It pulls your American Express purchases from your bank feed, logs them, sends a push notification with today's total against your daily target (and a plan to get back on track when you go over), and shows everything on a home-screen dashboard.

- **Purchases:** [SimpleFIN Bridge](https://bridge.simplefin.org) ($15/year) connects to Amex and hands the app your transactions. Banks update this feed about **once a day**, so a purchase usually appears the same day or the next morning, not the minute you tap your card.
- **Backend:** Google Apps Script running in your Google account (`apps-script/`). It checks SimpleFIN every hour from 7 AM to 11 PM, stores purchases in a Google Sheet it creates ("Spending Coach Data") and sends notifications. Free, nothing to host, and it can run in **any** Google account, business or personal: it never reads your email.
- **App:** an installable web app served free by GitHub Pages (`docs/`).
- **Notifications:** the free [ntfy](https://ntfy.sh) app (iPhone and Android) on a private random topic.

Only Amex accounts are tracked; Capital One is always ignored (`SIMPLEFIN_INCLUDE` / `SIMPLEFIN_EXCLUDE` in `Code.gs`).

## Setup (about 20 minutes)

### 0. SimpleFIN
1. Sign up at <https://bridge.simplefin.org> and pay the yearly fee.
2. Click **Connect a bank**, choose **American Express**, and log in. Both of your Amex cards come in with the one login. Skip Capital One.
3. Under **Apps**, click **New connection**, name it "Spending Coach", and copy the **setup token** it shows (a long block of letters). It works only once.

### 1. Backend
1. Go to <https://script.google.com> (any Google account) and click **New project**. Name it "Spending Coach".
2. Replace everything in `Code.gs` with the contents of `apps-script/Code.gs` from this repo.
3. Click the gear (**Project Settings**), tick **Show "appsscript.json" manifest file in editor**, open `appsscript.json` and replace it with `apps-script/appsscript.json`.
4. In `Code.gs`, paste the SimpleFIN setup token between the quotes of `const SIMPLEFIN_SETUP_TOKEN = '';` and save.
5. Pick **connectSimplefin** in the function menu and click **Run**. Approve the permissions (Google warns that the app is unverified, because it's your own: **Advanced → Go to Spending Coach**). The log lists your accounts and marks the Amex ones **TRACKED**.
6. Pick **setup** and click **Run**. Copy the **API key** and **ntfy topic** from the **Execution log**.
7. Click **Deploy → New deployment → Web app**. Execute as **Me**, Who has access **Anyone**. Deploy and copy the **Web app URL**.

### 2. Notifications
1. Install **ntfy** from the App Store or Google Play.
2. Tap **+**, enter the ntfy topic from step 1.5 (server: ntfy.sh), and subscribe. Allow notifications.

### 3. The app
1. In this repo on GitHub: **Settings → Pages → Build and deployment**, Source **Deploy from a branch**, Branch **main**, folder **/docs**. Save. After a minute your app is at `https://<username>.github.io/spending-coach/`.
2. On your phone, open that link in **Safari** (iPhone) or **Chrome** (Android) and **Add to Home Screen**.
3. Open the app, tap **Settings**, paste the Web app URL and API key, and Save. Tap **Send test notification** to check ntfy.

## Changing the daily target
Open **Settings** in the app and change "Daily target for this month". Each month can have its own target; months without one use $20 (`DEFAULT_DAILY_TARGET` in `Code.gs`). You can also edit the **Targets** tab in the Google Sheet.

## Instant alerts instead (optional)
If you'd rather be notified within a minute of each purchase, set `SOURCE = 'gmail'` in `Code.gs` and run `setup()` again. The script then reads the Amex alert emails instead of SimpleFIN, so it must run in the Google account that receives them (turn on Amex purchase alerts at $0).

## Privacy
Your data stays in your Google account and SimpleFIN. The web app URL only answers requests carrying your API key, and the ntfy topic is a long random name. Notification text passes through ntfy.sh. Keep the key and topic to yourself.

## Fixing a purchase
Edit the row in the **Transactions** tab of the "Spending Coach Data" sheet (for example, a category). To drop a purchase, type `skipped` in its Note column instead of deleting the row (a deleted row can be re-added on the next check).
