# Spending Coach

A personal spending app for your phone. It watches Gmail for American Express purchase alerts, logs each purchase within about a minute, sends a push notification with today's total against your daily target (and a plan to get back on track when you go over), and shows everything on a home-screen dashboard.

- **Backend:** Google Apps Script running in your own Google account (`apps-script/`). It checks Gmail every minute, stores purchases in a Google Sheet it creates ("Spending Coach Data") and sends notifications. Free, and nothing to host.
- **App:** an installable web app served free by GitHub Pages (`docs/`).
- **Notifications:** the free [ntfy](https://ntfy.sh) app (iPhone and Android) on a private random topic.

Only Amex is read; any other card (such as a business Capital One) is ignored.

## Setup (about 15 minutes)

### 1. Backend
1. Go to <https://script.google.com>, signed in to the Gmail account that gets the Amex alerts, and click **New project**. Name it "Spending Coach".
2. Replace everything in `Code.gs` with the contents of `apps-script/Code.gs` from this repo.
3. Click the gear (**Project Settings**), tick **Show "appsscript.json" manifest file in editor**, open `appsscript.json` and replace it with `apps-script/appsscript.json`.
4. Back in the editor, pick **setup** in the function menu and click **Run**. Approve the permissions (Google warns that the app is unverified, because it's your own: **Advanced → Go to Spending Coach**).
5. Open **Execution log** and copy the **API key** and **ntfy topic** it prints.
6. Click **Deploy → New deployment → Web app**. Execute as **Me**, Who has access **Anyone**. Deploy and copy the **Web app URL**.

### 2. Notifications
1. Install **ntfy** from the App Store or Google Play.
2. Tap **+**, enter the ntfy topic from step 1.5 (server: ntfy.sh), and subscribe. Allow notifications.

### 3. The app
1. In this repo on GitHub: **Settings → Pages → Build and deployment**, Source **Deploy from a branch**, Branch **main**, folder **/docs**. Save. After a minute your app is at `https://<username>.github.io/spending-coach/`.
2. On your phone, open that link in **Safari** (iPhone) or **Chrome** (Android) and **Add to Home Screen**.
3. Open the app, tap **Settings**, paste the Web app URL and API key, and Save. Tap **Send test notification** to check ntfy.

## Changing the daily target
Open **Settings** in the app and change "Daily target for this month". Each month can have its own target; months without one use $20 (`DEFAULT_DAILY_TARGET` in `Code.gs`). You can also edit the **Targets** tab in the Google Sheet.

## Privacy
Your data stays in your Google account. The web app URL only answers requests carrying your API key, and the ntfy topic is a long random name. Notification text passes through ntfy.sh. Keep the key and topic to yourself.

## Fixing a purchase
Edit the row in the **Transactions** tab of the "Spending Coach Data" sheet (for example, a category). To drop a purchase, type `skipped` in its Note column instead of deleting the row (a deleted row can be re-added from the email).
