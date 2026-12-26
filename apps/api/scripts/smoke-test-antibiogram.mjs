// Test de fumée de l'antibiogramme (liste des antibiotiques, saisie, droits, correction, bon PDF).
// À lancer APRÈS smoke-test.mjs sur une base de TEST avec le catalogue de démarrage (pnpm db:seed:catalog).
// Usage : node --env-file=.env scripts/smoke-test-antibiogram.mjs [http://localhost:3000/api]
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
const reception = await createStaff(admin, `reca.${RUN}`, ['RECEPTION']);
const micro = await createStaff(admin, `teca.${RUN}`, ['TECHNICIEN'], ['MICRO']);
const biochem = await createStaff(admin, `tecb.${RUN}`, ['TECHNICIEN'], ['BIOCH']);
const bioBiochem = await createStaff(admin, `biob.${RUN}`, ['BIOLOGISTE'], ['BIOCH']);

console.log('— Services et liste');
const sections = (await call('GET', '/catalog/sections', { token: admin })).body;
const section = (code) => sections.find((s) => s.code === code);
check('Activé d’office en microbiologie et en parasitologie seulement', sections.filter((s) => s.antibiogram).map((s) => s.code).sort().join() === 'MICRO,PARASITO', sections);
const list = (await call('GET', '/antibiotics', { token: micro })).body;
const ab = (code) => list.find((a) => a.code === code);
check('Liste de départ lisible par le technicien', list.length >= 40 && !!ab('CIP'), list.length);
check('Réception : liste refusée', (await call('GET', '/antibiotics', { token: reception })).status === 403);
check('Technicien : ajout refusé', (await call('POST', '/antibiotics', { token: micro, body: { code: 'ZZZ', name: 'Essai', family: 'Autres' } })).status === 403);
const refused = await call('POST', '/antibiotics', { token: bioBiochem, body: { code: 'ZZZ', name: 'Essai', family: 'Autres' } });
check('Biologiste d’un autre service : ajout refusé', refused.body?.details?.rule === 'SECTION_NOT_AUTHORIZED', refused.body);
const code = `T${RUN}`.toUpperCase().slice(0, 6);
const added = await call('POST', '/antibiotics', { token: admin, body: { code, name: `Essai ${RUN}`, family: 'Autres' } });
check('Administrateur : antibiotique ajouté', added.status === 201, added.body);
check('Nom en double refusé', (await call('POST', '/antibiotics', { token: admin, body: { code: `${code}2`, name: `essai ${RUN}`, family: 'Autres' } })).status === 409);
check('Désactivation sans motif refusée', (await call('PATCH', `/antibiotics/${added.body.id}`, { token: admin, body: { isActive: false } })).status >= 400);
const off = await call('PATCH', `/antibiotics/${added.body.id}`, { token: admin, body: { isActive: false, reason: 'Fin du test de fumée' } });
check('Désactivation avec motif', off.body.isActive === false, off.body);

console.log('\n— Examen de microbiologie');
const samples = (await call('GET', '/catalog/sample-types', { token: admin })).body;
const exam = (await call('POST', '/catalog/exams', { token: admin, body: { code: `ECB${RUN}`.toUpperCase(), name: `ECBU ${RUN}`, sectionId: section('MICRO').id, sampleTypeId: samples.find((s) => s.code === 'URINE').id, price: '10000', turnaroundHours: 72 } })).body;
await call('POST', `/catalog/exams/${exam.id}/parameters`, { token: admin, body: { code: 'CULT', name: 'Culture', resultType: 'CHOICE', choices: ['Négative', 'Positive'] } });
const activated = await call('PATCH', `/catalog/exams/${exam.id}`, { token: admin, body: { isActive: true, reason: 'Test de fumée' } });
check('Examen ECBU actif', activated.body?.isActive === true, activated.body);
const gly = (await call('GET', '/catalog/exams?pageSize=100&q=GLY', { token: reception })).body.items.find((e) => e.code === 'GLY');
const patient = (await call('POST', '/patients', { token: reception, body: { lastName: word(), middleName: word(), firstName: word(), sex: 'FEMALE', birthDate: '1990-07-01' } })).body;
const order = (await call('POST', '/orders', { token: reception, body: { patientId: patient.id, examIds: [exam.id, gly.id] } })).body;
for (const s of order.samples) {
  await call('POST', `/samples/${s.id}/collect`, { token: reception, body: { collectedAt: new Date().toISOString() } });
  await call('POST', `/samples/${s.id}/receive`, { token: admin, body: {} });
}
const items = async (token) => (await call('GET', `/results/orders/${order.id}`, { token })).body.items;
const [ecbu] = await items(micro);
check('Antibiogramme proposé en microbiologie', ecbu.antibiogramEnabled === true && ecbu.isolates.length === 0, ecbu);
const [glyItem] = await items(biochem);
check('… et pas en biochimie', glyItem.antibiogramEnabled === false, glyItem);

console.log('\n— Saisie');
const path = `/results/items/${ecbu.id}/antibiogram`;
const isolate = (over = {}) => ({ germ: 'Escherichia coli', count: '10⁵ UFC/mL', standard: 'EUCAST', lines: [
  { antibioticId: ab('CIP').id, interpretation: 'R', diameter: 14 },
  { antibioticId: ab('AMP').id, interpretation: 'R', mic: '>32' },
  { antibioticId: ab('CAZ').id, interpretation: 'I', mic: '<=2.0' },
  { antibioticId: ab('IPM').id, interpretation: 'S', diameter: 27 },
], ...over });
const put = (token, baseIds, isolates, p = path) => call('PUT', p, { token, body: { baseIds, isolates } });
check('Autre service : refusé', (await put(biochem, [], [isolate()])).status >= 403);
check('Service sans antibiogramme : refusé', (await put(biochem, [], [isolate()], `/results/items/${glyItem.id}/antibiogram`)).status >= 400);
check('Sans référentiel : refusé', (await put(micro, [], [isolate({ standard: undefined })])).status === 400);
check('Antibiotique désactivé : refusé', (await put(micro, [], [isolate({ lines: [{ antibioticId: added.body.id, interpretation: 'S' }] })])).status >= 400);
const saved = await put(micro, [], [isolate()]);
const iso = saved.body.isolates?.[0];
check('Enregistré, dans l’ordre du catalogue', saved.status === 200 && iso.lines.map((l) => l.name).join() === 'Ampicilline,Ceftazidime,Imipénème,Ciprofloxacine', saved.body);
check('CMI uniformisée', iso?.lines[1].mic === '≤2,0', iso);
check('Saisie d’un collègue non écrasée', (await put(micro, [], [isolate()])).status === 409);
const two = await put(micro, [iso.id], [isolate(), isolate({ germ: 'Enterococcus faecalis', standard: 'CLSI' })]);
check('Deux germes', two.body.isolates?.length === 2, two.body);

console.log('\n— Validation, correction, bon');
const cult = ecbu.results[0];
await call('PUT', `/results/items/${ecbu.id}`, { token: micro, body: { results: [{ resultId: cult.id, value: 'Positive' }] } });
const wl = await call('GET', `/results/worklist?status=ENTERED&q=${order.samples[0].number}`, { token: micro });
check('Résumé visible avant la validation groupée', wl.body.items?.[0]?.antibiogram.length === 2 && wl.body.items[0].antibiogram[0].includes('R : Ampicilline, Ciprofloxacine'), wl.body);
const valid = await call('POST', `/results/items/${ecbu.id}/validation`, { token: micro, body: {} });
check('Validé', valid.body.status === 'VALIDATED', valid.body);
const ids = two.body.isolates.map((i) => i.id);
check('Validé : antibiogramme verrouillé', (await put(micro, ids, [])).status >= 400);
const pdf = await fetch(`${BASE}/reports/orders/${order.id}/print`, { headers: { Authorization: `Bearer ${micro}` } });
const bytes = Buffer.from(await pdf.arrayBuffer());
check('Bon de résultats imprimé', pdf.status === 200 && bytes.subarray(0, 4).toString() === '%PDF', pdf.status);
if (process.env.SMOKE_PDF) (await import('node:fs')).writeFileSync(process.env.SMOKE_PDF, bytes);

console.log('\n— Rapport des résistances');
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Kinshasa' });
const period = `from=${today}&to=${today}`;
const report = await call('GET', `/statistics/resistance?${period}&isolates=ALL`, { token: micro });
const ecoli = report.body.germs?.find((g) => g.germ === 'Escherichia coli');
const cellOf = (c) => ecoli?.cells.find((x) => x.antibioticId === ab(c).id);
check('Germes et antibiotiques de la période', report.status === 200 && cellOf('AMP')?.r >= 1 && cellOf('IPM')?.s >= 1 && cellOf('CAZ')?.i >= 1, report.body);
check('Aucune donnée de patient', !JSON.stringify(report.body).includes(patient.code) && !JSON.stringify(report.body).includes(patient.id));
check('Autre service : rien à voir', (await call('GET', `/statistics/resistance?${period}`, { token: biochem })).body.isolates === 0);
check('Autre service demandé : refusé', (await call('GET', `/statistics/resistance?${period}&sectionId=${section('MICRO').id}`, { token: biochem })).status === 403);
check('Réception : refusé', (await call('GET', `/statistics/resistance?${period}`, { token: reception })).status === 403);
for (const [name, magic] of [['report.pdf', '%PDF'], ['export.xlsx', 'PK']]) {
  const f = await fetch(`${BASE}/statistics/resistance/${name}?${period}`, { headers: { Authorization: `Bearer ${micro}` } });
  const b = Buffer.from(await f.arrayBuffer());
  check(`Export ${name}`, f.status === 200 && b.subarray(0, magic.length).toString() === magic, f.status);
}
const amended = await call('POST', `/results/items/${ecbu.id}/amend`, { token: micro, body: { reason: 'Germe corrigé après repiquage' } });
check('Correction : antibiogramme conservé et modifiable', amended.body.status === 'ENTERED' && amended.body.isolates.length === 2, amended.body);
const removed = await put(micro, ids, []);
check('Antibiogramme retiré', removed.status === 200 && removed.body.isolates.length === 0, removed.body);
const audit = await call('GET', `/audit?entity=Antibiogram&pageSize=5`, { token: admin });
check('Piste d’audit : avant et après en clair', JSON.stringify(audit.body).includes('Ampicilline R CMI >32 mg/L'), audit.body);

console.log(failures === 0 ? '\nTout est vert.' : `\n${failures} échec(s).`);
process.exit(failures === 0 ? 0 : 1);
