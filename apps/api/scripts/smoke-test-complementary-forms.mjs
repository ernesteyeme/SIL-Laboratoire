// Test de fumée des fiches complémentaires (charge virale LNRS-F-049, PCR-DNA LNRS-F-086).
// À lancer APRÈS smoke-test.mjs sur une base de TEST avec le catalogue de démarrage (pnpm db:seed:catalog).
// Usage : node --env-file=.env scripts/smoke-test-complementary-forms.mjs [http://localhost:3000/api]
// Attention : crée des données. Jamais en production.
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
  if (!roles.some((r) => r === 'TECHNICIEN' || r === 'BIOLOGISTE')) return [];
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
const quality = await createStaff(admin, `quaf.${RUN}`, ['QUALITE']);
const biomol = await createStaff(admin, `tecf.${RUN}`, ['TECHNICIEN'], ['BIOMOL']);
const biochem = await createStaff(admin, `tecg.${RUN}`, ['TECHNICIEN'], ['BIOCH']);

const exams = (await call('GET', '/catalog/exams?pageSize=100', { token: reception })).body.items;
const exam = (code) => exams.find((e) => e.code === code);
const newOrder = async (sex, codes) => {
  const patient = (await call('POST', '/patients', { token: reception, body: { lastName: word(), middleName: word(), firstName: word(), sex, birthDate: '1990-07-01' } })).body;
  const order = (await call('POST', '/orders', { token: reception, body: { patientId: patient.id, examIds: codes.map((c) => exam(c).id) } })).body;
  for (const s of order.samples) {
    await call('POST', `/samples/${s.id}/collect`, { token: reception, body: { collectedAt: new Date().toISOString() } });
    await call('POST', `/samples/${s.id}/receive`, { token: admin, body: {} });
  }
  return { patient, order };
};

console.log('— Catalogue');
const detail = await call('GET', `/catalog/exams/${exam('CV-VIH').id}`, { token: admin });
check('Charge virale : fiche VL au catalogue', detail.body.complementaryForm === 'VL', detail.body.complementaryForm);
const off = await call('PATCH', `/catalog/exams/${exam('GLY').id}`, { token: admin, body: { complementaryForm: 'EID' } });
const cleared = await call('PATCH', `/catalog/exams/${exam('GLY').id}`, { token: admin, body: { complementaryForm: '' } });
check('Fiche choisie puis retirée au catalogue', off.body.complementaryForm === 'EID' && cleared.body.complementaryForm === null, [off.body, cleared.body]);

console.log('\n— Droits');
const { patient, order } = await newOrder('FEMALE', ['CV-VIH', 'GLY']);
const res = await call('GET', `/results/orders/${order.id}`, { token: biomol });
const cv = res.body.items.find((i) => i.examCode === 'CV-VIH');
check('L’examen annonce sa fiche, sans son contenu', cv?.complementaryForm === 'VL' && !('form' in cv), cv);
const path = `/complementary-forms/items/${cv.id}`;
const empty = await call('GET', path, { token: biomol });
check('Service habilité : fiche vide, rappels de la demande', empty.status === 200 && empty.body.revision === 0 && empty.body.known.some((k) => k.value === order.number), empty.body);
for (const [who, token] of [['Administrateur', admin], ['Réception', reception], ['Qualité', quality], ['Technicien d’un autre service', biochem]]) {
  const read = await call('GET', path, { token });
  const write = await call('PUT', path, { token, body: { data: { motif: 'ROUTINE' }, revision: 0 } });
  const xls = await fetch(`${BASE}/complementary-forms/export.xlsx?kind=VL&from=2026-01-01&to=2026-01-31`, { headers: { Authorization: `Bearer ${token}` } });
  check(`${who} : lecture et saisie refusées → 403`, read.status === 403 && write.status === 403, [read.status, write.status]);
  if (token !== biochem) check(`${who} : export refusé → 403`, xls.status === 403, xls.status);
}

console.log('\n— Saisie');
const list1 = await call('GET', '/results/worklist?status=TO_ENTER&pageSize=100', { token: biomol });
check('Paillasse : fiche non renseignée', list1.body.items.find((i) => i.orderItemId === cv.id)?.formStatus === 'EMPTY', list1.body);
const bad = await call('PUT', path, { token: biomol, body: { data: { motif: 'XX', dateDebutArv: '2999-01-01' }, revision: 0 } });
check('Valeurs invalides → 400 avec les champs', bad.status === 400 && bad.body.details.length === 2, bad.body);
const SECRET = 'REGIME-SECRET-42';
const first = await call('PUT', path, { token: biomol, body: { data: { regime: 'AUTRE', regimeAutre: SECRET, motif: 'ROUTINE', derniereCv: '<40', motifAutre: 'sans objet' }, revision: 0 } });
check('Enregistrement → révision 1, champ sans objet retiré', first.status === 200 && first.body.revision === 1 && !('motifAutre' in first.body.data), first.body);
const stale = await call('PUT', path, { token: biomol, body: { data: { motif: 'ECHEC' }, revision: 0 } });
check('Révision dépassée → 409', stale.status === 409, stale.body);
const list2 = await call('GET', '/results/worklist?status=TO_ENTER&pageSize=100', { token: biomol });
check('Paillasse : fiche à compléter', list2.body.items.find((i) => i.orderItemId === cv.id)?.formStatus === 'INCOMPLETE', list2.body);

console.log('\n— Validation et compléments');
await call('PUT', `/results/items/${cv.id}`, { token: biomol, body: { results: [{ resultId: cv.results[0].id, value: '12500' }] } });
const valid = await call('POST', `/results/items/${cv.id}/validation`, { token: biomol, body: {} });
check('Validation possible avec une fiche incomplète', valid.status === 200 && valid.body.status === 'VALIDATED', valid.body);
const after = await call('PUT', path, { token: biomol, body: { data: { ...first.body.data, enceinte: 'OUI', trimestre: '2' }, revision: 1 } });
check('Fiche complétée après la validation → révision 2', after.status === 200 && after.body.revision === 2 && after.body.data.trimestre === '2', after.body);

console.log('\n— Confidentialité et export');
const audit = await call('GET', '/audit?entity=ComplementaryForm&pageSize=50', { token: admin });
check('Audit : saisie tracée avec les champs, sans les valeurs', audit.status === 200 && JSON.stringify(audit.body).includes('Autre régime') && !JSON.stringify(audit.body).includes(SECRET), audit.body);
const orderView = JSON.stringify([(await call('GET', `/results/orders/${order.id}`, { token: admin })).body, (await call('GET', `/orders/${order.id}`, { token: reception })).body]);
check('Contenu absent des écrans des autres rôles', !orderView.includes(SECRET));
const today = new Date().toISOString().slice(0, 10);
const from = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const xlsx = await fetch(`${BASE}/complementary-forms/export.xlsx?kind=VL&from=${from}&to=${today}`, { headers: { Authorization: `Bearer ${biomol}` } });
const file = Buffer.from(await xlsx.arrayBuffer());
const { default: ExcelJS } = await import('exceljs');
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(file);
const rows = wb.worksheets[0].getSheetValues().filter(Boolean).map((r) => r.slice(1).map((c) => (c === null || c === undefined ? '' : String(c))));
const head = rows.find((r) => r.includes('Fiche'));
const row = rows.find((r) => r.includes(order.number));
const cell = (label) => row?.[head.indexOf(label)];
check('Export Excel : code patient, résultat, log et fiche', xlsx.status === 200 && cell('Autre régime') === SECRET && cell('Log') === '4,10' && cell('Trimestre') === '2' && cell('Code patient') === patient.code, row);
check('Export Excel sans le nom du patient', !JSON.stringify(rows).includes(patient.lastName));
const foreign = await fetch(`${BASE}/complementary-forms/export.xlsx?kind=VL&from=${from}&to=${today}`, { headers: { Authorization: `Bearer ${biochem}` } });
const wb2 = new ExcelJS.Workbook();
await wb2.xlsx.load(Buffer.from(await foreign.arrayBuffer()));
check('Export d’un autre service : aucune ligne', !JSON.stringify(wb2.worksheets[0].getSheetValues()).includes(order.number));

console.log(failures === 0 ? '\nTOUS LES CONTRÔLES SONT PASSÉS' : `\n${failures} ÉCHEC(S)`);
process.exit(failures === 0 ? 0 : 1);
