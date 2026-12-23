// Test de fumée « Finance et comptabilité » : opérations de caisse, comptabilisation automatique, rapports.
// Base de TEST uniquement, avec le catalogue de démarrage (pnpm db:seed:catalog). Jamais en production.
// Usage : node --env-file=.env scripts/smoke-test-finance.mjs [http://localhost:3000/api]
// Attention : active la caisse bi-devise et saisit le taux du jour (paramètres rétablis à la fin).
import { randomUUID } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
const SEED_USERNAME = process.env.SEED_ADMIN_USERNAME ?? 'admin';
const RUN = Date.now().toString(36).slice(-5);
let failures = 0;
const check = (label, cond, extra) => {
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 600) : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cents = (s) => Math.round(Number(s) * 100);

async function call(method, path, { token, body, raw } = {}) {
  for (let attempt = 0; ; attempt++) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (res.status === 429 && attempt < 2) {
      console.log('  … limite de débit atteinte, pause de 61 s');
      await sleep(61_000);
      continue;
    }
    if (raw) return { status: res.status, headers: res.headers, bytes: (await res.arrayBuffer()).byteLength };
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
}
async function login(username, password) {
  const r = await call('POST', '/auth/login', { body: { username, password } });
  return r.status === 200 ? r.body : null;
}
async function adminToken() {
  const ok = await login(SEED_USERNAME, ADMIN_PASSWORD);
  if (ok) return ok.accessToken;
  const seedPw = process.env.SEED_ADMIN_PASSWORD;
  const first = await login(SEED_USERNAME, seedPw);
  if (!first) throw new Error('Connexion admin impossible');
  const cp = await call('POST', '/auth/change-password', { token: first.accessToken, body: { currentPassword: seedPw, newPassword: ADMIN_PASSWORD, confirmPassword: ADMIN_PASSWORD } });
  return cp.body.accessToken;
}
async function createStaff(admin, username, roles) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const c = await call('POST', '/users', { token: admin, body: { username, fullName: `Test ${username}`, roles, sectionIds: [], temporaryPassword: temp } });
  if (c.status !== 201) throw new Error(`Création ${username} : ${JSON.stringify(c.body)}`);
  const t = (await login(username, temp)).accessToken;
  const cp = await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } });
  return cp.body.accessToken;
}

const admin = await adminToken();
const caisse = await createStaff(admin, `caif.${RUN}`, ['CAISSE']);
const comptable = await createStaff(admin, `comf.${RUN}`, ['COMPTABLE']);
const reception = await createStaff(admin, `recf.${RUN}`, ['RECEPTION']);

const settings0 = (await call('GET', '/settings/lab', { token: admin })).body;
const { updatedAt: _u, secondaryCurrency: _s, hasLogo: _l, ...settingsRest } = settings0;
await call('PUT', '/settings/lab', { token: admin, body: { ...settingsRest, currency: 'CDF', secondaryCurrencyEnabled: true, requirePaymentBeforeCollection: false } });
await call('PUT', '/exchange-rates/today', { token: comptable, body: { cdfPerUsd: '2800' } });
const today = new Date().toLocaleDateString('en-CA', { timeZone: settings0.timezone });
const q = `from=${today}&to=${today}`;

// Référentiels
const accounts = (await call('GET', '/finance/accounts', { token: comptable })).body;
const acc = (n) => accounts.find((a) => a.number === n);
check('Plan comptable SYSCOHADA chargé (5711, 7061, 4671, 6322…)', ['5711', '5712', '5211', '552', '7061', '4671', '6322', '658', '758'].every((n) => acc(n)?.isSystem), accounts?.length);
const cats = (await call('GET', '/finance/categories', { token: caisse })).body;
const cat = (code) => cats.find((x) => x.code === code);
check('Rubriques de caisse par défaut', cat('REACTIFS')?.direction === 'OUT' && cat('APPORT')?.direction === 'IN', cats?.length);
const sysOff = await call('PATCH', `/finance/accounts/${acc('5711').id}`, { token: comptable, body: { isActive: false } });
check('Compte système non désactivable', sysOff.status === 422, sysOff.body);
const newAcc = await call('POST', '/finance/accounts', { token: comptable, body: { number: `6058${String(Math.floor(Math.random() * 90000) + 10000)}`, label: 'Fournitures informatiques' } });
check('Création d’un compte (comptable)', newAcc.status === 201 && newAcc.body.class === 6, newAcc.body);
const badCat = await call('POST', '/finance/categories', { token: comptable, body: { code: `X${RUN}`.toUpperCase().slice(0, 20), label: 'Test', direction: 'OUT', accountId: acc('7061').id } });
check('Rubrique de dépense sur un compte de produit → refusée', badCat.status === 422, badCat.body);

// Caisse
const opened = await call('POST', '/cash-sessions/open', { token: caisse, body: { openingFloat: '20000', openingFloatSecondary: '10' } });
check('Ouverture de caisse', opened.status === 201, opened.body);

const op = (token, body) => call('POST', '/finance/cash-operations', { token, body: { requestKey: randomUUID(), method: 'CASH', counterparty: 'Fournisseur test', description: 'Achat de test', ...body } });
const tooMuch = await op(caisse, { direction: 'OUT', categoryId: cat('REACTIFS').id, amount: '999999' });
check('Dépense supérieure aux espèces disponibles → INSUFFICIENT_CASH', tooMuch.status === 422 && JSON.stringify(tooMuch.body).includes('INSUFFICIENT_CASH'), tooMuch.body);
const wrongDir = await op(caisse, { direction: 'IN', categoryId: cat('REACTIFS').id, amount: '10' });
check('Sens incohérent avec la rubrique → refusé', wrongDir.status === 422, wrongDir.body);
const noSession = await op(comptable, { direction: 'OUT', categoryId: cat('REACTIFS').id, amount: '10' });
check('Espèces sans session (comptable) → refusé', noSession.status === 422 && JSON.stringify(noSession.body).includes('NO_OPEN_CASH_SESSION'), noSession.body);
const sameAcc = await op(comptable, { direction: 'OUT', categoryId: cat('VERS_BANQUE').id, amount: '10', method: 'BANK_TRANSFER', reference: 'X' });
check('Versement en banque payé par virement (même compte) → refusé', sameAcc.status === 422 && JSON.stringify(sameAcc.body).includes('SAME_ACCOUNT'), sameAcc.body);

const key = randomUUID();
const dep = await call('POST', '/finance/cash-operations', {
  token: caisse,
  body: { requestKey: key, direction: 'OUT', categoryId: cat('REACTIFS').id, amount: '5000', method: 'CASH', counterparty: 'Pharmacie centrale', description: 'Réactifs NFS', documentRef: `FAC-F-${RUN}` },
});
check('Dépense espèces CDF → 201, OPC-AAAA-NNNNNN', dep.status === 201 && /^OPC-\d{4}-\d{6}$/.test(dep.body.number) && dep.body.cashSessionNumber, dep.body);
const depBis = await call('POST', '/finance/cash-operations', {
  token: caisse,
  body: { requestKey: key, direction: 'OUT', categoryId: cat('REACTIFS').id, amount: '5000', method: 'CASH', counterparty: 'Pharmacie centrale', description: 'Réactifs NFS', documentRef: `FAC-F-${RUN}` },
});
check('Double envoi → même opération', depBis.status === 201 && depBis.body.id === dep.body.id, depBis.body);
const depUsd = await op(caisse, { direction: 'OUT', categoryId: cat('CARBURANT').id, amount: '2', currency: 'USD', counterparty: 'Station', description: 'Carburant groupe' });
check('Dépense en USD (2 USD → 5 600 CDF)', depUsd.status === 201 && depUsd.body.amount === '5600.00', depUsd.body);
const apport = await op(caisse, { direction: 'IN', categoryId: cat('APPORT').id, amount: '3000', counterparty: 'Promoteur', description: 'Apport de trésorerie' });
check('Recette diverse (apport) en espèces', apport.status === 201, apport.body);
const vers = await op(caisse, { direction: 'OUT', categoryId: cat('VERS_BANQUE').id, amount: '1000', counterparty: 'Banque', description: 'Versement du jour', reference: 'BORD-1' });
check('Versement en banque depuis la caisse', vers.status === 201, vers.body);
const bankFee = await call('POST', '/finance/cash-operations', {
  token: comptable,
  body: { requestKey: randomUUID(), direction: 'OUT', categoryId: cat('FRAIS_BQ').id, amount: '250', method: 'BANK_TRANSFER', reference: `RELEVE-${RUN}`, counterparty: 'Banque', description: 'Frais de tenue de compte' },
});
check('Frais bancaires par virement (comptable, sans session)', bankFee.status === 201 && bankFee.body.cashSessionNumber === null, bankFee.body);

const session = (await call('GET', '/cash-sessions/current', { token: caisse })).body;
check('Espèces attendues : 20 000 − 5 000 + 3 000 − 1 000 = 17 000 CDF ; 10 − 2 = 8 USD', session.expectedCash === '17000.00' && session.expectedCashSecondary === '8.00', [session.expectedCash, session.expectedCashSecondary]);

const cancelDenied = await call('POST', `/finance/cash-operations/${apport.body.id}/cancel`, { token: caisse, body: { reason: 'Test refus' } });
check('Annulation refusée à la caisse → 403', cancelDenied.status === 403, cancelDenied.body);
const cancelled = await call('POST', `/finance/cash-operations/${apport.body.id}/cancel`, { token: admin, body: { reason: 'Saisie en double (test)' } });
check('Annulation (admin) → CANCELLED', cancelled.status === 200 && cancelled.body.status === 'CANCELLED', cancelled.body);
const receipt = await call('GET', `/finance/cash-operations/${dep.body.id}/receipt`, { token: caisse });
check('Bon de caisse avec n° d’écriture', receipt.status === 200 && /^CA-\d{4}-\d{6}$/.test(receipt.body.entryNumber), receipt.body);

// Encaissement d'une facture → écriture
const syl = ['ka', 'mbu', 'lu', 'tshi', 'ngo', 'mwa', 'ba', 'ki', 'se', 'zo'];
const word = () => { const w = Array.from({ length: 4 }, () => syl[Math.floor(Math.random() * syl.length)]).join(''); return w[0].toUpperCase() + w.slice(1); };
const patient = (await call('POST', '/patients', { token: reception, body: { lastName: word(), firstName: word(), sex: 'FEMALE', birthDate: `19${50 + Math.floor(Math.random() * 49)}-0${1 + Math.floor(Math.random() * 9)}-1${Math.floor(Math.random() * 9)}` } })).body;
const exam = (await call('GET', '/catalog/exams?pageSize=100', { token: reception })).body.items.find((e) => Number(e.price) > 0);
const order = (await call('POST', '/orders', { token: reception, body: { patientId: patient.id, examIds: [exam.id] } })).body;
const due = cents(order.invoice.patientAmount);
const payUsd = Math.ceil(due / 280000) * 100; // assez d'USD pour couvrir, monnaie rendue en CDF
const pay = await call('POST', `/invoices/${order.invoice.id}/payments`, { token: caisse, body: { amount: (payUsd / 100).toFixed(2), currency: 'USD', method: 'CASH' } });
check('Paiement en USD avec monnaie rendue en CDF', pay.status === 201, pay.body);
const entries = (await call('GET', `/finance/entries?q=${encodeURIComponent(pay.body.invoice.payments.at(-1).number)}`, { token: comptable })).body;
const payEntry = entries.items?.find((e) => e.sourceType === 'PAYMENT');
check(
  'Écriture d’encaissement : D 5712 (en USD) / C 5711 monnaie rendue / C 7061',
  payEntry && payEntry.lines.some((l) => l.account.number === '5712' && l.currency === 'USD') && payEntry.lines.some((l) => l.account.number === '7061' && cents(l.credit) === due),
  payEntry,
);

// Écritures manuelles
const unbalanced = await call('POST', '/finance/entries', {
  token: comptable,
  body: { journalCode: 'OD', entryDate: today, label: 'Test déséquilibré', lines: [{ accountId: acc('661').id, debit: '100', credit: '' }, { accountId: acc('421').id, debit: '', credit: '90' }] },
});
check('Écriture déséquilibrée → 400', unbalanced.status === 400, unbalanced.body);
const salary = await call('POST', '/finance/entries', {
  token: comptable,
  body: {
    journalCode: 'OD',
    entryDate: today,
    label: `Salaires du mois ${RUN}`,
    reference: `PAIE-${RUN}`,
    lines: [
      { accountId: acc('661').id, debit: '100000', credit: '' },
      { accountId: acc('421').id, debit: '', credit: '100000' },
    ],
  },
});
check('Écriture manuelle OD (salaires) → OD-AAAA-NNNNNN', salary.status === 201 && /^OD-\d{4}-\d{6}$/.test(salary.body.number), salary.body);
const future = await call('POST', '/finance/entries', {
  token: comptable,
  body: { journalCode: 'OD', entryDate: '2099-01-01', label: 'Futur', lines: [{ accountId: acc('661').id, debit: '1', credit: '' }, { accountId: acc('421').id, debit: '', credit: '1' }] },
});
check('Écriture datée dans le futur → refusée', future.status === 422, future.body);
const rev = await call('POST', `/finance/entries/${salary.body.id}/reverse`, { token: comptable, body: { reason: 'Erreur de montant (test)' } });
check('Contre-passation d’une écriture manuelle', rev.status === 201 && rev.body.reversalOf?.id === salary.body.id, rev.body);
const rev2 = await call('POST', `/finance/entries/${salary.body.id}/reverse`, { token: comptable, body: { reason: 'Deuxième fois (test)' } });
check('Double contre-passation → refusée', rev2.status === 422, rev2.body);
const autoRev = await call('POST', `/finance/entries/${payEntry.id}/reverse`, { token: comptable, body: { reason: 'Écriture automatique (test)' } });
check('Contre-passation directe d’une écriture automatique → refusée', autoRev.status === 422 && JSON.stringify(autoRev.body).includes('AUTOMATIC_ENTRY'), autoRev.body);

// Périodes
const curMonth = today.slice(0, 7);
const closeCurrent = await call('POST', `/finance/periods/${curMonth}/close`, { token: comptable, body: {} });
check('Clôture du mois en cours → refusée', closeCurrent.status === 422, closeCurrent.body);
const status = await call('GET', '/finance/status', { token: comptable });
check('État : aucun document en attente de comptabilisation', status.status === 200 && Object.values(status.body.unposted).every((n) => n === 0), status.body);

// Rapports
const codes = ['cash-journal', 'financial-report', 'general-journal', 'general-ledger', 'trial-balance', 'income-statement', 'balance-sheet'];
for (const code of codes) {
  const r = await call('GET', `/finance/reports/${code}?${q}`, { token: comptable });
  const failed = (r.body?.checks ?? []).filter((c) => !c.ok);
  check(`Rapport ${code} → 200, contrôles OK`, r.status === 200 && r.body.sections.length > 0 && failed.length === 0, failed.length ? failed : r.body?.message);
}
const cj = (await call('GET', `/finance/reports/cash-journal?${q}`, { token: caisse })).body;
check('Journal de caisse accessible à la caisse', cj?.code === 'cash-journal', cj?.message);
const cjUsd = (await call('GET', `/finance/reports/cash-journal?${q}&currency=USD`, { token: caisse })).body;
check('Journal de caisse USD en dollars', cjUsd?.currency === 'USD' && cjUsd.sections[0].rows.length > 2, cjUsd?.kpis);
// Mêmes rapports présentés dans l'autre devise
const usd = {};
for (const code of codes.slice(1)) {
  const r = await call('GET', `/finance/reports/${code}?${q}&currency=USD`, { token: comptable });
  const failed = (r.body?.checks ?? []).filter((c) => !c.ok);
  usd[code] = r.body;
  check(`Rapport ${code} en USD → 200, contrôles OK`, r.status === 200 && r.body.currency === 'USD' && failed.length === 0, failed.length ? failed : r.body?.message);
}
const cashUsd = cjUsd?.kpis?.at(-1)?.value;
const inTreasury = usd['financial-report'].sections.find((x) => x.title?.startsWith('Trésorerie')).rows.find((r) => r.cells.account === '5712');
const inSheet = usd['balance-sheet'].sections[0].rows.find((r) => r.cells.account === '5712');
check('Caisse USD identique : journal de caisse, rapport financier, bilan', [inTreasury, inSheet].every((r) => (r?.cells.amount ?? '0.00') === cashUsd), [cashUsd, inTreasury, inSheet]);
const badCurrency = await call('GET', `/finance/reports/balance-sheet?${q}&currency=EUR`, { token: comptable });
check('Devise non gérée → 422', badCurrency.status === 422, badCurrency.body);
const tbDenied = await call('GET', `/finance/reports/trial-balance?${q}`, { token: caisse });
check('Balance générale refusée à la caisse → 403', tbDenied.status === 403, tbDenied.body);
const xlsx = await call('GET', `/finance/reports/trial-balance/xlsx?${q}`, { token: comptable, raw: true });
check('Export Excel (.xlsx)', xlsx.status === 200 && xlsx.headers.get('content-type')?.includes('spreadsheetml') && xlsx.bytes > 4000, [xlsx.status, xlsx.bytes]);
const tb = (await call('GET', `/finance/reports/trial-balance?from=2000-01-01&to=${today}`, { token: comptable })).body;
const total = tb.sections[0].rows.at(-1).cells;
check('Balance tous temps : soldes débiteurs = créditeurs', total.closeD === total.closeC, total);
const bs = (await call('GET', `/finance/reports/balance-sheet?from=${today}&to=${today}`, { token: comptable })).body;
check('Bilan : actif = passif', bs.checks.every((c) => c.ok), bs.checks);

// Clôture de caisse : l'écart est comptabilisé
const cur = (await call('GET', '/cash-sessions/current', { token: caisse })).body;
const close = await call('POST', '/cash-sessions/current/close', {
  token: caisse,
  body: { countedCash: (Number(cur.expectedCash) - 500).toFixed(2), countedCashSecondary: cur.expectedCashSecondary, note: 'Manquant de 500 (test)' },
});
check('Clôture avec manquant de 500 CDF', close.status === 200 && close.body.difference === '-500.00', close.body);
const closeEntry = (await call('GET', `/finance/entries?q=${encodeURIComponent(cur.number)}`, { token: comptable })).body.items.find((e) => e.sourceType === 'SESSION_CLOSE');
check('Écart comptabilisé : D 658 / C 5711 pour 500', closeEntry && closeEntry.lines.some((l) => l.account.number === '658' && l.debit === '500.00'), closeEntry);
const late = await call('POST', `/finance/cash-operations/${dep.body.id}/cancel`, { token: admin, body: { reason: 'Après clôture (test)' } });
check('Annulation après clôture de la session → refusée', late.status === 422, late.body);

await call('PUT', '/settings/lab', { token: admin, body: settingsRest });
console.log(failures === 0 ? '\nTous les contrôles sont passés.' : `\n${failures} contrôle(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
