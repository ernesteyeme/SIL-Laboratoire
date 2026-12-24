// Test de fumée « Collaboration médecin » (rétrocessions aux prescripteurs).
// Base de TEST uniquement, avec le catalogue de démarrage (pnpm db:seed:catalog). Jamais en production.
// Usage : node --env-file=.env scripts/smoke-test-commissions.mjs [http://localhost:3000/api]
// Le compte admin doit avoir son mot de passe définitif (SMOKE_ADMIN_PASSWORD, défaut NouveauAdmin#2026),
// ou être encore au mot de passe du seed (il est alors changé).
// Attention : active la caisse bi-devise et saisit le taux du jour (paramètres rétablis à la fin).
import { randomUUID } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
const SEED_USERNAME = process.env.SEED_ADMIN_USERNAME ?? 'admin';
const RUN = Date.now().toString(36).slice(-5);
let failures = 0;
const check = (label, cond, extra) => {
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 700) : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cents = (s) => Math.round(Number(s) * 100);
const pct10 = (c) => Math.round(c / 10); // 10 % arrondi au centime (montants entiers ici)

async function call(method, path, { token, body } = {}) {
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
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
}

async function login(username, password) {
  const r = await call('POST', '/auth/login', { body: { username, password } });
  if (r.status !== 200) return null;
  return r.body;
}

async function adminToken() {
  const ok = await login(SEED_USERNAME, ADMIN_PASSWORD);
  if (ok) return ok.accessToken;
  const seedPw = process.env.SEED_ADMIN_PASSWORD;
  const first = await login(SEED_USERNAME, seedPw);
  if (!first) throw new Error('Connexion admin impossible');
  const cp = await call('POST', '/auth/change-password', {
    token: first.accessToken,
    body: { currentPassword: seedPw, newPassword: ADMIN_PASSWORD, confirmPassword: ADMIN_PASSWORD },
  });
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

const syl = ['ka', 'mbu', 'lu', 'tshi', 'ngo', 'mwa', 'ba', 'ki', 'se', 'zo'];
const word = () => { const w = Array.from({ length: 4 }, () => syl[Math.floor(Math.random() * syl.length)]).join(''); return w[0].toUpperCase() + w.slice(1); };

const admin = await adminToken();
const reception = await createStaff(admin, `recc.${RUN}`, ['RECEPTION']);
const caisse = await createStaff(admin, `caic.${RUN}`, ['CAISSE']);
const comptable = await createStaff(admin, `comc.${RUN}`, ['COMPTABLE']);

// Caisse bi-devise CDF/USD, taux du jour
const settings0 = (await call('GET', '/settings/lab', { token: admin })).body;
const { updatedAt: _u, secondaryCurrency: _s, hasLogo: _l, ...settingsRest } = settings0;
await call('PUT', '/settings/lab', { token: admin, body: { ...settingsRest, currency: 'CDF', secondaryCurrencyEnabled: true, requirePaymentBeforeCollection: false } });
await call('PUT', '/exchange-rates/today', { token: comptable, body: { cdfPerUsd: '2800' } });

// Taux par défaut 10 %
const rate0 = await call('PUT', '/prescriber-commissions/default-rate', { token: comptable, body: { percent: '10' } });
check('Taux par défaut paramétrable (comptable) → 10.00', rate0.status === 200 && rate0.body.percent === '10.00', rate0.body);
const rateDenied = await call('PUT', '/prescriber-commissions/default-rate', { token: caisse, body: { percent: '50' } });
check('Taux par défaut : refusé à la caisse → 403', rateDenied.status === 403, rateDenied.body);

const patient = (await call('POST', '/patients', { token: reception, body: { lastName: word(), firstName: word(), sex: 'MALE', birthDate: '1980-01-01' } })).body;
const drA = (await call('POST', '/prescribers', { token: reception, body: { title: 'Dr', lastName: `A${word()}`, facility: 'CS Test' } })).body;
const drB = (await call('POST', '/prescribers', { token: reception, body: { title: 'Dr', lastName: `B${word()}`, facility: 'CS Test' } })).body;
const drC = (await call('POST', '/prescribers', { token: reception, body: { title: 'Dr', lastName: `C${word()}`, facility: 'CS Test' } })).body;
// Jamais automatique : accordée ici aux Dr A et B (taux par défaut), pas au Dr C
for (const dr of [drA, drB]) {
  const granted = await call('PUT', `/prescriber-commissions/prescribers/${dr.id}/rate`, { token: comptable, body: { enabled: true, percent: null } });
  check('Rétrocession accordée au taux par défaut', granted.status === 200 && granted.body.enabled === true && granted.body.percent === null, granted.body);
}
const exams = (await call('GET', '/catalog/exams?pageSize=100', { token: reception })).body.items.filter((e) => e.isActive !== false && Number(e.price) > 0);
const [e1, e2, e3] = exams;

const order = async (prescriberId, examList) =>
  (await call('POST', '/orders', { token: reception, body: { patientId: patient.id, prescriberId, examIds: examList.map((e) => e.id) } })).body;

const oA1 = await order(drA.id, [e1, e2]); // 2 examens
const oA2 = await order(drA.id, [e3]); // 1 examen, payé partiellement
const oA3 = await order(drA.id, [e1]); // impayé : n'entre pas dans le calcul
const oB1 = await order(drB.id, [e2]);
const oN = await order(null, [e1]); // sans prescripteur : compte dans les recettes du labo seulement
check('Demandes et factures créées', [oA1, oA2, oA3, oB1, oN].every((o) => o?.invoice?.id), oA1);

const opened = await call('POST', '/cash-sessions/open', { token: caisse, body: { openingFloat: '100000', openingFloatSecondary: '50' } });
check('Ouverture de caisse', opened.status === 201, opened.body);

const pay = (o, amount, method = 'CASH', extra = {}) =>
  call('POST', `/invoices/${o.invoice.id}/payments`, { token: caisse, body: { amount: String(amount), method, ...extra } });

const a1Due = cents(oA1.invoice.patientAmount);
const a1Half = Math.floor(a1Due / 200) * 100; // moitié arrondie à l'unité
const p1 = await pay(oA1, a1Half / 100);
const p2 = await pay(oA1, (a1Due - a1Half) / 100, 'MOBILE_MONEY', { reference: `MM${RUN}` });
check('Facture A1 réglée en deux paiements (partiel puis solde)', p1.status === 201 && p2.status === 201 && p2.body.invoice.status === 'PAID', p2.body);

const a2Part = Math.floor(cents(oA2.invoice.patientAmount) / 300) * 100;
const p3 = await pay(oA2, a2Part / 100);
check('Facture A2 partiellement payée', p3.status === 201 && p3.body.invoice.status === 'PARTIALLY_PAID', p3.body);

// Paiement annulé : exclu
const pBad = await pay(oB1, 100);
const cancelBad = await call('POST', `/payments/${pBad.body.paymentId}/cancel`, { token: admin, body: { reason: 'Erreur de saisie test' } });
check('Paiement annulé (admin)', cancelBad.status === 200, cancelBad.body);
const b1Due = cents(oB1.invoice.patientAmount);
const p4 = await pay(oB1, b1Due / 100);
const p5 = await pay(oN, cents(oN.invoice.patientAmount) / 100);
check('Factures B1 et sans prescripteur réglées', p4.status === 201 && p5.status === 201, [p4.body, p5.body]);

const oC1 = await order(drC.id, [e1]);
const p6 = await pay(oC1, cents(oC1.invoice.patientAmount) / 100);
check('Facture du Dr C réglée', p6.status === 201, p6.body);

const today = new Date().toLocaleDateString('en-CA', { timeZone: settings0.timezone });
const q = `from=${today}&to=${today}`;
const sum1 = await call('GET', `/prescriber-commissions/summary?${q}`, { token: comptable });
const rowA = sum1.body?.rows?.find((r) => r.prescriber.id === drA.id);
const rowB = sum1.body?.rows?.find((r) => r.prescriber.id === drB.id);
const collectedA = a1Due + a2Part;
check('Récapitulatif (comptable) → 200', sum1.status === 200, sum1.body);
check('Dr A : encaissé = paiements réels (partiels inclus, impayés exclus)', rowA && cents(rowA.collected) === collectedA, rowA);
check('Dr A : 3 examens encaissés (A1 ×2 + A2 ×1), 2 factures', rowA?.examCount === 3 && rowA?.invoiceCount === 2, rowA);
check('Dr A : rétrocession = 10 % de chaque paiement', rowA && cents(rowA.commissionDue) === pct10(a1Half) + pct10(a1Due - a1Half) + pct10(a2Part), rowA);
check('Dr B : paiement annulé exclu', rowB && cents(rowB.collected) === b1Due && cents(rowB.commissionDue) === pct10(b1Due), rowB);
const rowC = sum1.body?.rows?.find((r) => r.prescriber.id === drC.id);
check('Dr C (non accordée) : encaissé, aucune rétrocession', rowC && cents(rowC.collected) > 0 && cents(rowC.commissionDue) === 0 && rowC.enabled === false, rowC);
const labTotal = collectedA + b1Due + cents(oN.invoice.patientAmount);
check('Recettes du labo incluent la demande sans prescripteur', sum1.body && cents(sum1.body.labCollected) >= labTotal, sum1.body?.labCollected);
const expectedShare = Math.round((collectedA * 10000) / cents(sum1.body.labCollected)) / 100;
check('Part de Dr A dans les recettes', rowA && Math.abs(Number(rowA.sharePercent) - expectedShare) < 0.011, [rowA?.sharePercent, expectedShare]);
check('Taux courant affiché 10.00 (défaut)', rowA?.currentPercent === '10.00' && rowA?.hasCustomPercent === false, rowA);

const qualite = await createStaff(admin, `quac.${RUN}`, ['QUALITE']);
const denied = await call('GET', `/prescriber-commissions/summary?${q}`, { token: qualite });
check('Récapitulatif refusé à la qualité → 403', denied.status === 403, denied.body);
const grantDenied = await call('PUT', `/prescriber-commissions/prescribers/${drC.id}/rate`, { token: caisse, body: { enabled: true, percent: null } });
check('Accorder une rétrocession : refusé à la caisse → 403', grantDenied.status === 403, grantDenied.body);
const listOf = async (token) => (await call('GET', `/prescribers?q=${drC.lastName}`, { token })).body.items[0];
check('Liste des prescripteurs : rétrocession visible à la réception (« Non »)', (await listOf(reception)).commission?.enabled === false);
check('Liste des prescripteurs : rétrocession masquée à la caisse', !('commission' in (await listOf(caisse))));

// --- Versements ---------------------------------------------------------------------------
const dueA = cents(rowA.commissionDue);
const payout = (token, body) =>
  call('POST', '/prescriber-commissions/payouts', {
    token,
    body: { requestKey: randomUUID(), prescriberId: drA.id, periodStart: today, periodEnd: today, method: 'CASH', ...body },
  });

const over = await payout(caisse, { amount: ((dueA + 100) / 100).toFixed(2) });
check('Versement supérieur au dû → 422 PAYOUT_EXCEEDS_BALANCE', over.status === 422 && JSON.stringify(over.body).includes('PAYOUT_EXCEEDS_BALANCE'), over.body);

const noSession = await payout(comptable, { amount: '10' });
check('Espèces sans session de caisse (comptable) → refusé', noSession.status === 422 && JSON.stringify(noSession.body).includes('NO_OPEN_CASH_SESSION'), noSession.body);

const noRef = await payout(comptable, { amount: '10', method: 'BANK_TRANSFER' });
check('Virement sans référence → 400', noRef.status === 400, noRef.body);

const firstPart = Math.floor(dueA / 200) * 100; // la moitié, arrondie à l'unité (centimes)
const key = randomUUID();
const v1 = await call('POST', '/prescriber-commissions/payouts', {
  token: caisse,
  body: { requestKey: key, prescriberId: drA.id, periodStart: today, periodEnd: today, method: 'CASH', amount: (firstPart / 100).toFixed(2), note: 'Acompte' },
});
check('Versement espèces CDF → 201, numéro RET-AAAA-NNNNNN', v1.status === 201 && /^RET-\d{4}-\d{6}$/.test(v1.body.number) && v1.body.cashSessionNumber, v1.body);
const v1bis = await call('POST', '/prescriber-commissions/payouts', {
  token: caisse,
  body: { requestKey: key, prescriberId: drA.id, periodStart: today, periodEnd: today, method: 'CASH', amount: (firstPart / 100).toFixed(2), note: 'Acompte' },
});
check('Double envoi (même clé) → même versement, pas de doublon', v1bis.status === 201 && v1bis.body.id === v1.body.id, v1bis.body);

// USD : 1 USD = 2800 CDF → 0,10 USD = 280 CDF
const v2 = await payout(caisse, { amount: '0.10', currency: 'USD' });
check('Versement en USD converti au taux du jour (0,10 USD → 280 CDF imputés)', v2.status === 201 && v2.body.amount === '280.00' && v2.body.exchangeRate === '2800.0000', v2.body);

const sum2 = (await call('GET', `/prescriber-commissions/summary?${q}`, { token: caisse })).body;
const rowA2 = sum2.rows.find((r) => r.prescriber.id === drA.id);
const paidSoFar = firstPart + (v2.status === 201 ? 28000 : 0);
check('Dr A : déjà versé et reste à payer à jour', cents(rowA2.paid) === paidSoFar && cents(rowA2.balance) === dueA - paidSoFar, rowA2);
const outstanding = (await call('GET', `/prescriber-commissions/summary?${q}&status=outstanding`, { token: caisse })).body;
check('Filtre « Reste à payer » inclut Dr A', outstanding.rows.some((r) => r.prescriber.id === drA.id), outstanding.rows);

const session = (await call('GET', '/cash-sessions/current', { token: caisse })).body;
check('Session de caisse : versements en espèces déduits des espèces attendues', session.prescriberPayouts.length === 2, session.prescriberPayouts);

const rest = dueA - paidSoFar;
if (rest > 0) {
  const v3 = await call('POST', '/prescriber-commissions/payouts', {
    token: comptable,
    body: { requestKey: randomUUID(), prescriberId: drA.id, periodStart: today, periodEnd: today, method: 'BANK_TRANSFER', reference: `VIR${RUN}`, amount: (rest / 100).toFixed(2) },
  });
  check('Solde réglé par virement (comptable, sans session)', v3.status === 201 && v3.body.cashSessionNumber === null, v3.body);
}
const settled = (await call('GET', `/prescriber-commissions/summary?${q}&status=settled`, { token: caisse })).body;
check('Filtre « Soldé » inclut Dr A (reste = 0)', settled.rows.some((r) => r.prescriber.id === drA.id && r.balance === '0.00'), settled.rows);

const again = await payout(caisse, { amount: '1' });
check('Plus rien à verser → refusé', again.status === 422, again.body);

// Annulation
const cancelDenied = await call('POST', `/prescriber-commissions/payouts/${v1.body.id}/cancel`, { token: caisse, body: { reason: 'Test refus caisse' } });
check('Annulation refusée à la caisse → 403', cancelDenied.status === 403, cancelDenied.body);
const cancelled = await call('POST', `/prescriber-commissions/payouts/${v1.body.id}/cancel`, { token: admin, body: { reason: 'Erreur de montant (test)' } });
check('Annulation (admin) → CANCELLED, tracée', cancelled.status === 200 && cancelled.body.status === 'CANCELLED' && cancelled.body.cancellationReason, cancelled.body);
const cancelledTwice = await call('POST', `/prescriber-commissions/payouts/${v1.body.id}/cancel`, { token: admin, body: { reason: 'Deuxième annulation' } });
check('Double annulation → refusée', cancelledTwice.status === 422, cancelledTwice.body);
const sum3 = (await call('GET', `/prescriber-commissions/summary?${q}`, { token: caisse })).body;
const rowA3 = sum3.rows.find((r) => r.prescriber.id === drA.id);
check('Après annulation, le montant redevient dû', cents(rowA3.balance) === firstPart, rowA3);

// Relevé, reçu, historique
const st = await call('GET', `/prescriber-commissions/prescribers/${drA.id}/statement?${q}`, { token: comptable });
check('Relevé : 3 encaissements et les versements de la période', st.status === 200 && st.body.lines.length === 3 && st.body.payouts.length >= 3, st.body);
const rc = await call('GET', `/prescriber-commissions/payouts/${v2.body.id}/receipt`, { token: caisse });
check('Reçu de rétrocession → 200', rc.status === 200 && rc.body.payout.number === v2.body.number && rc.body.lab.name, rc.body);
const hist = await call('GET', `/prescriber-commissions/payouts?prescriberId=${drA.id}`, { token: comptable });
check('Historique des versements (annulés compris)', hist.status === 200 && hist.body.total >= 3 && hist.body.items.some((p) => p.status === 'CANCELLED'), hist.body);

// Taux propre : s'applique aux paiements futurs uniquement
const rB = await call('PUT', `/prescriber-commissions/prescribers/${drB.id}/rate`, { token: admin, body: { percent: '15' } });
check('Taux propre Dr B = 15 %', rB.status === 200 && rB.body.percent === '15.00', rB.body);
const oB2 = await order(drB.id, [e1]);
const b2Due = cents(oB2.invoice.patientAmount);
await pay(oB2, b2Due / 100);
const sum4 = (await call('GET', `/prescriber-commissions/summary?${q}`, { token: caisse })).body;
const rowB4 = sum4.rows.find((r) => r.prescriber.id === drB.id);
check('Dr B : ancien paiement à 10 %, nouveau à 15 % (taux figé)', cents(rowB4.commissionDue) === pct10(b1Due) + Math.round((b2Due * 15) / 100), rowB4);
check('Dr B : taux courant 15.00 (propre)', rowB4.currentPercent === '15.00' && rowB4.hasCustomPercent === true, rowB4);
await call('PUT', `/prescriber-commissions/prescribers/${drB.id}/rate`, { token: admin, body: { percent: null } });

// Piste d'audit
const audit = await call('GET', `/audit?entity=PrescriberPayout&pageSize=50`, { token: admin });
check('Piste d’audit : création et annulation des versements', audit.status === 200 && audit.body.items.some((a) => a.action === 'DELETE') && audit.body.items.some((a) => a.action === 'CREATE'), audit.body?.items?.length);

// Clôture : espèces attendues = fond + encaissements − rétrocessions espèces
const cur = (await call('GET', '/cash-sessions/current', { token: caisse })).body;
const close = await call('POST', '/cash-sessions/current/close', {
  token: caisse,
  body: { countedCash: cur.expectedCash, countedCashSecondary: cur.expectedCashSecondary },
});
check('Clôture sans écart avec les versements déduits', close.status === 200 && close.body.difference === '0.00' && close.body.differenceSecondary === '0.00', close.body);
const lateCancel = await call('POST', `/prescriber-commissions/payouts/${v2.body.id}/cancel`, { token: admin, body: { reason: 'Après clôture (test)' } });
check('Annulation d’un versement espèces après clôture → refusée', lateCancel.status === 422 && JSON.stringify(lateCancel.body).includes('CASH_SESSION_CLOSED'), lateCancel.body);

await call('PUT', '/settings/lab', { token: admin, body: settingsRest });
console.log(failures === 0 ? '\nTous les contrôles sont passés.' : `\n${failures} contrôle(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
