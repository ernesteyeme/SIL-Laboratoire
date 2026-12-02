// Test de fumée « format du code patient » choisi par l'administrateur.
// Base de TEST uniquement (le format est rétabli à la fin). Usage : node --env-file=.env scripts/smoke-test-patient-code.mjs
const BASE = process.argv[2] ?? 'http://localhost:3000/api';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'NouveauAdmin#2026';
let failures = 0;
const check = (label, cond, extra) => {
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 500) : ''}`);
  if (!cond) failures++;
};
async function call(method, path, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const admin = (await call('POST', '/auth/login', { body: { username: process.env.SEED_ADMIN_USERNAME ?? 'admin', password: ADMIN_PASSWORD } })).body.accessToken;
const syl = ['ka', 'mbu', 'lu', 'tshi', 'ngo', 'mwa', 'ba', 'ki', 'se', 'zo'];
const word = () => { const w = Array.from({ length: 4 }, () => syl[Math.floor(Math.random() * syl.length)]).join(''); return w[0].toUpperCase() + w.slice(1); };
const newPatient = () => call('POST', '/patients', { token: admin, body: { lastName: word(), firstName: word(), sex: 'FEMALE', birthDate: `19${50 + Math.floor(Math.random() * 49)}-0${1 + Math.floor(Math.random() * 9)}-1${Math.floor(Math.random() * 9)}` } });

const s0 = (await call('GET', '/settings/lab', { token: admin })).body;
check('Paramètres : format et prochain code exposés', s0.patientCodePattern && s0.patientCodeReset && s0.nextPatientCode, s0);
const p1 = await newPatient();
check('Le patient reçoit le code annoncé', p1.status === 201 && p1.body.code === s0.nextPatientCode, [p1.body?.code, s0.nextPatientCode]);

const { updatedAt: _u, secondaryCurrency: _s, nextPatientCode: _n, ...base } = s0;
const year = new Date().toLocaleDateString('en-CA', { timeZone: s0.timezone }).slice(0, 4);
const bad = await call('PUT', '/settings/lab', { token: admin, body: { ...base, patientCodePattern: 'KIN-{NNNNN}', patientCodeReset: 'YEARLY' } });
check('Remise annuelle sans année dans le format → 400', bad.status === 400 && JSON.stringify(bad.body).includes('année'), bad.body);
const noSeq = await call('PUT', '/settings/lab', { token: admin, body: { ...base, patientCodePattern: 'KIN-{AAAA}', patientCodeReset: 'NEVER' } });
check('Format sans numéro d’ordre → 400', noSeq.status === 400, noSeq.body);
const tag = String.fromCharCode(65 + Math.floor(Math.random() * 26)) + String.fromCharCode(65 + Math.floor(Math.random() * 26));
const ok = await call('PUT', '/settings/lab', { token: admin, body: { ...base, patientCodePattern: `kin${tag}/{aaaa}/{nnnnn}`, patientCodeReset: 'YEARLY' } });
check('Nouveau format accepté (minuscules converties)', ok.status === 200 && ok.body.patientCodePattern === `KIN${tag}/{AAAA}/{NNNNN}` && ok.body.nextPatientCode === `KIN${tag}/${year}/00001`, ok.body);
const p2 = await newPatient();
const p3 = await newPatient();
check('Codes au nouveau format, numérotés sans trou', p2.body.code === `KIN${tag}/${year}/00001` && p3.body.code === `KIN${tag}/${year}/00002`, [p2.body.code, p3.body.code]);
const old = await call('GET', `/patients/${p1.body.id}`, { token: admin });
check('Les dossiers existants gardent leur code', old.body.code === p1.body.code, old.body.code);
const audit = await call('GET', '/audit?entity=LabSettings&pageSize=5', { token: admin });
check('Changement de format tracé dans l’audit', audit.body.items.some((a) => a.reason?.includes('patientCodePattern')), audit.body.items.map((a) => a.reason));

const back = await call('PUT', '/settings/lab', { token: admin, body: { ...base } });
check('Format d’origine rétabli', back.status === 200 && back.body.patientCodePattern === s0.patientCodePattern, back.body?.patientCodePattern);
const p4 = await newPatient();
check('Reprise de la numérotation d’origine', p4.body.code.startsWith(s0.patientCodePattern.split('{')[0]) && p4.body.code > p1.body.code, [p4.body.code, p1.body.code]);

console.log(failures === 0 ? '\nTous les contrôles sont passés.' : `\n${failures} contrôle(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
