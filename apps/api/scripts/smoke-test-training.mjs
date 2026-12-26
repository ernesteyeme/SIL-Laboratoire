// Test de fumée du module Formation : leçons par rôle, quiz corrigé par le serveur, habilitation et retrait.
// Usage : node --env-file=.env scripts/smoke-test-training.mjs [http://localhost:3000/api]
// Attention : crée des comptes. Jamais en production.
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


const admin = await login(SEED_USERNAME, ADMIN_PASSWORD);
const tech = await createStaff(admin, `forma.${RUN}`, ['TECHNICIEN'], ['HEMATO']);
const quality = await createStaff(admin, `formq.${RUN}`, ['QUALITE']);
const clerk = await createStaff(admin, `formd.${RUN}`, ['DATA_CLERK'], ['BIOMOL']);

console.log('\n— Leçons');
const mine = async (token) => (await call('GET', '/training/me', { token })).body;
const t0 = await mine(tech);
check('Technicien : ses leçons seulement, toutes exigées', t0.lessons.length === t0.required && t0.lessons.some((l) => l.id === 'resultats') && !t0.lessons.some((l) => l.id === 'caisse'), t0.lessons.map((l) => l.id));
check('Aucune bonne réponse envoyée au navigateur', !/"answer"|"why"/.test(JSON.stringify(t0)));
const c0 = await mine(clerk);
check('Data clerk : bons CV/EID, pas la saisie des résultats', c0.lessons.some((l) => l.id === 'bons-cv-eid') && !c0.lessons.some((l) => l.id === 'resultats'));
const q0 = await mine(quality);
check('Qualité : voit aussi les leçons des autres métiers, non exigées', q0.lessons.some((l) => l.id === 'caisse' && !l.required));

console.log('\n— Quiz');
const send = (token, id, answers) => call('POST', `/training/lessons/${id}/attempts`, { token, body: { answers } });
check('Réponses incomplètes → 422', (await send(tech, 'bases', [0])).status === 422);
check('Leçon d’un autre métier → 404', (await send(tech, 'caisse', [0, 0, 0, 0, 0])).status === 404);
// Le test retrouve les réponses comme un utilisateur : en essayant.
async function pass(token, id) {
  const best = [];
  for (let k = 0; k < 3; k++) {
    const r = await send(token, id, [k, k, k, k, k]);
    r.body.corrections.forEach((c, i) => { if (c.correct) best[i] = k; });
    if (!r.body.passed && r.body.corrections.some((c) => c.answer !== null || c.why !== null)) check('Échec : bonne réponse non révélée', false, r.body);
  }
  return send(token, id, best);
}
const first = await pass(tech, 'bases');
check('Toutes les bonnes réponses → réussie, avec explications', first.body.passed && first.body.score === 5 && first.body.corrections.every((c) => c.why), first.body);
const fail = await send(tech, 'resultats', [0, 0, 1, 0, 1]);
check('Moins de 4 sur 5 → non réussie', fail.status === 200 && fail.body.passed === false, fail.body);
const t1 = await mine(tech);
check('État : une réussie, une à refaire', t1.passed === 1 && t1.lessons.find((l) => l.id === 'resultats').status === 'FAILED');

console.log('\n— Habilitation');
const users = (await call('GET', '/training/progress', { token: quality })).body;
const uid = (name) => users.find((u) => u.user.username === `${name}.${RUN}`).user.id;
check('Suivi refusé au technicien → 403', (await call('GET', '/training/progress', { token: tech })).status === 403);
const grant = (token, id) => call('POST', `/training/users/${id}/authorizations`, { token, body: { note: 'NFS saisie et validée sans aide' } });
const early = await grant(quality, uid('forma'));
check('Leçons manquantes → 422 TRAINING_INCOMPLETE', early.status === 422 && JSON.stringify(early.body).includes('TRAINING_INCOMPLETE'), early.body);
for (const l of t1.lessons.filter((x) => x.status !== 'PASSED')) await pass(tech, l.id);
check('Technicien : toutes les leçons réussies', (await mine(tech)).passed === t0.required);
check('Délivrer refusé au technicien → 403', (await grant(tech, uid('forma'))).status === 403);
check('Se l’accorder à soi-même → 422', (await grant(quality, uid('formq'))).status === 422);
const ok = await grant(quality, uid('forma'));
check('Délivrée par la qualité → 201, 12 mois, service noté', ok.status === 201 && ok.body.sections.length === 1 && Date.parse(ok.body.expiresAt) - Date.now() > 360 * 86400_000, ok.body);
check('Technicien habilité', (await mine(tech)).authorizationStatus === 'VALID');
check('L’agent lit sa propre attestation', (await call('GET', `/training/authorizations/${ok.body.id}`, { token: tech })).status === 200);
check('Un autre agent ne la lit pas → 404', (await call('GET', `/training/authorizations/${ok.body.id}`, { token: clerk })).status === 404);
const bio = await allSectionIds(admin, ['TECHNICIEN'], ['HEMATO', 'BIOCH']);
await call('PATCH', `/users/${uid('forma')}`, { token: admin, body: { sectionIds: bio } });
const changed = (await call('GET', '/training/progress', { token: admin })).body.find((u) => u.user.id === uid('forma'));
check('Nouveau service → habilitation à revoir', changed.authorizationStatus === 'ROLE_CHANGED', changed);
const rev = await call('POST', `/training/authorizations/${ok.body.id}/revoke`, { token: admin, body: { reason: 'Changement de service' } });
check('Retrait avec motif → 200', rev.status === 200 && !!rev.body.revokedAt, rev.body);
check('Second retrait → 422', (await call('POST', `/training/authorizations/${ok.body.id}/revoke`, { token: admin, body: { reason: 'Encore une fois' } })).status === 422);
const audit = await call('GET', '/audit?entity=TrainingAuthorization&pageSize=10', { token: admin });
check('Piste d’audit : délivrance et retrait', audit.status === 200 && JSON.stringify(audit.body).includes(ok.body.id), audit.body);

console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTOUS LES CONTRÔLES SONT PASSÉS');
process.exit(failures ? 1 : 0);
