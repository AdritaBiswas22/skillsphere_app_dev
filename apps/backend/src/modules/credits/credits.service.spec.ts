import { CreditsService } from './credits.service.js';
import { LAUNCHED } from './launch.js';
import type { TeacherShare } from './settlement-split.js';

const S = '00000000-0000-7000-8000-000000000004';
const T = '00000000-0000-7000-8000-000000000001';
const L = '00000000-0000-7000-8000-000000000002';
const SHARES: TeacherShare[] = [0, 0.5, 1];

/** A transaction that answers the held-credits query and records writes. */
function fakeTx(held: number) {
  const reads: string[] = [];
  const writes: { sql: string; values: unknown[] }[] = [];
  const tx = {
    $queryRaw: vi.fn((s: TemplateStringsArray) => {
      reads.push(s.join('?'));
      return Promise.resolve([{ held }]);
    }),
    $executeRaw: vi.fn((s: TemplateStringsArray, ...values: unknown[]) => {
      writes.push({ sql: s.join('?'), values });
      return Promise.resolve(1);
    }),
  };
  return { tx: tx as never, reads, writes };
}

/** The ledger rows settle() wrote, as type → [available, held] changes. */
const rows = (writes: { values: unknown[] }[]) =>
  writes.map(({ values }) => ({
    user: values[0],
    type: values[2],
    available: values[3],
    held: values[4],
    key: values[5],
  }));

describe.runIf(LAUNCHED)('CreditsService payout and settle', () => {
  const credits = new CreditsService();

  it('payout() reads the held credits and writes nothing', async () => {
    const { tx, reads, writes } = fakeTx(3);
    expect(await credits.payout(tx, S, 0.5)).toEqual({
      held: 3,
      toLearner: 1.5,
      toTeacher: 1.5,
    });
    expect(reads).toHaveLength(1);
    expect(reads[0]).toContain('SUM(held_change)');
    expect(writes).toEqual([]);
  });

  it.each([0, 0.25, 0.75, 1, 3, 4])(
    'settle() pays out exactly what payout() previewed (held %s)',
    async (held) => {
      for (const share of SHARES) {
        const preview = await credits.payout(fakeTx(held).tx, S, share);
        const { tx, writes } = fakeTx(held);
        const paid = await credits.settle(
          tx,
          { id: S, learnerId: L, teacherId: T },
          share,
          'resolve',
        );
        expect(paid).toEqual({
          toLearner: preview.toLearner,
          toTeacher: preview.toTeacher,
        });
        const written = rows(writes);
        const refund = written.find((r) => r.type === 'REFUND');
        const transfer = written.find((r) => r.type === 'TRANSFER');
        const settlement = written.find((r) => r.type === 'SETTLEMENT');
        expect(refund?.available ?? 0).toBe(preview.toLearner);
        expect(transfer?.available ?? 0).toBe(preview.toTeacher);
        expect(settlement?.held ?? 0).toBe(
          preview.toTeacher === 0 ? 0 : -preview.toTeacher,
        );
        // Everything held is paid out, nothing more.
        const heldAfter = written.reduce(
          (sum, r) => sum + Number(r.held),
          held,
        );
        expect(heldAfter).toBe(0);
        expect(written.map((r) => r.key)).toEqual(
          [
            preview.toLearner > 0 && `resolve:${S}:refund`,
            preview.toTeacher > 0 && `resolve:${S}:settlement`,
            preview.toTeacher > 0 && `resolve:${S}:transfer`,
          ].filter(Boolean),
        );
      }
    },
  );
});

describe.runIf(!LAUNCHED)('CreditsService payout before the launch', () => {
  it('previews and pays out nothing', async () => {
    const credits = new CreditsService();
    const { tx, reads, writes } = fakeTx(1);
    expect(await credits.payout(tx, S, 1)).toEqual({
      held: 0,
      toLearner: 0,
      toTeacher: 0,
    });
    expect(reads).toEqual([]);
    expect(writes).toEqual([]);
  });
});
