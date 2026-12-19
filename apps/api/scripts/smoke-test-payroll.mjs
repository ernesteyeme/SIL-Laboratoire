// Test de fumée « Paie et primes » : barèmes, brouillon, clôture verrouillée, droits, audit, exports.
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

// Barèmes
const noPoint = await call('POST', '/payroll/periods', { token: C, body: { period: prev, bonusEnvelope: '1000000' } });
check('Brouillon sans valeur du point → POINT_VALUE_MISSING', rule(noPoint, 'POINT_VALUE_MISSING'), noPoint.body);
const point = await call('POST', '/payroll/point-values', { token: T, body: { value: '1250', effectiveFrom: '2020-01', reason: 'Valeur initiale' } });
check('Valeur du point', point.status === 201 && point.body[0].value === '1250.0000', point.body);
const grade = await call('POST', '/payroll/grades', { token: C, body: { code: `g-${RUN}`, label: 'Technicien A1', defaultIndex: '200', defaultPercent: '20' } });
check('Grade', grade.status === 201, grade.body);
check('Grade en double → 409', (await call('POST', '/payroll/grades', { token: C, body: { code: `G-${RUN}`, label: 'Doublon', defaultIndex: '1', defaultPercent: '1' } })).status === 409);

const mk = (fullName, payIndex, bonusPercent, extra = {}) =>
  call('POST', '/payroll/agents', { token: C, body: { fullName, jobTitle: 'Test', hiredOn: '2020-01-01', payIndex, bonusPercent, effectiveFrom: '2020-01', ...extra } });
const a1 = await mk('Agent Un', '200', '33.33', { userId: comptable.id, gradeId: grade.body.id });
const a2 = await mk('Agent Deux', '300', '33,33');
const a3 = await mk('Agent Trois', '100', '33.34');
check('Agents créés, matricules AG-NNNN, sans compte possible', [a1, a2, a3].every((a) => a.status === 201 && /^AG-\d{4}$/.test(a.body.matricule)) && a1.body.user && !a2.body.user, a1.body);
check('Compte déjà relié → 409', (await mk('Autre', '1', '0', { userId: comptable.id })).status === 409);
check('Pourcentage > 100 → 400', (await mk('Autre', '1', '101')).status === 400);

// Brouillon
check('Mois futur refusé', rule(await call('POST', '/payroll/periods', { token: C, body: { period: next, bonusEnvelope: '0' } }), 'PAYROLL_PERIOD_IN_FUTURE'));
const draft = await call('POST', '/payroll/periods', { token: C, body: { period: prev, bonusEnvelope: '1000000', workingDays: 26 } });
let p = draft.body;
const slip = (n) => p.slips.find((s) => s.fullName === n);
check('Brouillon généré pour 3 agents', draft.status === 201 && p.slips.length === 3 && p.status === 'DRAFT', draft.body);
check('Base 200 × 1250 = 250 000', slip('Agent Un').baseSalary === '250000.00', slip('Agent Un'));
check('Somme des primes = enveloppe', p.totals.bonus === '1000000.00' && slip('Agent Trois').bonus === '333400.00', p.totals);
check('Un seul brouillon à la fois', rule(await call('POST', '/payroll/periods', { token: C, body: { period: month, bonusEnvelope: '0' } }), 'PAYROLL_DRAFT_OPEN'));

// Avances
const key = randomUUID();
const advBody = { requestKey: key, agentId: a1.body.id, kind: 'LOAN', amount: '100000', installment: '60000', firstPeriod: prev, reason: 'Prêt scolaire' };
const adv = await call('POST', '/payroll/advances', { token: C, body: advBody });
const advBis = await call('POST', '/payroll/advances', { token: C, body: advBody });
check('Prêt enregistré, double envoi sans doublon', adv.status === 201 && advBis.body.id === adv.body.id && /^AV-/.test(adv.body.number), adv.body);
p = (await call('GET', `/payroll/periods/${prev}`, { token: C })).body;
check('Le brouillon reprend la mensualité du prêt', slip('Agent Un').advanceRepayment === '60000.00' && slip('Agent Un').repayments[0].balanceAfter === '40000.00', slip('Agent Un'));

// Saisies du brouillon
const edit = (n, body) => call('PUT', `/payroll/periods/${prev}/slips/${slip(n).id}`, { token: C, body: { absenceDays: '0', sanction: '0', otherGain: '0', ...body } });
check('Sanction sans motif → 400', (await edit('Agent Deux', { sanction: '5000' })).status === 400);
const e2 = await edit('Agent Deux', { absenceDays: '2', sanction: '5000', sanctionLabel: 'Retard répété' });
p = e2.body;
// 300 × 1250 = 375 000 ; absence 2/26 = 28 846,15
check('Absence 2/26 et sanction déduites', e2.status === 200 && slip('Agent Deux').absenceDeduction === '28846.15' && slip('Agent Deux').net === '674453.85', slip('Agent Deux'));
check('Retenue supérieure au solde refusée', rule(await edit('Agent Un', { repayments: [{ advanceId: adv.body.id, amount: '100001' }] }), 'REPAYMENT_ABOVE_BALANCE'));
p = (await edit('Agent Un', { repayments: [{ advanceId: adv.body.id, amount: '10000' }] })).body;
check('Retenue imposée', slip('Agent Un').advanceRepayment === '10000.00' && slip('Agent Un').repayments[0].isManual, slip('Agent Un'));
const oldFingerprint = p.fingerprint;

// Recalcul : barème modifié, saisies conservées
const raise = await call('POST', `/payroll/agents/${a2.body.id}/scales`, { token: T, body: { payIndex: '310', bonusPercent: '40', effectiveFrom: prev, reason: 'Avancement de grade' } });
check('Nouveau barème', raise.status === 201 && raise.body.scale.payIndex === '310.00', raise.body);
p = (await call('GET', `/payroll/periods/${prev}`, { token: C })).body;
check('Brouillon recalculé, absence, sanction et retenue conservées', slip('Agent Deux').baseSalary === '387500.00' && slip('Agent Deux').absenceDays === '2.0' && slip('Agent Deux').sanction === '5000.00' && slip('Agent Un').advanceRepayment === '10000.00', slip('Agent Deux'));
check('Total > 100 % signalé comme bloquant', p.blockers.length === 1, p.blockers);
const over = await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: p.fingerprint } });
check('Clôture refusée au-delà de 100 %', rule(over, 'PAYROLL_NOT_READY'), over.body);
await call('POST', `/payroll/agents/${a2.body.id}/scales`, { token: T, body: { payIndex: '310', bonusPercent: '33.33', effectiveFrom: prev, reason: 'Correction du pourcentage' } });
p = (await edit('Agent Trois', { sanction: '900000', sanctionLabel: 'Test net négatif' })).body;
check('Net négatif bloquant', Number(slip('Agent Trois').net) < 0 && p.blockers.length === 1, p.blockers);
p = (await edit('Agent Trois', { otherGain: '2000', otherGainLabel: 'Rappel du mois précédent' })).body;
const stale = await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: oldFingerprint } });
check('Clôture d’un brouillon périmé → 409', stale.status === 409, stale.body);
const draftPdf = await call('GET', `/payroll/periods/${prev}/slips/${slip('Agent Un').id}/pdf`, { token: C, raw: true });
check('Bulletin provisoire en PDF', draftPdf.status === 200 && draftPdf.bytes.subarray(0, 4).toString() === '%PDF');

// Clôture
const before = p;
const closed = await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: p.fingerprint } });
p = closed.body;
check('Clôture', closed.status === 200 && p.status === 'CLOSED' && p.net === before.net && p.closedBy, closed.body);
check('Bulletins numérotés BP-AAAA-NNNNNN', p.slips.every((s) => new RegExp(`^BP-${prev.slice(0, 4)}-\\d{6}$`).test(s.number)), p.slips.map((s) => s.number));
check('Net = brut − retenues', Math.abs(Number(p.gross) - Number(p.deductions) - Number(p.net)) < 0.005, p.totals);
check('Modification après clôture refusée', rule(await edit('Agent Un', {}), 'PAYROLL_PERIOD_LOCKED'));
check('Suppression après clôture refusée', rule(await call('POST', `/payroll/periods/${prev}/discard`, { token: admin, body: { reason: 'Test suppression' } }), 'PAYROLL_PERIOD_LOCKED'));
check('Seconde clôture refusée', rule(await call('POST', `/payroll/periods/${prev}/close`, { token: T, body: { fingerprint: p.fingerprint } }), 'PAYROLL_PERIOD_LOCKED'));
check('Barème rétroactif refusé', rule(await call('POST', `/payroll/agents/${a1.body.id}/scales`, { token: T, body: { payIndex: '999', bonusPercent: '1', effectiveFrom: prev, reason: 'Tentative rétroactive' } }), 'PAYROLL_PERIOD_LOCKED'));
const snapshot = JSON.stringify(p);
await call('POST', `/payroll/agents/${a1.body.id}/scales`, { token: T, body: { payIndex: '999', bonusPercent: '10', effectiveFrom: month, reason: 'Nouvel indice' } });
await call('POST', '/payroll/point-values', { token: T, body: { value: '2000', effectiveFrom: month, reason: 'Revalorisation du point' } });
await call('PUT', `/payroll/agents/${a2.body.id}`, { token: T, body: { fullName: 'Agent Deux Renommé', hiredOn: '2020-01-01', leftOn: `${prev}-15` } });
check('Indice, point et agent modifiés : la paie clôturée reste identique', JSON.stringify((await call('GET', `/payroll/periods/${prev}`, { token: C })).body) === snapshot);

// Mois suivant
p = (await call('POST', '/payroll/periods', { token: C, body: { period: month, bonusEnvelope: '500000' } })).body;
check('Mois suivant : nouveaux barèmes, agent parti exclu', p.slips.length === 2 && slip('Agent Un').baseSalary === '1998000.00', p.slips);
check('Solde du prêt après une paie : 90 000, mensualité 60 000', slip('Agent Un').advanceRepayment === '60000.00' && slip('Agent Un').repayments[0].balanceAfter === '30000.00', slip('Agent Un').repayments);
check('Avance déjà remboursée en partie : annulation refusée', rule(await call('POST', `/payroll/advances/${adv.body.id}/cancel`, { token: C, body: { reason: 'Test annulation' } }), 'ADVANCE_PARTLY_REPAID'));
check('Suppression d’un brouillon', (await call('POST', `/payroll/periods/${month}/discard`, { token: C, body: { reason: 'Brouillon de test' } })).status === 204);

// Exports
for (const [path, magic] of [['report.pdf', '%PDF'], ['slips.pdf', '%PDF'], ['report.xlsx', 'PK\x03\x04']]) {
  const f = await call('GET', `/payroll/periods/${prev}/${path}`, { token: T, raw: true });
  check(`Export ${path}`, f.status === 200 && f.bytes.subarray(0, 4).toString('latin1') === magic, f.status);
}

// Audit et confidentialité
const log = (await call('GET', '/payroll/audit?pageSize=100', { token: T })).body;
check('Journal de la paie complet', ['PayrollAgent', 'PayrollScale', 'PayrollPointValue', 'PayrollPeriod', 'PayrollSlip', 'PayrollAdvance'].every((e) => log.items.some((i) => i.entity === e && i.actorUsername)), log.total);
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
await denied('SQL : grille non modifiable', 'UPDATE grille_paie SET pay_index = 1');
await denied('SQL : TRUNCATE refusé', 'TRUNCATE bulletins_paie CASCADE');
check('Vue audit_paie', Number((await db.query('SELECT count(*) FROM audit_paie')).rows[0].count) === log.total);
await db.end();

console.log(`\n${total - failures}/${total} contrôles réussis`);
process.exit(failures ? 1 : 0);
