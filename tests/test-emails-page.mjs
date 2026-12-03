// Test (v115): the Emails page - sent from invoices@darcybow.ie, sent log,
// not-sent-yet list, replies waiting, bounces, 14-day volume.
import { chromium } from 'playwright';
const results = [];
const check = (name, ok) => { results.push([name, ok]); if (!ok) console.log('FAIL:', name); };
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.addInitScript(() => {
  try { localStorage.setItem('darcybow-server', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('darcybow-site-token', 't'); } catch (e) {}
  window.__posts = []; window.__archived = [];
  const now = Date.now();
  const iso = h => new Date(now - h * 3600000).toISOString();
  const summary = { ok: true, connected: true, account: 'darcybow.dashboard@gmail.com', address: 'invoices@darcybow.ie', error: '',
    needsReply: [{ id: 't1', subject: 'Re: Your Darcybow invoice', from: 'Sinead Pigott <sinead@example.com>', fromAddr: 'sinead@example.com', at: iso(3), unread: true, count: 2, snippet: 'Can I pay in two parts?' }],
    bounces: [{ id: 't3', subject: 'Undeliverable', from: 'mailer-daemon', fromAddr: 'mailer-daemon@googlemail.com', at: iso(5), unread: true, count: 1, snippet: 'Address not found: olive@typo.ie' }],
    received: [{ id: 't1', at: iso(3), fromAddr: 'sinead@example.com', from: '', subject: '', snippet: '', count: 2 }, { id: 't2', at: iso(30), fromAddr: 'paula@example.com', from: '', subject: '', snippet: '', count: 2 }] };
  const real = window.fetch.bind(window);
  window.fetch = (url, opts) => {
    if (String(url).includes('script.google.com')) {
      const j = JSON.parse(opts.body);
      window.__posts.push(j);
      let result = '{}';
      if (j.fn === 'mailSummary') result = JSON.stringify(Object.assign({}, summary, window.__archived.length ? { needsReply: [] } : {}));
      if (j.fn === 'mailDone') { window.__archived.push(j.args[2]); result = JSON.stringify({ ok: true }); }
      if (j.fn === 'sendInvoiceEmail') result = JSON.stringify({ ok: true });
      if (j.fn === 'emailHealth') result = JSON.stringify({ canSend: true });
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
    customers: [[1, 'Sinead', 'Pigott'], [2, 'Paula', 'Paid'], [3, 'Olive', 'Owes']].map(([id, f, l]) => ({ id, first_name: f, last_name: l, email: f.toLowerCase() + '@example.com', phone: '', created_at: '2026-09-01T10:00:00Z' })),
    orders: [], products: [], syncedAt: new Date().toISOString(),
  });
  // An older device still set to the old default address:
  DB.invoiceSettings = undefined;
  const st = Invoices.settings(); st.passHash = Invoices._hash('1'); localStorage.setItem('darcybow-inv-unlock', st.passHash);
  let seq = 70;
  const mk = (cid, name, dep, extra) => Object.assign(Invoices.blank(cid), { code: 'MER1', seq: seq++,
    contact: { name, address: '', phone: '', email: name.split(' ')[0].toLowerCase() + '@example.com' },
    lines: [{ title: 'Rosa Communion Dress', qty: 1, priceCents: 65000 }], depositCents: dep }, extra || {});
  const yday = new Date(Date.now() - 86400000).toISOString();
  DB.invoices = [mk('sc1', 'Sinead Pigott', 35000, { sentAt: yday }), mk('sc2', 'Paula Paid', 65000, { sentAt: yday }), mk('sc3', 'Olive Owes', 0)];
  Store.save();
});
check('invoices now go from invoices@darcybow.ie', await page.evaluate(() => Invoices.settings().emailTemplate.fromAddress === 'invoices@darcybow.ie'));
check('Emails is in the menu', await page.evaluate(() => !!document.querySelector('#nav a[href="#/emails"]')));
await page.evaluate(() => { location.hash = '#/emails'; });
await page.waitForTimeout(800);
let t = await page.textContent('#main');
check('connected strip names invoices@darcybow.ie', t.includes('Connected') && t.includes('invoices@darcybow.ie'));
check('tiles: sent 2 this week, 1 waiting for approval, 1 reply waiting, 1 not delivered',
  /Sent last 7 days\s*2/.test(t) && /Waiting for approval\s*1/.test(t) && /Replies waiting\s*1/.test(t) && /Not delivered\s*1/.test(t));
check('reply waiting: Sinead linked to her customer page, with her words', t.includes('Can I pay in two parts?') && await page.evaluate(() => !![...document.querySelectorAll('#main a')].find(a => a.textContent === 'Sinead Pigott' && a.getAttribute('href') === '#/customer/sc1')));
check('bounce shown as not delivered', t.includes('not delivered') && t.includes('olive@typo.ie'));
check('Olive listed under "Waiting for your approval" with Review & approve', t.includes('Waiting for your approval (1)') && t.includes('Review & approve'));
check('sent log lists both invoices', t.includes('Sent (2)') && (t.match(/Invoice 1/g) || []).length >= 2);
check('14-day volume chart drawn', (await page.$$('#main div[title*=" sent, "]')).length === 14);
await page.screenshot({ path: 'emails-page.png', fullPage: true });
// send Olive's invoice from here -> shows in the log
await page.evaluate(() => { Invoices.sendModal('', 'sc3'); });
await page.waitForTimeout(300);
await page.evaluate(() => Invoices.sendEmail(false));
await page.waitForTimeout(500);
await page.evaluate(() => { location.hash = '#/emails'; App.route(); });
await page.waitForTimeout(300);
t = await page.textContent('#main');
check('after approving: approval list clear, log shows 3', t.includes('Waiting for your approval (0)') && t.includes('All clear') && t.includes('Sent (3)'));
check('the send is logged on the invoice (to + kind)', await page.evaluate(() => { const l = Invoices.invFor('sc3').sendLog || []; return l.length === 1 && l[0].kind === 'invoice' && l[0].to === 'olive@example.com'; }));
// Done archives
await page.evaluate(() => Mailbox.done('t1'));
await page.waitForTimeout(400);
check('Done archives the reply in the mailbox and clears it here', await page.evaluate(() => window.__archived.includes('t1') && Mailbox.cache.needsReply.length === 0));
check('no JS errors', errors.length === 0);
if (errors.length) console.log(errors.slice(0, 5));
await browser.close();
const passed = results.filter(r => r[1]).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
