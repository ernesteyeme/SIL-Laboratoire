// Test de fumée « Remise à zéro des données » : droits, confirmations, vidage, archive, audit, numérotation.
// VIDE la base visée. Base de TEST uniquement, jamais en production.
// Usage : node --env-file=.env scripts/smoke-test-activity-reset.mjs [http://localhost:3000/api]
const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN = process.env.SEED_ADMIN_USERNAME ?? 'admin';
const PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
const RUN = Date.now().toString(36).slice(-5);
let failures = 0;
const check = (label, cond, extra) => {
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 600) : ''}`);
  if (!cond) failures++;
};
async function call(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const login = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body?.accessToken;
const changePassword = async (token, currentPassword, newPassword) =>
  (await call('POST', '/auth/change-password', token, { currentPassword, newPassword, confirmPassword: newPassword })).body.accessToken;

const admin = (await login(ADMIN, PASSWORD)) ?? (await changePassword(await login(ADMIN, process.env.SEED_ADMIN_PASSWORD), process.env.SEED_ADMIN_PASSWORD, PASSWORD));
const staff = { username: `raz.${RUN}`, fullName: 'Test réception', roles: ['RECEPTION'], sectionIds: [], temporaryPassword: 'Temp#Smoke2026' };
await call('POST', '/users', admin, staff);
const reception = await changePassword(await login(staff.username, staff.temporaryPassword), staff.temporaryPassword, 'Final#Smoke2026');

const newPatient = () => call('POST', '/patients', admin, { lastName: 'ESSAI', firstName: RUN, sex: 'FEMALE', birthDate: '1990-01-01' });
const first = await newPatient();
check('Patient de test créé', first.status === 201, first);
const reset = (token, body) => call('POST', '/settings/activity-data/reset', token, body);
const good = { confirmation: 'VIDER', reason: 'Test de fumée', password: PASSWORD };

const agent = await call('POST', '/payroll/agents', admin, { fullName: `Agent ${RUN}`, bonusPercent: '10', hiredOn: '2020-01-01' });
check('Agent de paie créé', agent.status === 201, agent);
const agentsBefore = (await call('GET', '/payroll/agents', admin)).body;
check('Réception : comptage refusé', (await call('GET', '/settings/activity-data', reception)).status === 403);
check('Réception : remise à zéro refusée', (await reset(reception, { ...good, password: 'Final#Smoke2026' })).status === 403);
check('Sans connexion : refusé', (await reset(null, good)).status === 401);
check('Mot de confirmation exigé', (await reset(admin, { ...good, confirmation: 'vider' })).status === 400);
check('Motif exigé', (await reset(admin, { ...good, reason: '' })).status === 400);
check('Mauvais mot de passe refusé', (await reset(admin, { ...good, password: 'faux' })).body?.code === 'CURRENT_PASSWORD_INVALID');
const before = (await call('GET', '/settings/activity-data', admin)).body;
check('Rien n’a été supprimé par les refus', before.patients >= 1, before);

const done = await reset(admin, good);
check('Remise à zéro acceptée', done.status === 200 && /^raz_\d{8}_\d{6}$/.test(done.body.archive), done);
check('Comptes rendus par l’API', JSON.stringify(done.body?.deleted) === JSON.stringify(before), done.body);
const after = (await call('GET', '/settings/activity-data', admin)).body;
check('Il ne reste que la trace de la remise à zéro', after.total === 1 && after.auditEntries === 1, after);
const agentsAfter = (await call('GET', '/payroll/agents', admin)).body;
check('Agents de paie et pourcentages conservés', agentsAfter.length === agentsBefore.length && agentsAfter.some((a) => a.id === agent.body.id && Number(a.bonusPercent) === 10), agentsAfter);
check('Avances et journal de paie vides', (await call('GET', '/payroll/advances', admin)).body.length === 0 && (await call('GET', '/payroll/audit', admin)).body.total === 0);
check('Utilisateurs conservés', (await call('GET', '/auth/me', reception)).status === 200);
const audit = (await call('GET', '/audit?entity=Database', admin)).body;
check('Trace dans la piste d’audit', audit.items?.[0]?.entityId === done.body.archive && audit.items[0].actorUsername === ADMIN, audit);
check('Chaîne d’audit intacte', (await call('GET', '/audit/verify', admin)).body?.valid === true);
check('L’ancienne piste est désignée par son empreinte', /^[0-9a-f]{64}$/.test(audit.items?.[0]?.before?.auditLastHash ?? ''), audit.items?.[0]);
const nextAgent = await call('POST', '/payroll/agents', admin, { fullName: `Agent bis ${RUN}`, bonusPercent: '5', hiredOn: '2020-01-01' });
check('Nouvel agent : matricule non déjà attribué', nextAgent.status === 201 && !agentsBefore.some((a) => a.matricule === nextAgent.body.matricule), nextAgent);
const again = await newPatient();
check('La numérotation repart à 1', again.status === 201 && /0*1$/.test(again.body.code), again.body?.code);

console.log(failures ? `\n${failures} échec(s)` : '\nTout est conforme.');
console.log(`Archive : ${done.body?.archive}`);
process.exit(failures ? 1 : 0);
