// Test de fumée du rôle « Data clerk » : bons de charge virale et de PCR-DNA (EID), sans résultats, tarifs ni autres examens.
// À lancer APRÈS smoke-test.mjs sur une base de TEST avec le catalogue de démarrage (pnpm db:seed:catalog).
// Usage : node --env-file=.env scripts/smoke-test-data-clerk.mjs [http://localhost:3000/api]
// Attention : crée des comptes, des patients et des demandes. Jamais en production.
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

async function call(method, path, { token, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    // Limite de 10 connexions/minute : on patiente puis on réessaie (scénario avec beaucoup de comptes).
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
  if (r.status !== 200) throw new Error(`Connexion ${username} impossible : ${JSON.stringify(r.body)}`);
  return r.body.accessToken;
}

// Habilitations par service : `codes` limite le compte à ces services.
async function allSectionIds(adminToken, roles, codes) {
  if (!roles.some((r) => r === 'TECHNICIEN' || r === 'DATA_CLERK' || r === 'BIOLOGISTE')) return [];
  const s = await call('GET', '/catalog/sections', { token: adminToken });
  return s.body.filter((x) => x.isActive && (!codes || codes.includes(x.code))).map((x) => x.id);
}
async function createStaff(adminToken, username, roles, codes) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const c = await call('POST', '/users', { token: adminToken, body: { username, fullName: `Test ${username}`, roles, sectionIds: await allSectionIds(adminToken, roles, codes), temporaryPassword: temp } });
  if (c.status !== 201) throw new Error(`Création ${username} : ${JSON.stringify(c.body)}`);
  const t = await login(username, temp);
  const cp = await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } });
  return cp.body.accessToken;
}

const syl = ['ka', 'mbu', 'lu', 'tshi', 'ngo', 'mwa', 'ba', 'ki', 'se', 'zo', 'ny', 'ra', 'fu', 'do'];
const word = () => { const w = Array.from({ length: 4 }, () => syl[Math.floor(Math.random() * syl.length)]).join(''); return w[0].toUpperCase() + w.slice(1); };

const admin = await login(SEED_USERNAME, ADMIN_PASSWORD);
const reception = await createStaff(admin, `recf.${RUN}`, ['RECEPTION']);
const biomol = await createStaff(admin, `tecf.${RUN}`, ['TECHNICIEN'], ['BIOMOL']);


const noSection = await call('POST', '/users', { token: admin, body: { username: `dcx.${RUN}`, fullName: 'Data clerk sans service', roles: ['DATA_CLERK'], sectionIds: [], temporaryPassword: 'Temp#Smoke2026' } });
check('Data clerk sans service → 400', noSection.status === 400, noSection.body);
const clerk = await createStaff(admin, `dcl.${RUN}`, ['DATA_CLERK'], ['BIOMOL']);
const elsewhere = await createStaff(admin, `dcb.${RUN}`, ['DATA_CLERK'], ['BIOCH']);

const exams = (await call('GET', '/catalog/exams?pageSize=100', { token: clerk })).body.items;
const exam = (code) => exams.find((e) => e.code === code);
check('Catalogue sans tarif', exams.length > 0 && exams.every((e) => e.price === null));

console.log('\n— Saisie du bon');
const patient = await call('POST', '/patients', { token: clerk, body: { lastName: word(), middleName: word(), firstName: word(), sex: 'FEMALE', birthDate: '1990-07-01', province: 'Kinshasa' } });
check('Crée un patient → 201', patient.status === 201, patient.body);
const edited = await call('PATCH', `/patients/${patient.body.id}`, { token: clerk, body: { phone: '0810000001' } });
check('Corrige la fiche du patient → 200', edited.status === 200, edited.body);
const prescriber = await call('POST', '/prescribers', { token: clerk, body: { title: 'Dr', lastName: word(), firstName: word() } });
check('Ajoute un prescripteur manquant → 201', prescriber.status === 201, prescriber.body);
const send = (token, body) => call('POST', '/orders', { token, body: { patientId: patient.body.id, ...body } });
const order = await send(clerk, { examIds: [exam('CV-VIH').id], facilityName: 'HGPR' });
check('Demande de charge virale → 201, sans tarif ni facture', order.status === 201 && order.body.invoice === null && order.body.items[0].unitPrice === null && order.body.items[0].complementaryForm === 'VL', order.body);
const sample = order.body.samples[0];
const daysAgo = (n) => new Date(Date.now() - n * 24 * 3600_000).toISOString();
const future = await call('POST', `/samples/${sample.id}/collect`, { token: clerk, body: { collectedAt: daysAgo(-1) } });
check('Date de prélèvement future → 400', future.status === 400, future.body);
const at = daysAgo(400);
const collected = await call('POST', `/samples/${sample.id}/collect`, { token: clerk, body: { collectedAt: at } });
check('Charge virale : prélèvement de 400 jours → accepté, sans limite', collected.status === 200 && collected.body.collectedAt === at, collected.body);
const nfs = await send(reception, { examIds: [exam('NFS').id] });
const old = await call('POST', `/samples/${nfs.body.samples[0].id}/collect`, { token: reception, body: { collectedAt: daysAgo(8) } });
check('Autre examen : plus de 7 jours → 422 COLLECTION_TOO_OLD', old.status === 422 && JSON.stringify(old.body).includes('COLLECTION_TOO_OLD'), old.body);
const recent = await call('POST', `/samples/${nfs.body.samples[0].id}/collect`, { token: reception, body: { collectedAt: daysAgo(6) } });
check('Autre examen : 6 jours → accepté', recent.status === 200, recent.body);
const path = `/complementary-forms/items/${order.body.items[0].id}`;
const form = await call('PUT', path, { token: clerk, body: { data: { partenaire: 'Partenaire test', motif: 'ROUTINE' }, revision: 0 } });
check('Fiche complémentaire enregistrée → révision 1', form.status === 200 && form.body.revision === 1, form.body);
const list = await call('GET', '/orders?pageSize=100', { token: clerk });
check('Liste des demandes : son service seulement', list.status === 200 && list.body.items.length > 0 && list.body.items.every((o) => o.examCodes.every((c) => exam(c)?.section.code === 'BIOMOL')), list.body);

console.log('\n— Refus');
const refused = async (label, promise, status = 403) => {
  const r = await promise;
  check(`${label} → ${status}`, r.status === status, r.body);
};
const other = await send(clerk, { examIds: [exam('GLY').id] });
check('Autre examen → 422 CLERK_EXAM_NOT_ALLOWED', other.status === 422 && other.body.details?.rule === 'CLERK_EXAM_NOT_ALLOWED', other.body);
const mixed = await send(clerk, { examIds: [exam('CV-VIH').id, exam('GLY').id] });
check('Charge virale et autre examen → 422', mixed.status === 422, mixed.body);
const foreign = await send(elsewhere, { examIds: [exam('CV-VIH').id] });
check('Charge virale hors de son service → 422', foreign.status === 422, foreign.body);
const covered = await send(clerk, { examIds: [exam('CV-VIH').id], payerName: 'Assurance', coveragePercent: 100 });
check('Prise en charge → 422', covered.status === 422 && covered.body.details?.rule === 'CLERK_COVERAGE_NOT_ALLOWED', covered.body);
await refused('Fiche d’un autre service', call('GET', path, { token: elsewhere }));
await call('POST', `/samples/${sample.id}/receive`, { token: biomol, body: {} });
await refused('Réception de l’échantillon', call('POST', `/samples/${sample.id}/receive`, { token: clerk, body: {} }));
await refused('Résultats de la demande', call('GET', `/results/orders/${order.body.id}`, { token: clerk }));
await refused('Paillasse', call('GET', '/results/worklist', { token: clerk }));
await refused('Impression des résultats', call('GET', `/reports/orders/${order.body.id}/print`, { token: clerk }));
await refused('Comptes rendus', call('GET', `/reports/orders/${order.body.id}`, { token: clerk }));
await refused('Liste de transmission', call('GET', '/results/transmission-list.pdf?from=2026-01-01&to=2026-01-02', { token: clerk }));
await refused('Export des fiches', call('GET', '/complementary-forms/export.xlsx?kind=VL&from=2026-01-01&to=2026-01-31', { token: clerk }));
await refused('Factures', call('GET', '/invoices', { token: clerk }));
await refused('Annulation d’une demande', call('POST', `/orders/${order.body.id}/cancel`, { token: clerk, body: { reason: 'Test de refus' } }));
await refused('Modification d’un prescripteur', call('PATCH', `/prescribers/${prescriber.body.id}`, { token: clerk, body: { phone: '0810000002' } }));
await refused('Comptes utilisateurs', call('GET', '/users', { token: clerk }));
await refused('Accorder une rétrocession', call('PUT', `/prescriber-commissions/prescribers/${crypto.randomUUID()}/rate`, { token: clerk, body: { enabled: true, percent: null } }));
await refused('Statistiques', call('GET', '/statistics/sections', { token: clerk }));
const byReception = await send(reception, { examIds: [exam('GLY').id] });
check('La réception garde tous les examens → 201', byReception.status === 201, byReception.body);

console.log(failures === 0 ? '\nTOUS LES CONTRÔLES SONT PASSÉS' : `\n${failures} ÉCHEC(S)`);
process.exit(failures === 0 ? 0 : 1);
