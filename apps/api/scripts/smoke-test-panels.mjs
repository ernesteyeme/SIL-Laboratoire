// Test de fumée des bilans (groupes d’examens demandés en une fois, à prix forfaitaire).
// À lancer APRÈS smoke-test.mjs sur une base de TEST avec le catalogue de démarrage (pnpm db:seed:catalog).
// Usage : node --env-file=.env scripts/smoke-test-panels.mjs [http://localhost:3000/api]
// Attention : crée des données et modifie un paramètre du laboratoire (rétabli à la fin). Jamais en production.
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

// Habilitations par service (1.8.0) : les techniciens/biologistes de test reçoivent tous les services actifs.
async function allSectionIds(adminToken, roles) {
  if (!roles.some((r) => r === 'TECHNICIEN' || r === 'BIOLOGISTE')) return [];
  const s = await call('GET', '/catalog/sections', { token: adminToken });
  return s.body.filter((x) => x.isActive).map((x) => x.id);
}
async function createStaff(adminToken, username, roles) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const c = await call('POST', '/users', { token: adminToken, body: { username, fullName: `Test ${username}`, roles, sectionIds: await allSectionIds(adminToken, roles), temporaryPassword: temp } });
  if (c.status !== 201) throw new Error(`Création ${username} : ${JSON.stringify(c.body)}`);
  const t = await login(username, temp);
  const cp = await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } });
  return cp.body.accessToken;
}

const syl = ['ka', 'mbu', 'lu', 'tshi', 'ngo', 'mwa', 'ba', 'ki', 'se', 'zo', 'ny', 'ra', 'fu', 'do'];
const word = () => { const w = Array.from({ length: 4 }, () => syl[Math.floor(Math.random() * syl.length)]).join(''); return w[0].toUpperCase() + w.slice(1); };
const num = (s) => Number(s);


const admin = await login(SEED_USERNAME, ADMIN_PASSWORD);
const reception = await createStaff(admin, `recb.${RUN}`, ['RECEPTION']);
const tech = await createStaff(admin, `tecb.${RUN}`, ['TECHNICIEN']);
const bio = await createStaff(admin, `biob.${RUN}`, ['BIOLOGISTE']);

const settings0 = (await call('GET', '/settings/lab', { token: admin })).body;
const restoreSettings = () => { const { updatedAt, secondaryCurrency, ...rest } = settings0; return call('PUT', '/settings/lab', { token: admin, body: rest }); };
{
  const { updatedAt, secondaryCurrency, ...rest } = settings0;
  await call('PUT', '/settings/lab', { token: admin, body: { ...rest, secondaryCurrencyEnabled: false, priceCurrency: null, requirePaymentBeforeCollection: false } });
}

// Trois examens actifs du catalogue de démarrage (si possible du même service)
const active = (await call('GET', '/catalog/exams?pageSize=100', { token: reception })).body.items.filter((e) => e.isActive);
const bySection = Object.values(Object.groupBy(active, (e) => e.section.id)).sort((a, b) => b.length - a.length)[0];
if (!bySection || bySection.length < 3) throw new Error('Il faut au moins 3 examens actifs dans un même service (pnpm db:seed:catalog).');
const [e1, e2, e3] = bySection;
const other = active.find((e) => ![e1.id, e2.id, e3.id].includes(e.id));

// ---------------------------------------------------------------- Catalogue
console.log('\n— Bilans au catalogue');
const code = `BIL${RUN}`.toUpperCase().slice(0, 20);
const body = { code, name: 'Bilan de test', price: '10000', examIds: [e1.id, e2.id, e3.id] };
const byTech = await call('POST', '/catalog/panels', { token: tech, body });
check('Technicien ne crée pas de bilan → 403', byTech.status === 403, byTech.body);
const one = await call('POST', '/catalog/panels', { token: reception, body: { ...body, examIds: [e1.id] } });
check('Bilan à un seul examen → 400', one.status === 400, one.body);
const panel = await call('POST', '/catalog/panels', { token: reception, body });
check('Réception crée un bilan → 201, 3 examens, actif', panel.status === 201 && panel.body.exams.length === 3 && panel.body.isActive, panel.body);
const dup = await call('POST', '/catalog/panels', { token: reception, body });
check('Code de bilan en double → 409', dup.status === 409, dup.body);
const techView = await call('GET', '/catalog/panels', { token: tech });
check('Technicien voit les bilans sans tarif', techView.status === 200 && techView.body.find((p) => p.id === panel.body.id)?.price === null, techView.body);
const recPrice = await call('PATCH', `/catalog/panels/${panel.body.id}`, { token: reception, body: { price: '9000' } });
check('Réception ne modifie pas le tarif d’un bilan existant → 403', recPrice.status === 403, recPrice.body);
const bioRename = await call('PATCH', `/catalog/panels/${panel.body.id}`, { token: bio, body: { name: 'Bilan de test (renommé)' } });
check('Biologiste renomme le bilan → 200', bioRename.status === 200 && bioRename.body.name === 'Bilan de test (renommé)', bioRename.body);

// ---------------------------------------------------------------- Demande
console.log('\n— Demande avec un bilan');
const patient = (await call('POST', '/patients', { token: reception, body: { lastName: word(), middleName: word(), firstName: word(), sex: 'FEMALE', birthDate: '1985-07-01' } })).body;
const twice = await call('POST', '/orders', { token: reception, body: { patientId: patient.id, examIds: [e1.id], panelIds: [panel.body.id] } });
check('Examen déjà compris dans le bilan → 422 EXAM_ALREADY_IN_PANEL', twice.status === 422 && twice.body.details?.rule === 'EXAM_ALREADY_IN_PANEL', twice.body);
const order = await call('POST', '/orders', { token: reception, body: { patientId: patient.id, examIds: other ? [other.id] : [], panelIds: [panel.body.id] } });
check('Demande bilan + examen seul → 201', order.status === 201, order.body);
const items = order.body.items ?? [];
const panelItems = items.filter((i) => i.panelName);
check('Le bilan crée 3 examens distincts rattachés au bilan', panelItems.length === 3 && panelItems.every((i) => i.unitPrice === '0.00'), items);
const invoice = await call('GET', `/invoices/${order.body.invoice.id}`, { token: reception });
const lines = invoice.body.lines ?? [];
const otherPrice = other ? Number(other.price) : 0;
check('Facture : une ligne pour le bilan au prix forfaitaire (+ l’examen seul)', lines.length === (other ? 2 : 1) && lines.some((l) => l.label.includes(code) && l.amount === '10000.00'), lines);
check('Total de la facture = forfait + examen seul', Number(invoice.body.totalAmount) === 10000 + otherPrice, invoice.body.totalAmount);
const techOrder = await call('GET', `/orders/${order.body.id}`, { token: tech });
check('Le technicien voit les examens du bilan séparément', techOrder.status === 200 && techOrder.body.items.filter((i) => i.panelName).length === 3, techOrder.body.items);

const inactive = await call('PATCH', `/catalog/panels/${panel.body.id}`, { token: bio, body: { isActive: false, reason: 'Test de désactivation' } });
check('Désactivation du bilan avec motif → 200', inactive.status === 200 && inactive.body.isActive === false, inactive.body);
const orderInactive = await call('POST', '/orders', { token: reception, body: { patientId: patient.id, panelIds: [panel.body.id] } });
check('Bilan inactif non commandable → 422 PANEL_UNAVAILABLE', orderInactive.status === 422 && orderInactive.body.details?.rule === 'PANEL_UNAVAILABLE', orderInactive.body);

await restoreSettings();
console.log(failures === 0 ? '\nTOUS LES CONTRÔLES SONT PASSÉS' : `\n${failures} ÉCHEC(S)`);
process.exit(failures === 0 ? 0 : 1);
