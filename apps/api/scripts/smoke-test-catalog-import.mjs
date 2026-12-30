// Test de fumée « import en masse du catalogue » (classeur Excel).
// Base de TEST uniquement, avec le catalogue de démarrage (pnpm db:seed:catalog).
// Usage : node --env-file=.env scripts/smoke-test-catalog-import.mjs [http://localhost:3000/api]
import ExcelJS from 'exceljs';

const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
const SEED_USERNAME = process.env.SEED_ADMIN_USERNAME ?? 'admin';
const RUN = Date.now().toString(36).slice(-4).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
let failures = 0;
const check = (label, cond, extra) => {
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 700) : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
    if (raw) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
}
const login = async (u, p) => (await call('POST', '/auth/login', { body: { username: u, password: p } })).body?.accessToken;
async function staff(admin, username, roles) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const sections = (await call('GET', '/catalog/sections', { token: admin })).body.filter((s) => s.isActive).map((s) => s.id);
  await call('POST', '/users', { token: admin, body: { username, fullName: `Test ${username}`, roles, sectionIds: sections, temporaryPassword: temp } });
  const t = await login(username, temp);
  return (await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } })).body.accessToken;
}

/** Classeur au format du modèle, à partir des lignes de chaque feuille. */
async function workbook(template, sheets) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(template);
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.getWorksheet(name);
    for (const r of rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

const admin = await login(SEED_USERNAME, ADMIN_PASSWORD);
const bio = await staff(admin, `bioi.${RUN.toLowerCase()}`, ['BIOLOGISTE']);

const empty = await call('GET', '/catalog/import/template', { token: admin, raw: true });
check('Modèle vide (.xlsx)', empty.status === 200 && empty.headers.get('content-type').includes('spreadsheetml') && empty.buffer.length > 5000, empty.status);
const full = await call('GET', '/catalog/import/template?prefill=true', { token: admin, raw: true });
const wbFull = new ExcelJS.Workbook();
await wbFull.xlsx.load(full.buffer);
check('Export du catalogue : 8 feuilles, examens présents', wbFull.worksheets.length === 8 && wbFull.getWorksheet('Examens').rowCount > 1, wbFull.worksheets.map((w) => w.name));
const denied = await call('GET', '/catalog/import/template', { token: bio, raw: true });
check('Biologiste : import réservé à l’administrateur → 403', denied.status === 403, denied.status);

const same = await call('POST', '/catalog/import/preview', { token: admin, body: { filename: 'export.xlsx', contentBase64: full.buffer.toString('base64'), mode: 'upsert' } });
check('Réimport de l’export : aucune erreur, rien à importer', same.status === 200 && same.body.errors.length === 0 && same.body.warnings.some((w) => /Rien à importer/.test(w.message)), same.body);

const sec = `S${RUN}`;
const ex1 = `AGHBS${RUN}`;
const ex2 = `FER${RUN}`;
const bad = await workbook(empty.buffer, {
  Examens: [[`BAD${RUN}`, 'Examen erroné', null, 'NEXISTEPAS', 'SERUM', 'abc', 24, null, null, null]],
  Paramètres: [[`ZZZ${RUN}`, 'P', 'P', 'Bizarre', null, null, null, null, null]],
});
const badRes = await call('POST', '/catalog/import/preview', { token: admin, body: { filename: 'faux.xlsx', contentBase64: bad, mode: 'create' } });
check('Fichier erroné : erreurs localisées (feuille, ligne, colonne)', badRes.status === 200 && badRes.body.errors.length >= 3 && badRes.body.errors.every((e) => e.sheet && e.row >= 2), badRes.body.errors);

const good = await workbook(empty.buffer, {
  Sections: [[sec, `Sérologie ${RUN}`, 35]],
  Examens: [
    [ex1, 'Antigène HBs', 'AgHBs', sec, 'SERUM', 6000, 24, null, null, 'Oui'],
    [ex2, 'Ferritine', null, 'BIOCH', 'SERUM', '15000', 48, 'À jeun', null, null],
  ],
  Paramètres: [
    [ex1, 'AGHBS', 'Antigène HBs', 'Liste de choix', null, null, 'Négatif;Positif;Indéterminé', 10, null],
    [ex2, 'FER', 'Ferritine', 'Numérique', 'ng/mL', 0, null, 10, null],
  ],
  'Valeurs de référence': [
    [ex1, 'AGHBS', 'Tous', null, null, null, null, null, null, null, 'Négatif', null],
    [ex2, 'FER', 'Hommes', 18, null, 'ans', 30, 400, null, null, null, null],
    [ex2, 'FER', 'Femmes', 18, null, 'ans', 15, 150, null, null, null, null],
    [ex2, 'FER', 'Tous', 0, 18, 'ans', 7, 140, null, null, null, null],
  ],
});
const prev = await call('POST', '/catalog/import/preview', { token: admin, body: { filename: 'serologie.xlsx', contentBase64: good, mode: 'create' } });
check('Vérification : 1 section, 2 examens, 2 paramètres, 4 valeurs à créer', prev.body.errors.length === 0 && prev.body.counts.sections.created === 1 && prev.body.counts.exams.created === 2 && prev.body.counts.parameters.created === 2 && prev.body.counts.ranges.created === 4, prev.body);
const exBefore = (await call('GET', `/catalog/exams?q=${ex1}&status=all`, { token: admin })).body;
check('Vérification : rien n’est enregistré', exBefore.total === 0, exBefore.total);
const noReason = await call('POST', '/catalog/import/apply', { token: admin, body: { filename: 'serologie.xlsx', contentBase64: good, mode: 'create' } });
check('Import sans motif → refusé', noReason.status === 422, noReason.body);
const applied = await call('POST', '/catalog/import/apply', { token: admin, body: { filename: 'serologie.xlsx', contentBase64: good, mode: 'create', reason: 'Catalogue sérologie validé (test)' } });
check('Import → appliqué', applied.status === 200 && applied.body.applied === true, applied.body);
const created = (await call('GET', `/catalog/exams?q=${ex2}&status=all`, { token: admin })).body.items[0];
const detail = (await call('GET', `/catalog/exams/${created.id}`, { token: admin })).body;
check('Examen importé actif, avec ses valeurs par sexe et âge', detail.isActive && detail.parameters[0].referenceRanges.length === 3 && detail.price === '15000.00', { active: detail.isActive, ranges: detail.parameters[0].referenceRanges.length, price: detail.price });
const again = await call('POST', '/catalog/import/preview', { token: admin, body: { filename: 'serologie.xlsx', contentBase64: good, mode: 'create' } });
check('Même fichier réimporté : rien à créer', again.body.counts.exams.created === 0 && again.body.counts.ranges.created === 0, again.body.counts);

const update = await workbook(empty.buffer, {
  Examens: [[ex2, 'Ferritine sérique', null, 'BIOCH', 'SERUM', 16000, 48, 'À jeun', null, null]],
  'Valeurs de référence': [[ex2, 'FER', 'Tous', null, null, null, 20, 300, null, null, null, null]],
});
const upd = await call('POST', '/catalog/import/apply', { token: admin, body: { filename: 'maj.xlsx', contentBase64: update, mode: 'upsert', reason: 'Révision des tarifs et normes (test)' } });
check('Mise à jour : examen modifié, 3 anciennes valeurs remplacées par 1', upd.body.applied && upd.body.counts.exams.updated === 1 && upd.body.counts.ranges.replaced === 3 && upd.body.counts.ranges.created === 1, upd.body.counts);
const after = (await call('GET', `/catalog/exams/${created.id}`, { token: admin })).body;
check('Tarif et valeurs à jour', after.price === '16000.00' && after.name === 'Ferritine sérique' && after.parameters[0].referenceRanges.length === 1, { price: after.price, name: after.name });
const audit = (await call('GET', `/audit?entity=Exam&pageSize=50`, { token: admin })).body;
check('Piste d’audit : motif de l’import', audit.items.some((a) => a.reason?.includes('Import du catalogue « maj.xlsx »')), audit.items.slice(0, 3).map((a) => a.reason));

const pan = `BIL${RUN}`;
const atb = `Z${RUN}`;
const both = await workbook(empty.buffer, {
  Bilans: [[pan, `Bilan test ${RUN}`, 18000, `${ex2};${ex1}`, 3, null]],
  Antibiotiques: [[atb, `Antibiotique test ${RUN}`, 'Famille test', null, null]],
});
const imp = await call('POST', '/catalog/import/apply', { token: admin, body: { filename: 'bilans.xlsx', contentBase64: both, mode: 'create', reason: 'Bilans et antibiotiques (test)' } });
check('Bilan et antibiotique importés ensemble', imp.body.applied && imp.body.counts.panels.created === 1 && imp.body.counts.antibiotics.created === 1, imp.body);
const panel = (await call('GET', '/catalog/panels?status=all', { token: admin })).body.find((p) => p.code === pan);
check('Bilan : prix et examens dans l’ordre du fichier', panel?.price === '18000.00' && panel.exams.map((e) => e.code).join() === `${ex2},${ex1}`, panel);
const drug = (await call('GET', '/antibiotics', { token: admin })).body.find((a) => a.code === atb);
check('Antibiotique présent et actif', drug?.isActive === true && drug.family === 'Famille test', drug);
const both2 = await workbook(empty.buffer, {
  Bilans: [[pan, `Bilan test ${RUN}`, 17000, `${ex1};${ex2}`, 3, null]],
  Antibiotiques: [[atb, `Antibiotique test ${RUN}`, 'Famille test', null, 'Non']],
});
const imp2 = await call('POST', '/catalog/import/apply', { token: admin, body: { filename: 'bilans2.xlsx', contentBase64: both2, mode: 'upsert', reason: 'Révision du bilan (test)' } });
const panel2 = (await call('GET', '/catalog/panels?status=all', { token: admin })).body.find((p) => p.code === pan);
check('Mise à jour : prix et ordre des examens du bilan', imp2.body.applied && panel2.price === '17000.00' && panel2.exams.map((e) => e.code).join() === `${ex1},${ex2}`, { c: imp2.body.counts, panel2 });
const drug2 = (await call('GET', '/antibiotics', { token: admin })).body.find((a) => a.code === atb);
check('Mise à jour : antibiotique désactivé', drug2.isActive === false, drug2);
const full2 = await call('GET', '/catalog/import/template?prefill=true', { token: admin, raw: true });
const same2 = await call('POST', '/catalog/import/preview', { token: admin, body: { filename: 'export2.xlsx', contentBase64: full2.buffer.toString('base64'), mode: 'upsert' } });
check('Réimport de l’export avec bilans et antibiotiques : rien à importer', same2.body.errors.length === 0 && same2.body.warnings.some((w) => /Rien à importer/.test(w.message)), same2.body);

const notXlsx = await call('POST', '/catalog/import/preview', { token: admin, body: { filename: 'x.xlsx', contentBase64: Buffer.from('bonjour, je ne suis pas un classeur Excel'.repeat(5)).toString('base64'), mode: 'create' } });
check('Fichier non Excel → refusé proprement', notXlsx.status === 422 && /xlsx/.test(notXlsx.body.message), notXlsx.body);

console.log(failures === 0 ? '\nTous les contrôles sont passés.' : `\n${failures} contrôle(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
