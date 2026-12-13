import { splitHeld, type TeacherShare } from './settlement-split.js';

const SHARES: TeacherShare[] = [0, 0.5, 1];
/** Every amount a session can hold: 0 to 10 credits in quarters. */
const HELD = Array.from({ length: 41 }, (_, i) => i / 4);

describe('splitHeld', () => {
  it.each(SHARES)(
    'teacher share %s: pays out exactly what is held, nothing rounded',
    (share) => {
      for (const held of HELD) {
        const { toLearner, toTeacher } = splitHeld(held, share);
        expect(toLearner + toTeacher).toBe(held);
        expect(toTeacher).toBe(held * share);
        expect(toLearner).toBe(held - held * share);
        expect(toLearner).toBeGreaterThanOrEqual(0);
        expect(toTeacher).toBeGreaterThanOrEqual(0);
        // Eighths of a credit at most: exact in DECIMAL(10,3) as well.
        expect(Number.isInteger(toLearner * 8)).toBe(true);
        expect(Number.isInteger(toTeacher * 8)).toBe(true);
        expect(Number(toTeacher.toFixed(3))).toBe(toTeacher);
        expect(Number(toLearner.toFixed(3))).toBe(toLearner);
      }
    },
  );

  it('splits the amounts of the approved table exactly', () => {
    expect(splitHeld(1, 0)).toEqual({ toLearner: 1, toTeacher: 0 });
    expect(splitHeld(1, 0.5)).toEqual({ toLearner: 0.5, toTeacher: 0.5 });
    expect(splitHeld(1, 1)).toEqual({ toLearner: 0, toTeacher: 1 });
    expect(splitHeld(0.25, 0.5)).toEqual({
      toLearner: 0.125,
      toTeacher: 0.125,
    });
    expect(splitHeld(3, 0.5)).toEqual({ toLearner: 1.5, toTeacher: 1.5 });
    expect(splitHeld(0.75, 0.5)).toEqual({
      toLearner: 0.375,
      toTeacher: 0.375,
    });
    expect(splitHeld(0, 0.5)).toEqual({ toLearner: 0, toTeacher: 0 });
  });
});
