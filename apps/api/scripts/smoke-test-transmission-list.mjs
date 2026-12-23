// Test de fumée de la liste de transmission des échantillons (PDF des paillasses).
// À lancer APRÈS smoke-test.mjs sur une base de TEST avec le catalogue de démarrage (pnpm db:seed:catalog).
// Usage : node --env-file=.env scripts/smoke-test-transmission-list.mjs [http://localhost:3000/api] [service.pdf] [tous-mes-services.pdf]
// Attention : crée des comptes, un patient et une demande. Jamais en production.
import { writeFileSync } from 'node:fs';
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

async function createStaff(adminToken, username, roles, sectionIds) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const c = await call('POST', '/users', { token: adminToken, body: { username, fullName: `Test ${username}`, roles, sectionIds, temporaryPassword: temp } });
  if (c.status !== 201) throw new Error(`Création ${username} : ${JSON.stringify(c.body)}`);
  const t = await login(username, temp);
  const cp = await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } });
  return cp.body.accessToken;
}

const syl = ['ka', 'mbu', 'lu', 'tshi', 'ngo', 'mwa', 'ba', 'ki', 'se', 'zo', 'ny', 'ra', 'fu', 'do'];
const word = () => { const w = Array.from({ length: 4 }, () => syl[Math.floor(Math.random() * syl.length)]).join(''); return w[0].toUpperCase() + w.slice(1); };

async function pdf(token, query) {
  const res = await fetch(`${BASE}/results/transmission-list.pdf?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token}` } });
  const content = Buffer.from(await res.arrayBuffer());
  const isPdf = content.subarray(0, 5).toString() === '%PDF-';
  return { status: res.status, isPdf, content, body: isPdf ? null : JSON.parse(content.toString()) };
}

const admin = await login(SEED_USERNAME, ADMIN_PASSWORD);
const reception = await createStaff(admin, `rect.${RUN}`, ['RECEPTION'], []);
const exams = (await call('GET', '/catalog/exams?pageSize=100', { token: reception })).body.items.filter((e) => e.isActive);
const [own, foreign] = Object.values(Object.groupBy(exams, (e) => e.section.id)).sort((a, b) => b.length - a.length);
if (!own || !foreign) throw new Error('Il faut des examens actifs dans deux services (pnpm db:seed:catalog).');
const section = own[0].section.id;
const tech = await createStaff(admin, `tect.${RUN}`, ['TECHNICIEN'], [section]);

const patient = (await call('POST', '/patients', { token: reception, body: { lastName: word(), middleName: word(), firstName: word(), sex: 'MALE', birthDate: '1972-04-20' } })).body;
const order = await call('POST', '/orders', { token: reception, body: { patientId: patient.id, examIds: [...own.slice(0, 5), foreign[0]].map((e) => e.id) } });
check('Demande dans deux services → 201', order.status === 201, order.body);

// Jour du laboratoire (fuseau des paramètres)
const { timezone } = (await call('GET', '/settings/lab', { token: admin })).body;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
const period = { from: today, to: today };

const mine = await pdf(tech, { ...period, sectionId: section });
check('Technicien : PDF de son service → 200', mine.status === 200 && mine.isPdf, mine.body);
if (process.argv[3] && mine.isPdf) writeFileSync(process.argv[3], mine.content);
const all = await pdf(tech, period);
check('Technicien : PDF de tous ses services → 200', all.status === 200 && all.isPdf, all.body);
if (process.argv[4] && all.isPdf) writeFileSync(process.argv[4], all.content);

// Écran Échantillons : seulement les examens du service, même quand la demande en concerne deux
const foreignCodes = new Set(exams.filter((e) => e.section.id !== section).map((e) => e.code));
const seen = [];
for (const status of ['PENDING_COLLECTION', 'COLLECTED', 'RECEIVED', 'REJECTED']) {
  const r = await call('GET', `/samples?status=${status}&pageSize=100`, { token: tech });
  seen.push(...r.body.items.flatMap((s) => s.examCodes));
}
check('Liste des échantillons : aucun examen d’un autre service', seen.length > 0 && !seen.some((c) => foreignCodes.has(c)), seen);
const denied = await pdf(tech, { ...period, sectionId: foreign[0].section.id });
check('Autre service → 403 SECTION_NOT_AUTHORIZED', denied.status === 403 && denied.body.details?.rule === 'SECTION_NOT_AUTHORIZED', denied.body);
const byReception = await pdf(reception, period);
check('Réception (sans paillasses) → 403', byReception.status === 403, byReception.body);
const reversed = await pdf(tech, { from: today, to: '2020-01-01' });
check('Période inversée → 400', reversed.status === 400, reversed.body);
const empty = await pdf(tech, { from: '2020-01-01', to: '2020-01-02' });
check('Aucune demande sur la période → 422 TRANSMISSION_LIST_EMPTY', empty.status === 422 && empty.body.details?.rule === 'TRANSMISSION_LIST_EMPTY', empty.body);

console.log(failures === 0 ? '\nTOUS LES CONTRÔLES SONT PASSÉS' : `\n${failures} ÉCHEC(S)`);
process.exit(failures === 0 ? 0 : 1);
