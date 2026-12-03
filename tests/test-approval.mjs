// Test (v116): nothing is emailed without approval.
//  - a new invoice is saved -> NOT sent, waits in "Waiting for your approval"
//  - the send window is a review screen (from, PDF, preview) -> "Approve & send"
//  - "Review & approve all" for several new invoices
//  - overdue reminders are suggested, not sent; snooze and "don't email" work
import { chromium } from 'playwright';
const results = [];
const check = (name, ok) => { results.push([name, ok]); if (!ok) console.log('FAIL:', name); };
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('dialog', d => d.accept());
await page.addInitScript(() => {
  try { localStorage.setItem('darcybow-server', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('darcybow-site-token', 't'); } catch (e) {}
  window.__posts = []; window.__opened = [];
  window.open = u => { window.__opened.push(u); return null; };
  const real = window.fetch.bind(window);
  window.fetch = (url, opts) => {
    if (String(url).includes('script.google.com')) {
      const j = JSON.parse(opts.body);
      window.__posts.push(j);
      const result = j.fn === 'sendInvoiceEmail' ? JSON.stringify({ ok: true }) : j.fn === 'emailHealth' ? JSON.stringify({ canSend: true, account: 'invoices@darcybow.ie' })
        : j.fn === 'mailSummary' ? JSON.stringify({ ok: true, connected: true, account: 'invoices@darcybow.ie', address: 'invoices@darcybow.ie', needsReply: [], bounces: [], received: [] }) : '{}';
      return Promise.resolve(new Response(JSON.stringify({ result })));
    }
    return real(url, opts);
  };
});
await page.goto('file:///home/user/elva-hub/darcybow-dashboard.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
check('version stamp is 116', (await page.content()).includes('version 116'));
await page.evaluate(() => {
  LiveSync.applyPayload({
    customers: [[1, 'Aine', 'New'], [2, 'Bea', 'New'], [3, 'Cara', 'Late']].map(([id, f, l]) => ({ id, first_name: f, last_name: l, email: f.toLowerCase() + '@example.com', phone: '', created_at: '2026-09-01T10:00:00Z' })),
    orders: [], products: [], syncedAt: new Date().toISOString(),
  });
  const st = Invoices.settings(); st.passHash = Invoices._hash('1'); localStorage.setItem('darcybow-inv-unlock', st.passHash);
  const old = new Date(Date.now() - 40 * 86400000).toISOString();
  DB.invoices = [Object.assign(Invoices.blank('sc3'), { code: 'MER1', seq: 90, contact: { name: 'Cara Late', address: '', phone: '', email: 'cara@example.com' },
    lines: [{ title: 'Rosa', qty: 1, priceCents: 65000 }], depositCents: 30000, sentAt: old, createdAt: old })];
  Store.save();
  window.__posts = [];
});

// 1. make a new invoice in the editor and save it
await page.evaluate(() => { location.hash = '#/invoice/sc1'; });
await page.waitForTimeout(500);
await page.fill('#inv-l0-title', 'Rosa Communion Dress');
await page.fill('#inv-l0-price', '650');
await page.evaluate(() => Invoices.save());
await page.waitForTimeout(500);
check('saving a new invoice sends NOTHING', await page.evaluate(() => !window.__posts.some(p => p.fn === 'sendInvoiceEmail')));
check('editor says: not emailed yet, waiting for approval', (await page.textContent('#main')).includes('Not emailed yet'));
check('it is on the approval list', await page.evaluate(() => Invoices.awaitingApproval().some(i => i.customerId === 'sc1')));

// 2. the send window is a review screen
await page.evaluate(() => Invoices.sendModal('', 'sc1'));
await page.waitForTimeout(300);
const box = await page.textContent('#modalbox');
check('review screen: "Review & approve", from invoices@darcybow.ie, PDF named, nothing sent yet', box.includes('Review & approve') && box.includes('invoices@darcybow.ie') && box.includes('.pdf') && box.includes('Nothing is sent until you press'));
check('button reads "Approve & send"', box.includes('Approve & send'));
await page.evaluate(() => [...document.querySelectorAll('#modalbox a')].find(a => /look at the PDF/.test(a.textContent)).click());
check('"look at the PDF" opens it in a new tab (the email stays open)', await page.evaluate(() => window.__opened.length === 1 && !!document.getElementById('em-body')));
check('still nothing sent while reviewing', await page.evaluate(() => !window.__posts.some(p => p.fn === 'sendInvoiceEmail')));
await page.evaluate(() => Invoices.sendEmail(false));
await page.waitForTimeout(500);
check('approve -> sent once, recorded', await page.evaluate(() => window.__posts.filter(p => p.fn === 'sendInvoiceEmail').length === 1 && !!Invoices.invFor('sc1').sentAt));

// 3. two more new invoices -> approve all
await page.evaluate(() => {
  const mk = (cid, name) => Object.assign(Invoices.blank(cid), { code: 'MER1', seq: 91 + DB.invoices.length, contact: { name, address: '', phone: '', email: name.split(' ')[0].toLowerCase() + '@example.com' },
    lines: [{ title: 'Rosa', qty: 1, priceCents: 65000 }] });
  DB.invoices.push(mk('sc2', 'Bea New'));
  const nb = mk('sc2', 'Bob Byhand'); nb.contact.email = 'bob@example.com'; DB.invoices.push(nb);
  Store.save(); window.__posts = [];
  location.hash = '#/emails';
});
await page.waitForTimeout(600);
let t = await page.textContent('#main');
check('Emails page: "Waiting for your approval" lists the 2 new invoices + Cara\'s reminder', t.includes('Waiting for your approval (3)') && t.includes('New invoices (2)') && t.includes('Payment reminders suggested (1)'));
check('menu badge counts what waits for approval', await page.evaluate(() => Number(document.querySelector('#nav a[href="#/emails"] .cnt').textContent) >= 3));
// "don't email" Bob (handed over in person)
await page.evaluate(() => Invoices.dontEmail(DB.invoices.find(i => i.contact.name === 'Bob Byhand').id));
await page.waitForTimeout(300);
check('"✕ don\'t email" takes it off the list without sending', (await page.textContent('#main')).includes('New invoices (1)') && await page.evaluate(() => !window.__posts.some(p => p.fn === 'sendInvoiceEmail')));
// approve all (just Bea now) through the bulk review
await page.evaluate(() => Invoices.bulkRemindModal(Invoices.awaitingApproval().map(i => i.id), 'invoice'));
await page.waitForTimeout(300);
const bb = await page.textContent('#modalbox');
check('bulk review: "Review & approve: 1 new invoice", Approve & send invoices', bb.includes('1 new invoice') && bb.includes('Approve & send invoices'));
await page.evaluate(() => Invoices.bulkRemindSend(false));
await page.waitForTimeout(800);
const sentB = await page.evaluate(() => window.__posts.filter(p => p.fn === 'sendInvoiceEmail').map(p => JSON.parse(p.args[1])));
check('bulk approve sends Bea her INVOICE 1 (not a reminder)', sentB.length === 1 && sentB[0].to === 'bea@example.com' && !/REMAINDER/.test(sentB[0].pdfHtml) && /invoice/i.test(sentB[0].subject));
check('Bea now recorded as sent', await page.evaluate(() => !!DB.invoices.find(i => i.contact.name === 'Bea New').sentAt));

// 4. reminder suggestion: snooze
await page.evaluate(() => { UI.closeModal(); window.__posts = []; Invoices.snoozeReminder(DB.invoices.find(i => i.contact.name === 'Cara Late').id); });
await page.waitForTimeout(300);
t = await page.textContent('#main');
check('snoozed reminder leaves the list; nothing sent', !t.includes('Payment reminders suggested') && t.includes('All clear') && await page.evaluate(() => !window.__posts.some(p => p.fn === 'sendInvoiceEmail')));

check('no JS errors', errors.length === 0);
if (errors.length) console.log(errors.slice(0, 5));
await browser.close();
const passed = results.filter(r => r[1]).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
