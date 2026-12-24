import { collectSampleSchema, isCollectionTooOld } from '@lims/shared';

const DAY = 24 * 3600_000;
const now = Date.parse('2026-12-24T12:00:00Z');

describe('Ancienneté de la date de prélèvement', () => {
  it('charge virale et EID : aucune limite', () => {
    expect(isCollectionTooOld(new Date(now - 400 * DAY), true, now)).toBe(false);
  });
  it('autres examens : 7 jours au plus', () => {
    expect(isCollectionTooOld(new Date(now - 6 * DAY), false, now)).toBe(false);
    expect(isCollectionTooOld(new Date(now - 8 * DAY), false, now)).toBe(true);
  });
  it('jamais dans le futur', () => {
    expect(collectSampleSchema.safeParse({ collectedAt: new Date(Date.now() + DAY).toISOString() }).success).toBe(false);
  });
});
