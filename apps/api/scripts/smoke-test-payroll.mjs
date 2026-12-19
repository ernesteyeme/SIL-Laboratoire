// Test de fumée « Paie et primes » : agents, brouillon, CDF et USD, clôture verrouillée, droits, audit, exports.
// Base de TEST uniquement, sans paie déjà clôturée pour le mois en cours. Jamais en production.
// Usage : node --env-file=.env scripts/smoke-test-payroll.mjs [http://localhost:3000/api]
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

// « pg » est une dépendance de l'adaptateur Prisma, pas de l'API elle-même.
const require = createRequire(import.meta.url);
const pg = createRequire(require.resolve('@prisma/adapter-pg'))('pg');

const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
const SEED_USERNAME = process.env.SEED_ADMIN_USERNAME ?? 'admin';
const RUN = Date.now().toString(36).slice(-5);
let failures = 0;
let total = 0;
const check = (label, cond, extra) => {
  total++;
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 600) : ''}`);
  if (!cond) failures++;
};
const rule = (r, code) => r.status === 422 && r.body?.details?.rule === code;

async function call(method, path, { token, body, raw } = {}) {
  for (let attempt = 0; ; attempt++) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (res.status === 429 && attempt < 2) {
      console.log('  … limite de débit atteinte, pause de 61 s');
      await new Promise((r) => setTimeout(r, 61_000));
      continue;
    }
    if (raw) return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
}
const login = async (username, password) => {
  const r = await call('POST', '/auth/login', { body: { username, password } });
  return r.status === 200 ? r.body : null;
};
async function adminToken() {
  const ok = await login(SEED_USERNAME, ADMIN_PASSWORD);
  if (ok) return ok.accessToken;
  const seedPw = process.env.SEED_ADMIN_PASSWORD;
  const first = await login(SEED_USERNAME, seedPw);
  if (!first) throw new Error('Connexion admin impossible');
  return (await call('POST', '/auth/change-password', { token: first.accessToken, body: { currentPassword: seedPw, newPassword: ADMIN_PASSWORD, confirmPassword: ADMIN_PASSWORD } })).body.accessToken;
}
async function createStaff(admin, username, roles) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const c = await call('POST', '/users', { token: admin, body: { username, fullName: `Test ${username}`, roles, sectionIds: [], temporaryPassword: temp } });
  if (c.status !== 201) throw new Error(`Création ${username} : ${JSON.stringify(c.body)}`);
  const t = (await login(username, temp)).accessToken;
  const token = (await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } })).body.accessToken;
  return { id: c.body.id, token };
}

const admin = await adminToken();
const direction = await createStaff(admin, `dir.${RUN}`, ['DIRECTION']);
const comptable = await createStaff(admin, `cptp.${RUN}`, ['COMPTABLE']);
const caisse = await createStaff(admin, `caip.${RUN}`, ['CAISSE']);
const qualite = await createStaff(admin, `qual.${RUN}`, ['QUALITE']);
const T = direction.token;
const C = comptable.token;

// Droits
check('Caisse → 403', (await call('GET', '/payroll/agents', { token: caisse.token })).status === 403);
check('Sans connexion → 401', (await call('GET', '/payroll/periods')).status === 401);
check('Direction et comptable → 200', (await call('GET', '/payroll/agents', { token: T })).status === 200 && (await call('GET', '/payroll/periods', { token: C })).status === 200);
check('Direction : pas d’accès aux patients', (await call('GET', '/patients', { token: T })).status === 403);

const ov = (await call('GET', '/payroll/periods', { token: C })).body;
const month = ov.currentPeriod;
const shift = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const prev = shift(month, -1);
const next = shift(month, 1);
if (ov.periods.length > 0) throw new Error('Base de test avec une paie existante : repartez d’une base vierge.');

// Agents : matricule et pourcentage
const mk = (fullName, bonusPercent, extra = {}) => call('POST', '/payroll/agents', { token: C, body: { fullName, jobTitle: 'Test', hiredOn: '2020-01-01', bonusPercent, ...extra } });
const a1 = await mk('Agent Un', '33.33', { matricule: `PNLS 01/${RUN}`, userId: comptable.id });
const a2 = await mk('Agent Deux', '33,33');
const a3 = await mk('Agent Trois', '33.34', { matricule: '' });
check('Matricule saisi conservé', a1.status === 201 && a1.body.matricule === `PNLS 01/${RUN}` && a1.body.user, a1.body);
check('Matricule vide → automatique AG-NNNN', [a2, a3].every((a) => a.status === 201 && /^AG-\d{4}$/.test(a.body.matricule)), a2.body);
check('Matricule en double → 409 (casse ignorée)', (await mk('Autre', '0', { matricule: `pnls 01/${RUN}` })).status === 409);
check('Compte déjà relié → 409', (await mk('Autre', '0', { userId: comptable.id })).status === 409);
check('Pourcentage > 100 → 400', (await mk('Autre', '101')).status === 400);
check('Anciens champs (indice) refusés → 400', (await mk('Autre', '1', { payIndex: '200' })).status === 400);
check('Barèmes supprimés → 404', (await call('GET', '/payroll/grades', { token: C })).status === 404 && (await call('GET', '/payroll/point-values', { token: C })).status === 404);
const save = (a, patch) => call('PUT', `/payroll/agents/${a.id}`, { token: T, body: { matricule: a.matricule, fullName: a.fullName, jobTitle: a.jobTitle, userId: a.user?.id ?? null, hiredOn: a.hiredOn, leftOn: a.leftOn, bonusPercent: a.bonusPercent, ...patch } });
const renum = await save(a3.body, { matricule: `M-${RUN}` });
check('Matricule modifiable', renum.status === 200 && renum.body.matricule === `M-${RUN}`, renum.body);
check('Matricule d’un autre agent refusé', (await save(a3.body, { matricule: a2.body.matricule })).status === 409);
check('Matricule vide refusé à la modification', (await save(a3.body, { matricule: '' })).status === 400);

// Brouillon en CDF
check('Mois futur refusé', rule(await call('POST', '/payroll/periods', { token: C, body: { period: next, envelopeCdf: '0' } }), 'PAYROLL_PERIOD_IN_FUTURE'));
check('Enveloppe négative → 400', (await call('POST', '/payroll/periods', { token: C, body: { period: prev, envelopeUsd: '-5' } })).status === 400);
const draft = await call('POST', '/payroll/periods', { token: C, body: { period: prev, envelopeCdf: '1000000', envelopeUsd: '', workingDays: 26 } });
let p = draft.body;
// Bulletin d'un agent, avec les montants de la première devise (ou de la devise demandée) à plat.
const slip = (n, currency) => {
  const s = p.slips.find((x) => x.fullName === n);
  return s && { ...s, ...(currency ? s.amounts.find((a) => a.currency === currency) : s.amounts[0]) };
};
const reload = async () => { p = (await call('GET', `/payroll/periods/${prev}`, { token: C })).body; };
check('Brouillon généré pour 3 agents', draft.status === 201 && p.slips.length === 3 && p.status === 'DRAFT', draft.body);
check('Net = prime seule, sans salaire de base ni autre gain', slip('Agent Un').net === '333300.00' && p.totals[0].base === '0.00' && p.totals[0].otherGain === '0.00' && p.currencies.join() === 'CDF' && p.pointValue === null, slip('Agent Un'));
check('Somme des primes = enveloppe', p.totals[0].bonus === '1000000.00' && slip('Agent Trois').bonus === '333400.00', p.totals);
check('Sans taux : pas d’équivalent', p.netEquivalent === null);
check('Un seul brouillon à la fois', rule(await call('POST', '/payroll/periods', { token: C, body: { period: month, envelopeCdf: '0' } }), 'PAYROLL_DRAFT_OPEN'));

// Avances en CDF et en USD
const advance = (body) => call('POST', '/payroll/advances', { token: C, body: { requestKey: randomUUID(), kind: 'LOAN', firstPeriod: prev, reason: 'Prêt scolaire', ...body } });
const key = randomUUID();
const adv = await advance({ requestKey: key, agentId: a1.body.id, currency: 'CDF', amount: '100000', installment: '60000' });
const advBis = await advance({ requestKey: key, agentId: a1.body.id, currency: 'CDF', amount: '100000', installment: '60000' });
check('Prêt enregistré, double envoi sans doublon', adv.status === 201 && advBis.body.id === adv.body.id && /^AV-/.test(adv.body.number), adv.body);
await reload();
check('Le brouillon reprend la mensualité du prêt', slip('Agent Un').advances === '60000.00' && slip('Agent Un').repayments[0].balanceAfter === '40000.00', slip('Agent Un'));
const advUsd = await advance({ agentId: a3.body.id, currency: 'USD', amount: '50', installment: '20' });
await reload();
check('Prêt en USD sans taux : clôture bloquée', advUsd.status === 201 && advUsd.body.currency === 'USD' && p.blockers.some((b) => b.includes('taux')) && slip('Agent Trois').advances === '0.00', p.blockers);
p = (await call('PUT', `/payroll/periods/${prev}`, { token: C, body: { envelopeCdf: '1000000', cdfPerUsd: '2800', workingDays: 26 } })).body;
check('Taux saisi : 20 USD retenus = 56 000 CDF, solde 30 USD', slip('Agent Trois').advances === '56000.00' && slip('Agent Trois').repayments[0].advanceAmount === '20.00' && slip('Agent Trois').repayments[0].balanceAfter === '30.00' && p.blockers.length === 0, slip('Agent Trois'));
check('Équivalent en dollars', p.equivalentCurrency === 'USD' && slip('Agent Deux').netEquivalent === '119.04', slip('Agent Deux'));

// Saisies du brouillon
const edit = (n, body) => call('PUT', `/payroll/periods/${prev}/slips/${slip(n).id}`, { token: C, body: { absenceDays: '0', ...body } });
check('Sanction sans motif → 400', (await edit('Agent Deux', { sanctionCdf: '5000' })).status === 400);
check('Autre gain refusé → 400', (await edit('Agent Deux', { otherGain: '1', otherGainLabel: 'X' })).status === 400);
p = (await edit('Agent Deux', { absenceDays: '2', sanctionCdf: '5000', sanctionLabel: 'Retard répété' })).body;
// 333 300 × 2 / 26 = 25 638,46
check('Absence 2/26 de la prime et sanction déduites', slip('Agent Deux').absence === '25638.46' && slip('Agent Deux').net === '302661.54', slip('Agent Deux'));
check('Retenue supérieure au solde refusée', rule(await edit('Agent Un', { repayments: [{ advanceId: adv.body.id, amount: '100001' }] }), 'REPAYMENT_ABOVE_BALANCE'));
check('… aussi pour un prêt en USD (140 000 CDF)', rule(await edit('Agent Trois', { repayments: [{ advanceId: advUsd.body.id, amount: '140001' }] }), 'REPAYMENT_ABOVE_BALANCE'));
p = (await edit('Agent Un', { repayments: [{ advanceId: adv.body.id, amount: '10000' }] })).body;
check('Retenue imposée', slip('Agent Un').advances === '10000.00' && slip('Agent Un').repayments[0].isManual, slip('Agent Un'));

// Pourcentage modifié : brouillon recalculé, saisies conservées
const raise = await save(a2.body, { bonusPercent: '40' });
check('Pourcentage modifiable', raise.status === 200 && raise.body.bonusPercent === '40.00', raise.body);
await reload();
check('Brouillon recalculé, absence, sanction et retenue conservées', slip('Agent Deux').bonus === '400000.00' && slip('Agent Deux').absenceDays === '2.0' && slip('Agent Deux').sanction === '5000.00' && slip('Agent Un').advances === '10000.00', slip('Agent Deux'));
check('Total > 100 % signalé comme bloquant', p.blockers.length === 1, p.blockers);
const over = await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: p.fingerprint } });
check('Clôture refusée au-delà de 100 %', rule(over, 'PAYROLL_NOT_READY'), over.body);
await save(a2.body, { bonusPercent: '33.33' });
const history = (await call('GET', `/payroll/agents/${a2.body.id}/scales`, { token: T })).body;
check('Historique des pourcentages : 33,33 → 40 → 33,33', history.map((h) => h.bonusPercent).join() === '33.33,40.00,33.33', history);
await reload();
p = (await edit('Agent Trois', { sanctionCdf: '900000', sanctionLabel: 'Test net négatif' })).body;
check('Net négatif bloquant', Number(slip('Agent Trois').net) < 0 && p.blockers.length === 1, p.blockers);
const oldFingerprint = p.fingerprint;
p = (await edit('Agent Trois', {})).body;
const stale = await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: oldFingerprint } });
check('Clôture d’un brouillon périmé → 409', stale.status === 409, stale.body);
const draftPdf = await call('GET', `/payroll/periods/${prev}/slips/${slip('Agent Un').id}/pdf`, { token: C, raw: true });
check('Bulletin provisoire en PDF', draftPdf.status === 200 && draftPdf.bytes.subarray(0, 4).toString() === '%PDF');

// Clôture
const before = p;
const closed = await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: p.fingerprint } });
p = closed.body;
check('Clôture', closed.status === 200 && p.status === 'CLOSED' && p.totals[0].net === before.totals[0].net && p.closedBy, closed.body);
check('Bulletins numérotés BP-AAAA-NNNNNN', p.slips.every((s) => new RegExp(`^BP-${prev.slice(0, 4)}-\\d{6}$`).test(s.number)), p.slips.map((s) => s.number));
check('Net = primes − retenues', p.totals.every((t) => Math.abs(Number(t.bonus) - Number(t.deductions) - Number(t.net)) < 0.005), p.totals);
check('Modification après clôture refusée', rule(await edit('Agent Un', {}), 'PAYROLL_PERIOD_LOCKED'));
check('Suppression après clôture refusée', rule(await call('POST', `/payroll/periods/${prev}/discard`, { token: admin, body: { reason: 'Test suppression' } }), 'PAYROLL_PERIOD_LOCKED'));
check('Seconde clôture refusée', rule(await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: p.fingerprint } }), 'PAYROLL_PERIOD_LOCKED'));
check('Avance rétroactive refusée', rule(await advance({ agentId: a1.body.id, currency: 'CDF', amount: '10', installment: '10' }), 'PAYROLL_PERIOD_LOCKED'));
const snapshot = JSON.stringify(p);
await save(a1.body, { matricule: `N-${RUN}`, bonusPercent: '60' });
await save(a2.body, { fullName: 'Agent Deux Renommé', leftOn: `${prev}-15` });
check('Matricule, pourcentage et nom modifiés : la paie clôturée reste identique', JSON.stringify((await call('GET', `/payroll/periods/${prev}`, { token: C })).body) === snapshot);

// Mois suivant : dollars seuls, puis les deux devises
p = (await call('POST', '/payroll/periods', { token: C, body: { period: month, envelopeUsd: '1000', cdfPerUsd: '2800' } })).body;
check('Paie en USD seul : 60 % de 1 000, agent parti exclu, nouveau matricule', p.currencies.join() === 'USD' && p.slips.length === 2 && slip('Agent Un').bonus === '600.00' && slip('Agent Un').matricule === `N-${RUN}`, p.slips);
check('Prêt en CDF sans enveloppe en CDF : 60 000 CDF = 21,43 USD, solde 30 000 CDF', slip('Agent Un').advances === '21.43' && slip('Agent Un').repayments[0].advanceAmount === '60000.00' && slip('Agent Un').repayments[0].balanceAfter === '30000.00', slip('Agent Un').repayments);
check('Prêt en USD : 20 retenus, solde 10', slip('Agent Trois').advances === '20.00' && slip('Agent Trois').repayments[0].balanceAfter === '10.00', slip('Agent Trois').repayments);
check('Équivalent en CDF', p.equivalentCurrency === 'CDF' && slip('Agent Un').netEquivalent === '1619996.00', slip('Agent Un'));

const editTwo = (n, body) => call('PUT', `/payroll/periods/${month}/slips/${slip(n).id}`, { token: C, body: { absenceDays: '0', ...body } });
p = (await editTwo('Agent Un', { repayments: [{ advanceId: adv.body.id, amount: '10' }] })).body;
check('Retenue de 10 USD imposée sur le prêt en CDF', slip('Agent Un').advances === '10.00' && slip('Agent Un').repayments[0].advanceAmount === '28000.00', slip('Agent Un').repayments);
const both = await call('PUT', `/payroll/periods/${month}`, { token: C, body: { envelopeCdf: '2000000', envelopeUsd: '1000', cdfPerUsd: '', workingDays: 26 } });
p = both.body;
check('Deux enveloppes dans la même paie', both.status === 200 && [...p.currencies].sort().join() === 'CDF,USD' && p.envelopes.length === 2, both.body);
check('Chaque agent a une prime en CDF et une en USD', slip('Agent Un', 'CDF').bonus === '1200000.00' && slip('Agent Un', 'USD').bonus === '600.00' && slip('Agent Trois', 'CDF').bonus === '666800.00' && slip('Agent Trois', 'USD').bonus === '333.40', p.slips);
check('Chaque prêt est retenu dans sa devise, sans taux ; la retenue imposée en USD est abandonnée', slip('Agent Un', 'CDF').advances === '60000.00' && slip('Agent Un', 'USD').advances === '0.00' && slip('Agent Trois', 'USD').advances === '20.00' && slip('Agent Trois', 'CDF').advances === '0.00' && p.blockers.length === 0, p.slips);
p = (await editTwo('Agent Trois', { absenceDays: '13', sanctionCdf: '1000', sanctionUsd: '5', sanctionLabel: 'Retards' })).body;
check('Absence (13/26) et sanctions sur les deux primes', slip('Agent Trois', 'CDF').net === '332400.00' && slip('Agent Trois', 'USD').net === '141.70', slip('Agent Trois').amounts);
check('Sans taux, pas de total converti', p.netEquivalent === null);
p = (await call('PUT', `/payroll/periods/${month}`, { token: C, body: { envelopeCdf: '2000000', envelopeUsd: '1000', cdfPerUsd: '2800', workingDays: 26 } })).body;
// 332 400 + 141,70 × 2 800 = 729 160
check('Avec taux : total unique en CDF, saisies conservées', p.equivalentCurrency === 'CDF' && slip('Agent Trois').netEquivalent === '729160.00', slip('Agent Trois'));
p = (await editTwo('Agent Trois', { sanctionUsd: '400', sanctionLabel: 'Test' })).body;
check('Net négatif dans une seule devise : bloquant', p.blockers.length === 1 && p.blockers[0].includes('USD'), p.blockers);
for (const path of ['report.pdf', 'slips.pdf', 'report.xlsx']) check(`Export ${path} en deux devises`, (await call('GET', `/payroll/periods/${month}/${path}`, { token: T, raw: true })).status === 200);
check('Avance déjà remboursée en partie : annulation refusée', rule(await call('POST', `/payroll/advances/${adv.body.id}/cancel`, { token: C, body: { reason: 'Test annulation' } }), 'ADVANCE_PARTLY_REPAID'));
check('Suppression d’un brouillon', (await call('POST', `/payroll/periods/${month}/discard`, { token: C, body: { reason: 'Brouillon de test' } })).status === 204);

// Exports
for (const [path, magic] of [['report.pdf', '%PDF'], ['slips.pdf', '%PDF'], ['report.xlsx', 'PK\x03\x04']]) {
  const f = await call('GET', `/payroll/periods/${prev}/${path}`, { token: T, raw: true });
  check(`Export ${path}`, f.status === 200 && f.bytes.subarray(0, 4).toString('latin1') === magic, f.status);
}

// Audit et confidentialité
const log = (await call('GET', '/payroll/audit?pageSize=100', { token: T })).body;
check('Journal de la paie complet', ['PayrollAgent', 'PayrollScale', 'PayrollPeriod', 'PayrollSlip', 'PayrollAdvance'].every((e) => log.items.some((i) => i.entity === e && i.actorUsername)), log.total);
const q = (await call('GET', '/audit?pageSize=100', { token: qualite.token })).body;
check('La qualité ne voit aucune trace de paie', q.items.length > 0 && !q.items.some((i) => i.entity.startsWith('Payroll')));
const q2 = (await call('GET', '/audit?entity=PayrollSlip', { token: qualite.token })).body;
check('… même en filtrant sur la paie', q2.total === 0, q2.total);
check('L’administrateur les voit', (await call('GET', '/audit?entity=PayrollSlip', { token: admin })).body.total > 0);
check('Chaîne d’audit intègre', (await call('GET', '/audit/verify', { token: admin })).body.valid === true);

// Verrouillage en base, hors de l'API
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const denied = async (label, sql, params = []) => {
  try {
    await db.query('BEGIN');
    await db.query(sql, params);
    check(label, false, 'accepté');
  } catch (e) {
    check(label, /clôturé|interdite|refusé|seule l'annulation/.test(e.message), e.message);
  } finally {
    await db.query('ROLLBACK');
  }
};
await denied('SQL : bulletin clôturé non modifiable', 'UPDATE bulletins_paie SET full_name = $1 WHERE number IS NOT NULL', ['X']);
await denied('SQL : bulletin clôturé non supprimable', 'DELETE FROM bulletins_paie');
await denied('SQL : mois clôturé non réouvrable', "UPDATE periodes_paie SET status = 'DRAFT', closed_at = NULL, closed_by_id = NULL");
await denied('SQL : mois clôturé non supprimable', 'DELETE FROM periodes_paie');
await denied('SQL : remboursement clôturé non modifiable', 'UPDATE remboursements_paie SET amount = 0');
await denied('SQL : grille non modifiable', 'UPDATE grille_paie SET bonus_percent = 1');
await denied('SQL : devise d’une avance non modifiable', "UPDATE avances_paie SET currency = 'EUR'");
await denied('SQL : montants en seconde devise non modifiables', 'UPDATE bulletins_paie SET secondary_bonus = 1, secondary_net = 1');
await denied('SQL : TRUNCATE refusé', 'TRUNCATE bulletins_paie CASCADE');
check('Vue audit_paie', Number((await db.query('SELECT count(*) FROM audit_paie')).rows[0].count) === log.total);
await db.end();

console.log(`\n${total - failures}/${total} contrôles réussis`);
process.exit(failures ? 1 : 0);
