// Test (v117): the Hilary Andrews case. An uploaded booking export that
// Google fails to save centrally must NOT be undone by the next sync
// (which brings the older shared export); the failure is shown, the
// dashboard retries, and an export shared later by another device wins.
import { chromium } from 'playwright';
const results = [];
const check = (name, ok) => { results.push([name, ok]); if (!ok) console.log('FAIL:', name); };
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell', args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('dialog', d => d.accept());
await page.addInitScript(() => {
  try { localStorage.setItem('darcybow-server', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('darcybow-site-token', 't'); } catch (e) {}
  window.__posts = []; window.__saveOk = false;
  const real = window.fetch.bind(window);
  window.fetch = (url, opts) => {
    if (String(url).includes('script.google.com')) {
      const j = JSON.parse(opts.body);
      window.__posts.push(j.fn);
      const result = j.fn === 'saveBookingsCsv'
        ? JSON.stringify(window.__saveOk ? { ok: true, at: new Date().toISOString() } : { error: 'Drive said no' }) : '{}';
      return Promise.resolve(new Response(JSON.stringify({ result })));
    }
    return real(url, opts);
  };
});
await page.goto('file:///home/user/elva-hub/darcybow-dashboard.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
check('version stamp is 117', (await page.content()).includes('version 117'));
const day = new Date(Date.now() + 9 * 86400000);
const MDY = day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const H = 'Appointment Time,Service,Team Member,Order,Customer Name,Customer Email,Custom Questions,CreatedAt';
const row = (t, name, email) => `"${MDY} ${t}",Darcy Day Out at The Westbury Event,Staff 6,#5858,${name},${email},"Ques: What is your Daughter's Name?\nAns: Ava","Nov 5, 2026 8:37 AM"`;
const oldCsv = [H, row('11:00 AM', 'Hilary Andrews', 'hilary@example.com'), row('2:00 PM', 'Other Person', 'other@example.com')].join('\n');
const newCsv = [H, row('5:00 PM', 'Hilary Andrews', 'hilary@example.com'), row('2:00 PM', 'Other Person', 'other@example.com')].join('\n');
const shop = csv => ({ customers: [{ id: 1, first_name: 'Hilary', last_name: 'Andrews', email: 'hilary@example.com', phone: '', created_at: '2026-09-01T10:00:00Z' }],
  orders: [], products: [], syncedAt: new Date().toISOString(), bookingsCsv: csv, bookingsCsvAt: '2026-11-05T11:48:45.000Z' });
const hilary = () => page.evaluate(() => { const c = DB.customers.find(x => /Hilary Andrews/.test(x.name)); return c ? DB.appointments.filter(a => a.customerId === c.id).map(a => a.time).join(',') : 'none'; });
const upload = csv => page.evaluate(t => { const parsed = parseCsv(t); ImportService.state.appointly = { name: 'b.csv', raw: t, headers: parsed.headers, records: parsed.records }; ImportService.apply(); }, csv);

await page.evaluate(p => { DB.appointments = []; LiveSync.applyPayload(p); }, shop(oldCsv));
await page.waitForTimeout(300);
check('start: Hilary at 11:00 (the old shared export)', (await hilary()) === '11:00');

// Edelle uploads the new export; Google refuses to save it
await upload(newCsv);
await page.waitForTimeout(600);
check('after upload: Hilary at 17:00 on this device', (await hilary()) === '17:00');
check('the failed share is shown, not silent', await page.evaluate(() => !!DB.bookingsPending && /Drive said no/.test(DB.bookingsPending.error || '')) && (await page.textContent('body')).includes('couldn’t be shared'));

// the next sync brings the OLD shared export back
await page.evaluate(p => { window.__posts = []; LiveSync.applyPayload(p); }, shop(oldCsv));
await page.waitForTimeout(2000);
check('a sync with the older shared export does NOT put her back to 11:00', (await hilary()) === '17:00');
check('...and the dashboard tries sharing again by itself', await page.evaluate(() => window.__posts.includes('saveBookingsCsv')));
await page.evaluate(() => { location.hash = '#/import'; });
await page.waitForTimeout(300);
check('Connect data says it hasn\'t reached the other devices + Share it now', (await page.textContent('#main')).includes('hasn’t reached the other devices') && (await page.textContent('#main')).includes('Share it now'));

// Google works again -> shared, warning gone
await page.evaluate(() => { window.__saveOk = true; ImportService.shareBook(ImportService._bookGet(), false); });
await page.waitForTimeout(500);
check('once Google saves it: confirmed shared, nothing pending', await page.evaluate(() => !DB.bookingsPending && !!DB.bookingsSharedAt));
await page.evaluate(() => App.route());
await page.waitForTimeout(200);
check('Connect data shows "shared with every device"', (await page.textContent('#main')).includes('shared with every device'));

// another device shared an even newer export -> that one wins
await page.evaluate(() => { DB.bookingsPending = { at: '2026-12-01T10:00:00.000Z' }; Store.save(); });
const newer = [H, row('3:00 PM', 'Hilary Andrews', 'hilary@example.com')].join('\n');
await page.evaluate(p => LiveSync.applyPayload(Object.assign(p, { bookingsCsvAt: new Date().toISOString() })), shop(newer));
await page.waitForTimeout(500);
check('a NEWER export shared by another device wins (15:00) and nothing is pending', (await hilary()) === '15:00' && await page.evaluate(() => !DB.bookingsPending));

// hand-booking at "05:00" asks about 5pm
await page.evaluate(() => {
  Actions.bookIntoEvent(DB.customers.find(x => /Hilary/.test(x.name)).id);
});
await page.waitForTimeout(200);
await page.evaluate(() => { document.getElementById('bk-time').value = '05:00'; Actions._saveBooking(DB.customers.find(x => /Hilary/.test(x.name)).id); });
await page.waitForTimeout(300);
check('hand-booked "05:00" becomes 17:00 after the 5pm question', await page.evaluate(() => (DB.manualBookings || []).slice(-1)[0].time === '17:00'));

check('no JS errors', errors.length === 0);
if (errors.length) console.log(errors.slice(0, 5));
await browser.close();
const passed = results.filter(r => r[1]).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
