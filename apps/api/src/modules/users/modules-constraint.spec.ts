import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_MODULES } from '@lims/shared';

/** Chaque module ajouté à APP_MODULES doit aussi l'être, par une migration, dans la contrainte « users_modules_known ». */
describe('Contrainte users_modules_known', () => {
  it('accepte exactement les modules de l’application', () => {
    const dir = join(__dirname, '../../../prisma/migrations');
    const lists = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .flatMap((name) => [
        ...readFileSync(join(dir, name, 'migration.sql'), 'utf8').matchAll(
          /ADD CONSTRAINT "users_modules_known" CHECK \(\s*"modules" <@ ARRAY\[([^\]]*)\]/g,
        ),
      ]);
    const latest = lists.at(-1)?.[1] ?? '';
    const accepted = [...latest.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect([...accepted].sort()).toEqual([...APP_MODULES].sort());
  });
});
