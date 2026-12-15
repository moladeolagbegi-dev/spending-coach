/**
 * Spending Coach — backend (Google Apps Script)
 *
 * Runs inside your own Google account. It pulls your Amex purchases from the
 * SimpleFIN Bridge bank feed (or from Amex alert emails), logs them to a Google
 * Sheet, and pushes a notification to your phone (ntfy app) with your daily
 * status and a plan if you went over. It also serves your data to the app.
 *
 * Setup: see README.md. Run setup() once from the editor.
 */

// ---- Settings you can change ------------------------------------------------
const DEFAULT_DAILY_TARGET = 20;       // used for any month without its own target

// Where purchases come from:
//   'simplefin' = SimpleFIN Bridge bank feed. Works from ANY Google account. The bank
//                 updates it about once a day, so purchases arrive same day or next morning.
//   'gmail'     = Amex alert emails. Within a minute, but this script must then run in the
//                 Google account that receives the Amex alerts.
const SOURCE = 'simplefin';

// SimpleFIN: paste your setup token between the quotes, then run connectSimplefin() once.
// (You can delete it again afterwards; the connection is saved.)
const SIMPLEFIN_SETUP_TOKEN = '';
const SIMPLEFIN_INCLUDE = /american express|amex/i;   // accounts to track
const SIMPLEFIN_EXCLUDE = /capital one/i;             // business card: never tracked
const TIME_ZONE = 'America/New_York';
const GMAIL_QUERY = 'from:americanexpress.com newer_than:3d';
// Your cards, by the account ending Amex shows in its alerts
const CARDS = { '71002': 'Gold', '82047': 'Platinum' };
const EVENING_SUMMARY_HOUR = 21;       // 9 PM daily recap (set to -1 to turn off)
// -----------------------------------------------------------------------------

const CATEGORIES = ['Food & Dining', 'Groceries', 'Transport', 'Shopping', 'Entertainment',
  'Bills & Subscriptions', 'Health', 'Other'];

const CATEGORY_WORDS = [
  ['Groceries', /kroger|publix|aldi|whole foods|trader joe|walmart super|costco|sam'?s club|safeway|food lion|sprouts|h-?e-?b|grocery|market/i],
  ['Food & Dining', /restaurant|cafe|coffee|starbucks|dunkin|mcdonald|chick-?fil|chipotle|wendy|taco|burger|pizza|grill|kitchen|bar\b|doordash|uber ?eats|grubhub|sweetgreen|popeyes|subway|panera|bakery|wingstop/i],
  ['Transport', /uber(?! ?eats)|lyft|shell|exxon|chevron|bp\b|quiktrip|qt\b|racetrac|marta|parking|fuel|gas|delta air|airline|toll/i],
  ['Bills & Subscriptions', /netflix|spotify|hulu|apple\.com|icloud|google \*|youtube|amazon prime|verizon|at&t|t-mobile|comcast|xfinity|georgia power|insurance|subscription|adobe|openai|anthropic|claude/i],
  ['Health', /cvs|walgreens|pharmacy|doctor|dental|clinic|medical|gym|fitness|planet fitness/i],
  ['Entertainment', /cinema|theater|theatre|amc|regal|ticketmaster|steam|playstation|xbox|nintendo|concert|bowling/i],
  ['Shopping', /amazon|target|best buy|nike|apple store|zara|h&m|nordstrom|macy|tj ?maxx|marshalls|ross|shein|etsy|ebay|home depot|lowe'?s/i],
];

// ---------------------------------------------------------------------------- setup

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_KEY')) props.setProperty('API_KEY', randomId_(24));
  if (!props.getProperty('NTFY_TOPIC')) props.setProperty('NTFY_TOPIC', 'spend-' + randomId_(16));
  sheet_('Transactions'); sheet_('Targets');

  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  if (SOURCE === 'gmail') ScriptApp.newTrigger('checkAmex').timeBased().everyMinutes(1).create();
  else ScriptApp.newTrigger('checkSimplefin').timeBased().everyHours(1).create();
  if (EVENING_SUMMARY_HOUR >= 0) {
    ScriptApp.newTrigger('eveningSummary').timeBased().atHour(EVENING_SUMMARY_HOUR).everyDays(1)
      .inTimezone(TIME_ZONE).create();
  }
  if (SOURCE === 'gmail') checkAmex(true);
  else if (props.getProperty('SIMPLEFIN_URL')) checkSimplefin(true);
  else Logger.log('Not connected to SimpleFIN yet: paste your setup token into SIMPLEFIN_SETUP_TOKEN and run connectSimplefin().');
  Logger.log('==== COPY THESE INTO THE APP ====');
  Logger.log('API key:     ' + props.getProperty('API_KEY'));
  Logger.log('ntfy topic:  ' + props.getProperty('NTFY_TOPIC'));
  Logger.log('Data sheet:  ' + SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getUrl());
  Logger.log('Next: Deploy > New deployment > Web app (Execute as: Me, Access: Anyone). Copy the Web app URL.');
}

/** Send a test notification so you can check your phone gets them. */
function testNotification() {
  notify_('Spending Coach is connected', 'Notifications are working. You\'ll hear from me when you spend on your Amex.', 'white_check_mark');
}

// ---------------------------------------------------------------------------- core

/** Runs every minute. silent=true logs without notifying (first run). */
function checkAmex(silent) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const sh = sheet_('Transactions');
    const known = new Set(sh.getRange(1, 7, Math.max(sh.getLastRow(), 1), 1).getValues().map(r => String(r[0])));
    const added = [];
    GmailApp.search(GMAIL_QUERY, 0, 30).forEach(thread => thread.getMessages().forEach(m => {
      const id = m.getId();
      if (known.has(id)) return;
      const p = parseAmex_(m);
      known.add(id);
      if (!p) { sh.appendRow(['', '', '', '', '', 'skipped', id]); return; }
      sh.appendRow([p.date, p.merchant, p.category, p.card, p.amount, '', id]);
      added.push(p);
    }));
    if (added.length && silent !== true) notifyPurchases_(added);
  } finally { lock.releaseLock(); }
}

function parseAmex_(m) {
  const subject = m.getSubject() || '';
  const body = (m.getPlainBody() || '').replace(/\r/g, '');
  const text = subject + '\n' + body;
  if (/payment (received|scheduled|due)|statement|autopay|offer|reward|earn|welcome|password|sign.?in|verify|security code|one.?time/i.test(subject)) return null;
  if (!/purchase|charge|transaction|approved|spent|refund|credit/i.test(text)) return null;
  const amt = text.match(/\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{2})|\d+\.\d{2})/);
  if (!amt) return null;
  let amount = parseFloat(amt[1].replace(/,/g, ''));
  if (/refund|credit (issued|posted|received)/i.test(subject)) amount = -amount;

  let merchant = '';
  const pats = [/merchant[:\s]+([^\n]{2,60})/i, /\bat\s+([A-Z0-9][^\n.]{1,50}?)(?:\s+on\s|\s+for\s|\.|\n|$)/, /\bwith\s+([A-Z0-9][^\n.]{1,50}?)(?:\s+on\s|\.|\n|$)/];
  for (const re of pats) { const x = text.match(re); if (x) { merchant = x[1].trim(); break; } }
  merchant = (merchant || subject || 'Amex purchase').replace(/\s+/g, ' ').slice(0, 60);

  const last = text.match(/(?:ending|ending in|account ending|card ending)[^\d]{0,12}(\d{4,5})/i);
  const ending = last ? last[1] : '';
  const card = CARDS[ending] || (/platinum/i.test(text) ? 'Platinum' : /gold/i.test(text) ? 'Gold' : 'Amex');
  return {
    date: Utilities.formatDate(m.getDate(), TIME_ZONE, 'yyyy-MM-dd'),
    merchant, amount,
    card: card + (ending ? ' ••' + ending.slice(-4) : ''),
    category: categorize_(merchant),
  };
}

function categorize_(merchant) {
  for (const [cat, re] of CATEGORY_WORDS) if (re.test(merchant)) return cat;
  return 'Other';
}

// ---------------------------------------------------------------------------- SimpleFIN

/** Run once after pasting your setup token into SIMPLEFIN_SETUP_TOKEN. */
function connectSimplefin() {
  const token = SIMPLEFIN_SETUP_TOKEN.trim();
  if (!token) throw new Error('Paste your SimpleFIN setup token into SIMPLEFIN_SETUP_TOKEN first.');
  const claimUrl = Utilities.newBlob(Utilities.base64Decode(token)).getDataAsString().trim();
  if (!/^https:\/\//.test(claimUrl)) throw new Error('That does not look like a SimpleFIN setup token.');
  const res = UrlFetchApp.fetch(claimUrl, { method: 'post', contentLength: 0, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('SimpleFIN refused the token (' + res.getResponseCode() + '). A setup token works only once: make a new one and try again.');
  PropertiesService.getScriptProperties().setProperty('SIMPLEFIN_URL', res.getContentText().trim());
  const accounts = simplefinAccounts_(30);
  Logger.log('Connected. Accounts SimpleFIN sees:');
  accounts.forEach(a => Logger.log((tracked_(a) ? '  TRACKED  ' : '  ignored  ') + orgName_(a) + ' / ' + a.name));
  checkSimplefin(true);
  Logger.log('Done. Purchases so far are logged. Now run setup() if you have not yet.');
}

/** Runs every hour (7 AM to 11 PM, to stay within SimpleFIN's daily request limit). */
function checkSimplefin(silent) {
  const hour = +Utilities.formatDate(new Date(), TIME_ZONE, 'H');
  if (silent !== true && (hour < 7 || hour > 23)) return;
  if (!PropertiesService.getScriptProperties().getProperty('SIMPLEFIN_URL')) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const sh = sheet_('Transactions');
    const known = new Set(sh.getRange(1, 7, Math.max(sh.getLastRow(), 1), 1).getValues().map(r => String(r[0])));
    const added = [];
    const dayOfMonth = +Utilities.formatDate(new Date(), TIME_ZONE, 'd');
    simplefinAccounts_(Math.max(10, dayOfMonth + 2)).filter(tracked_).forEach(acct => (acct.transactions || []).forEach(t => {
      const id = 'sf:' + acct.id + ':' + t.id;
      if (known.has(id) || t.pending) return;
      known.add(id);
      const desc = String(t.payee || t.description || t.memo || 'Purchase').replace(/\s+/g, ' ').trim();
      let amount = -Number(t.amount);                    // card charges come in negative
      if (!(Math.abs(amount) > 0)) return;
      if (amount < 0 && /payment|autopay|thank you|pymt/i.test(desc + ' ' + (t.memo || ''))) {
        sh.appendRow(['', desc, '', '', '', 'skipped', id]); return;   // a card payment, not spending
      }
      const when = new Date(1000 * Number(t.transacted_at || t.posted));
      const p = {
        date: Utilities.formatDate(when, TIME_ZONE, 'yyyy-MM-dd'),
        merchant: desc.slice(0, 60), amount, card: cardName_(acct), category: categorize_(desc),
      };
      sh.appendRow([p.date, p.merchant, p.category, p.card, p.amount, '', id]);
      added.push(p);
    }));
    if (added.length && silent !== true) notifyPurchases_(added);
  } finally { lock.releaseLock(); }
}

function simplefinAccounts_(days) {
  const raw = PropertiesService.getScriptProperties().getProperty('SIMPLEFIN_URL');
  const m = raw.match(/^(https?:\/\/)([^:@\/]+):([^@\/]+)@(.+)$/);
  if (!m) throw new Error('Saved SimpleFIN connection looks wrong. Run connectSimplefin() again with a new token.');
  const start = Math.floor(Date.now() / 1000) - days * 86400;
  const res = UrlFetchApp.fetch(m[1] + m[4].replace(/\/$/, '') + '/accounts?start-date=' + start, {
    headers: { Authorization: 'Basic ' + Utilities.base64Encode(decodeURIComponent(m[2]) + ':' + decodeURIComponent(m[3])) },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 403) throw new Error('SimpleFIN access was revoked. Make a new setup token and run connectSimplefin().');
  if (res.getResponseCode() !== 200) throw new Error('SimpleFIN error ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  const body = JSON.parse(res.getContentText());
  (body.errors || []).forEach(e => Logger.log('SimpleFIN says: ' + e));
  return body.accounts || [];
}

function orgName_(a) { return (a.org && (a.org.name || a.org.domain)) || ''; }
function tracked_(a) {
  const label = orgName_(a) + ' ' + a.name;
  return SIMPLEFIN_INCLUDE.test(label) && !SIMPLEFIN_EXCLUDE.test(label);
}
function cardName_(a) {
  for (const ending in CARDS) if (String(a.name).indexOf(ending) >= 0 || String(a.name).indexOf(ending.slice(-4)) >= 0) return CARDS[ending] + ' ••' + ending.slice(-4);
  return /platinum/i.test(a.name) ? 'Platinum' : /gold/i.test(a.name) ? 'Gold' : String(a.name).slice(0, 30);
}

// ---------------------------------------------------------------------------- stats & coaching

function stats_() {
  const now = new Date();
  const today = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd');
  const mk = today.slice(0, 7);
  const y = +today.slice(0, 4), mo = +today.slice(5, 7), day = +today.slice(8, 10);
  const dim = new Date(y, mo, 0).getDate();
  const target = targetFor_(mk);
  const rows = transactions_().filter(r => r.date.slice(0, 7) === mk);
  const sum = a => a.reduce((s, r) => s + r.amount, 0);
  const spentToday = sum(rows.filter(r => r.date === today));
  const spentMonth = sum(rows);
  const budget = target * dim;
  const daysLeft = dim - day + 1;
  return {
    today, month: mk, target, spentToday, spentMonth, budget,
    leftToday: target - spentToday, leftMonth: budget - spentMonth, daysLeft,
    aim: (budget - (spentMonth - spentToday)) / daysLeft, avg: spentMonth / day,
  };
}

function coach_(s) {
  const $ = n => (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2);
  if (s.spentToday > s.target) {
    const over = s.spentToday - s.target;
    if (s.daysLeft <= 1) return 'You\'re ' + $(over) + ' over today. Last day of the month, so hold off on anything else.';
    const n = Math.min(3, s.daysLeft - 1);
    return 'You\'re ' + $(over) + ' over today. Plan: keep the next ' + n + ' day' + (n > 1 ? 's' : '') + ' to ' +
      $(Math.max(0, s.target - over / n)) + '/day to win it back, or ' + $(Math.max(0, s.leftMonth / (s.daysLeft - 1))) +
      '/day for the rest of the month.';
  }
  if (s.leftMonth < 0) return 'You\'re ' + $(-s.leftMonth) + ' over this month\'s budget. A few no-spend days will limit the damage.';
  if (s.avg > s.target) return 'Averaging ' + $(s.avg) + '/day vs ' + $(s.target) + '. Aim for ' + $(Math.max(0, s.aim)) + '/day the rest of the month.';
  return $(Math.max(0, s.leftToday)) + ' left today, ' + $(s.leftMonth) + ' left this month. On track.';
}

function notifyPurchases_(added) {
  const s = stats_();
  const $ = n => '$' + n.toFixed(2);
  const list = added.map(p => p.merchant + ' ' + (p.amount < 0 ? '-' : '') + $(Math.abs(p.amount))).join(', ');
  const title = (added.length === 1 ? list : added.length + ' purchases: ' + list).slice(0, 120);
  const over = s.spentToday > s.target;
  const msg = 'Today: ' + $(s.spentToday) + ' of ' + $(s.target) + '.\n' + coach_(s);
  notify_(title, msg, over ? 'rotating_light' : 'credit_card', over ? 4 : 3);
}

function eveningSummary() {
  const s = stats_();
  const $ = n => '$' + n.toFixed(2);
  notify_('Today: ' + $(s.spentToday) + ' of ' + $(s.target), coach_(s) + '\nMonth: ' + $(s.spentMonth) + ' of ' + $(s.budget) + '.',
    s.spentToday > s.target ? 'warning' : 'moneybag');
}

function notify_(title, message, tag, priority) {
  const topic = PropertiesService.getScriptProperties().getProperty('NTFY_TOPIC');
  const appUrl = PropertiesService.getScriptProperties().getProperty('APP_URL');
  const headers = { Title: title.replace(/[^\x20-\x7E]/g, ''), Tags: tag || 'credit_card', Priority: String(priority || 3) };
  if (appUrl) headers.Click = appUrl;
  UrlFetchApp.fetch('https://ntfy.sh/' + topic, { method: 'post', payload: message, headers, muteHttpExceptions: true });
}

// ---------------------------------------------------------------------------- data

function transactions_() {
  const sh = sheet_('Transactions');
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues()
    .filter(r => r[5] !== 'skipped' && r[0] !== '' && r[4] !== '')
    .map(r => ({
      date: r[0] instanceof Date ? Utilities.formatDate(r[0], TIME_ZONE, 'yyyy-MM-dd') : String(r[0]),
      merchant: String(r[1]), category: CATEGORIES.indexOf(r[2]) >= 0 ? r[2] : 'Other',
      card: String(r[3]), amount: Number(r[4]), id: String(r[6]),
    }));
}

function targetFor_(mk) {
  const sh = sheet_('Targets');
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues() : [];
  const hit = rows.find(r => String(r[0]) === mk);
  return hit ? Number(hit[1]) : DEFAULT_DAILY_TARGET;
}

function setTarget_(mk, value) {
  const sh = sheet_('Targets');
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues() : [];
  const i = rows.findIndex(r => String(r[0]) === mk);
  if (i >= 0) sh.getRange(i + 2, 2).setValue(value); else sh.appendRow([mk, value]);
}

function sheet_(name) {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SHEET_ID'), ss;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Spending Coach Data');
    props.setProperty('SHEET_ID', ss.getId());
    ss.getSheets()[0].setName('Transactions').appendRow(['Date', 'Merchant', 'Category', 'Card', 'Amount', 'Note', 'Gmail ID']);
    ss.insertSheet('Targets').appendRow(['Month (YYYY-MM)', 'Daily target']);
  }
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(name === 'Targets' ? ['Month (YYYY-MM)', 'Daily target'] : ['Date', 'Merchant', 'Category', 'Card', 'Amount', 'Note', 'Gmail ID']);
  }
  if (name === 'Targets') sh.getRange('A:A').setNumberFormat('@');
  return sh;
}

// ---------------------------------------------------------------------------- web API for the app

function doGet(e) {
  const p = (e && e.parameter) || {};
  const props = PropertiesService.getScriptProperties();
  if (p.key !== props.getProperty('API_KEY')) return json_({ error: 'bad_key' });
  if (p.appUrl && /^https:\/\//.test(p.appUrl)) props.setProperty('APP_URL', p.appUrl);
  if (p.action === 'setTarget') {
    const v = Number(p.value);
    if (/^\d{4}-\d{2}$/.test(p.month || '') && v > 0 && v < 10000) setTarget_(p.month, v);
  }
  if (p.action === 'sync') { if (SOURCE === 'gmail') checkAmex(); else checkSimplefin(); }
  if (p.action === 'test') testNotification();
  const s = stats_();
  const mk = s.month;
  const all = transactions_();
  return json_({
    stats: s,
    coach: coach_(s),
    transactions: all.filter(r => r.date.slice(0, 7) >= prevMonth_(mk)).sort((a, b) => b.date.localeCompare(a.date)),
    ntfyTopic: props.getProperty('NTFY_TOPIC'),
    updated: new Date().toISOString(),
  });
}

function prevMonth_(mk) {
  let y = +mk.slice(0, 4), m = +mk.slice(5, 7) - 1;
  if (m === 0) { m = 12; y--; }
  return y + '-' + String(m).padStart(2, '0');
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function randomId_(n) {
  const c = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}
