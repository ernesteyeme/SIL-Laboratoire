// Test de fumée « modules visibles par utilisateur » (menu, écrans et API filtrés par rôles et par modules attribués).
// Base de TEST uniquement. Usage : node --env-file=.env scripts/smoke-test-modules.mjs [http://localhost:3000/api]
const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
const SEED_USERNAME = process.env.SEED_ADMIN_USERNAME ?? 'admin';
const RUN = Date.now().toString(36).slice(-5);
let failures = 0;
const check = (label, cond, extra) => {
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 500) : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const login = async (u, p) => {
  const r = await call('POST', '/auth/login', { body: { username: u, password: p } });
  return r.status === 200 ? r.body : null;
};
async function staff(admin, username, roles, modules) {
  const temp = 'Temp#Smoke2026';
  const finalPw = 'Final#Smoke2026';
  const c = await call('POST', '/users', { token: admin, body: { username, fullName: `Test ${username}`, roles, sectionIds: [], modules, temporaryPassword: temp } });
  if (c.status !== 201) throw new Error(`Création ${username} : ${JSON.stringify(c.body)}`);
  const t = (await login(username, temp)).accessToken;
  const cp = await call('POST', '/auth/change-password', { token: t, body: { currentPassword: temp, newPassword: finalPw, confirmPassword: finalPw } });
  return { token: cp.body.accessToken, user: cp.body.user, id: c.body.id, body: c.body };
}

const admin = (await login(SEED_USERNAME, ADMIN_PASSWORD)).accessToken;
const today = new Date().toISOString().slice(0, 10);

const full = await staff(admin, `caim.${RUN}`, ['CAISSE'], null);
check('Compte sans restriction : modules = null (tous ceux de ses rôles)', full.user.modules === null && full.body.modules === null, full.user);
const fin = await call('GET', `/finance/reports/cash-journal?from=${today}&to=${today}`, { token: full.token });
check('Caisse sans restriction : journal de caisse accessible', fin.status === 200, fin.body?.message);
const nc = await call('GET', '/quality-issues', { token: full.token });
check('Caisse : non-conformités retirées du rôle → 403', nc.status === 403, nc.body);

const only = await staff(admin, `caio.${RUN}`, ['CAISSE'], ['caisse']);
check('Compte limité au module Caisse', JSON.stringify(only.user.modules) === '["caisse"]', only.user);
const denied = await call('GET', `/finance/reports/cash-journal?from=${today}&to=${today}`, { token: only.token });
check('Module Finance non attribué → 403 avec le nom du module', denied.status === 403 && /Finance/.test(denied.body.message), denied.body);
const cs = await call('GET', '/cash-sessions', { token: only.token });
check('Module Caisse attribué → sessions de caisse accessibles', cs.status === 200, cs.body);
const audit = await call('GET', `/audit?entity=Route&pageSize=5`, { token: admin });
check('Refus consigné dans la piste d’audit', audit.body.items?.some((a) => a.reason?.includes('Module non attribué : finance')), audit.body.items?.map((a) => a.reason));

const upd = await call('PATCH', `/users/${only.id}`, { token: admin, body: { modules: ['caisse', 'finance'] } });
check('Ajout du module Finance', upd.status === 200 && upd.body.modules.includes('finance'), upd.body);
const now = await call('GET', `/finance/reports/cash-journal?from=${today}&to=${today}`, { token: only.token });
check('Effet immédiat (sans reconnexion)', now.status === 200, now.body?.message);
const foreign = await call('PATCH', `/users/${only.id}`, { token: admin, body: { modules: ['caisse', 'audit'] } });
check('Module hors des rôles ignoré', foreign.status === 200 && JSON.stringify(foreign.body.modules) === '["caisse"]', foreign.body?.modules);
const none = await call('PATCH', `/users/${only.id}`, { token: admin, body: { modules: [] } });
check('Aucun module → refusé', none.status === 422, none.body);
const back = await call('PATCH', `/users/${only.id}`, { token: admin, body: { modules: null } });
check('Retour à « tous les modules de ses rôles »', back.status === 200 && back.body.modules === null, back.body?.modules);

const adm = await staff(admin, `admm.${RUN}`, ['ADMIN'], ['caisse']);
check('Administrateur limité : garde toujours « Utilisateurs »', JSON.stringify(adm.user.modules.sort()) === '["caisse","utilisateurs"]', adm.user.modules);
const users = await call('GET', '/users?pageSize=1', { token: adm.token });
check('Administrateur limité : gestion des comptes accessible', users.status === 200, users.body);
const settings = await call('PUT', '/settings/lab', { token: adm.token, body: {} });
check('Administrateur limité : paramètres non attribués → 403', settings.status === 403, settings.body);

console.log(failures === 0 ? '\nTous les contrôles sont passés.' : `\n${failures} contrôle(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
