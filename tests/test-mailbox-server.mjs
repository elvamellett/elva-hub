// Unit test: Code.gs mailSummary / mailDone with Gmail simulated.
import { readFileSync } from 'fs';
import vm from 'vm';
import crypto from 'crypto';
const results = [];
const check = (name, ok) => { results.push([name, ok]); if (!ok) console.log('FAIL:', name); };
const props = { SITE_PASSWORD: 'pw' };
const msg = (from, to, body, at) => ({ getFrom: () => from, getTo: () => to, getCc: () => '', getPlainBody: () => body, getDate: () => new Date(at) });
let archived = [], queries = [];
const thread = (id, subject, msgs, unread) => ({ getId: () => id, getFirstMessageSubject: () => subject, getMessages: () => msgs,
  isUnread: () => !!unread, moveToArchive: () => archived.push(id) });
const T = {
  t1: thread('t1', 'Your Darcybow invoice', [msg('Darcybow <invoices@darcybow.ie>', 'sinead@x.ie', 'Hi', '2026-12-01T10:00:00Z'),
    msg('Sinead Pigott <sinead@x.ie>', 'invoices@darcybow.ie', 'Can I pay in two parts?\nOn Mon, Darcybow wrote: old stuff', '2026-12-02T09:00:00Z')], true),
  t2: thread('t2', 'Your Darcybow invoice', [msg('Paula <paula@x.ie>', 'invoices@darcybow.ie', 'Thanks', '2026-12-01T08:00:00Z'),
    msg('Darcybow <invoices@darcybow.ie>', 'paula@x.ie', 'You are welcome', '2026-12-01T09:00:00Z')], false),
  t3: thread('t3', 'Undeliverable: Your Darcybow invoice', [msg('Mail Delivery Subsystem <mailer-daemon@googlemail.com>', 'invoices@darcybow.ie', "Address not found: olive@typo.ie", '2026-12-02T11:00:00Z')], true),
};
const ctx = {
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null) }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
  Utilities: { sleep: () => {}, DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (a, s) => [...crypto.createHash('sha256').update(s).digest()], base64EncodeWebSafe: b => Buffer.from(b).toString('base64url') },
  GmailApp: {
    getAliases: () => ['invoices@darcybow.ie'],
    search: (q) => { queries.push(q); return /mailer-daemon/.test(q) ? [T.t3] : [T.t1, T.t2, T.t3]; },
    getThreadById: id => T[id] || null,
  },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'darcybow.dashboard@gmail.com' }), getActiveUser: () => ({ getEmail: () => '' }) },
  console,
};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../darcybow-Code.gs', import.meta.url), 'utf8'), ctx);
const tok = JSON.parse(ctx.checkSitePassword('pw')).token;

let r = JSON.parse(ctx.mailSummary(tok, 'invoices@darcybow.ie'));
check('connected: invoices@ is a verified address of this Google account', r.ok && r.connected && r.address === 'invoices@darcybow.ie');
check('only mail for invoices@ is read (search limited to that address)', queries.every(q => /to:invoices@darcybow\.ie/.test(q)));
check('replies waiting: Sinead (her message is the last word)', r.needsReply.length === 1 && r.needsReply[0].fromAddr === 'sinead@x.ie' && r.needsReply[0].unread);
check('Paula not waiting (we answered last)', !r.needsReply.some(x => x.fromAddr === 'paula@x.ie'));
check('summary is only her newest words (quoted history cut)', r.needsReply[0].snippet === 'Can I pay in two parts?');
check('bounce found once (not delivered)', r.bounces.length === 1 && /typo/.test(r.bounces[0].snippet));

r = JSON.parse(ctx.mailSummary(tok, 'someone.else@other.ie'));
check('an address not connected to this account is refused (nothing read)', !r.ok && !r.connected && /not connected/.test(r.error));

r = JSON.parse(ctx.mailDone(tok, 'invoices@darcybow.ie', 't1'));
check('Done archives the conversation', r.ok && archived.includes('t1'));
let threw = false; try { ctx.mailSummary('forged', 'invoices@darcybow.ie'); } catch (e) { threw = true; }
check('locked without a valid login', threw);
const passed = results.filter(x => x[1]).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
