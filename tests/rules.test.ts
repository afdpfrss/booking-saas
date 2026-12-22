import { describe, expect, it } from 'vitest';
import { canCustomerCancel, cellsFor, checkBookable, computeSlots, weekStart, type ShopRules } from '../src/shared/rules';
import { jstNow } from '../src/shared/time';

const rules: ShopRules = { slotStepMin: 30, minLeadMin: 60, maxAdvanceDays: 60, cancelDeadlineHours: 24 };
// 2026-12-22(火)10:00 JST = 2026-12-22T01:00:00Z
const now = jstNow(new Date('2026-12-22T01:00:00Z'));
const open = { openMin: 10 * 60, closeMin: 19 * 60 };

describe('日本時間の計算', () => {
  it('UTC の夜は日本時間の翌日になる', () => {
    expect(jstNow(new Date('2026-12-22T16:00:00Z')).date).toBe('2026-12-23');
    expect(jstNow(new Date('2026-12-22T01:30:00Z'))).toMatchObject({ date: '2026-12-22', minutes: 630 });
  });
  it('週の開始は月曜', () => {
    expect(weekStart('2026-12-22')).toBe('2026-12-21');
    expect(weekStart('2026-12-27')).toBe('2026-12-21');
  });
});

describe('枠の計算', () => {
  it('開始 10:00・60 分は 15 分枠 4 つ', () => {
    expect(cellsFor(600, 60)).toEqual([40, 41, 42, 43]);
  });
  it('営業時間内の開始だけを返し、閉店時刻をまたぐ枠は出さない', () => {
    const { slots } = computeSlots({ date: '2026-12-24', durationMin: 120, hours: open, isHoliday: false, occupied: new Set(), rules, now });
    expect(slots[0].start).toBe(600);
    expect(slots.at(-1)!.start).toBe(17 * 60); // 17:00 開始 → 19:00 終了
  });
  it('90 分メニューは直前の枠が重なれば埋まる', () => {
    const occupied = new Set(cellsFor(12 * 60, 60));
    const { slots } = computeSlots({ date: '2026-12-24', durationMin: 90, hours: open, isHoliday: false, occupied, rules, now });
    const by = (m: number) => slots.find((s) => s.start === m)!;
    expect(by(10 * 60).available).toBe(true); // 10:00-11:30
    expect(by(10 * 60 + 30).available).toBe(true); // 10:30-12:00 は 12:00 の手前で終わる
    expect(by(11 * 60).available).toBe(false); // 11:00-12:30 は重なる
    expect(by(13 * 60).available).toBe(true); // 13:00 から空き
  });
  it('当日は直前(60 分以内)と過去の時刻は選べない', () => {
    const { slots } = computeSlots({ date: '2026-12-22', durationMin: 60, hours: open, isHoliday: false, occupied: new Set(), rules, now });
    const by = (m: number) => slots.find((s) => s.start === m)!;
    expect(by(10 * 60).reason).toBe('lead'); // ちょうど今の時刻は直前扱い
    expect(by(9 * 60 + 30)).toBeUndefined(); // 開店前の枠は出ない
    expect(by(10 * 60 + 30).available).toBe(false);
    expect(by(11 * 60).available).toBe(true);
  });
  it('休業日・定休日・過去・先すぎる日は枠なし', () => {
    const base = { durationMin: 60, occupied: new Set<number>(), rules, now };
    expect(computeSlots({ ...base, date: '2026-12-24', hours: open, isHoliday: true }).status).toBe('holiday');
    expect(computeSlots({ ...base, date: '2026-12-24', hours: { openMin: null, closeMin: null }, isHoliday: false }).status).toBe('closed');
    expect(computeSlots({ ...base, date: '2026-12-21', hours: open, isHoliday: false }).status).toBe('past');
    expect(computeSlots({ ...base, date: '2027-03-01', hours: open, isHoliday: false }).status).toBe('too_far');
    expect(computeSlots({ ...base, date: '2026-02-30', hours: open, isHoliday: false }).status).toBe('invalid');
  });
});

describe('予約できるか(重複・営業時間)', () => {
  const base = { date: '2026-12-24', durationMin: 60, hours: open, isHoliday: false, occupied: new Set<number>(), rules, now };
  it('営業時間内なら OK', () => expect(checkBookable({ ...base, startMin: 600 }).ok).toBe(true));
  it('開店前・閉店をまたぐ予約は不可', () => {
    expect(checkBookable({ ...base, startMin: 9 * 60 })).toMatchObject({ ok: false, code: 'hours' });
    expect(checkBookable({ ...base, startMin: 18 * 60 + 30 })).toMatchObject({ ok: false, code: 'hours' });
  });
  it('枠が 1 つでも重なれば不可、隣り合うだけなら OK', () => {
    const occupied = new Set(cellsFor(12 * 60, 60));
    expect(checkBookable({ ...base, startMin: 12 * 60 + 30, occupied })).toMatchObject({ ok: false, code: 'taken' });
    expect(checkBookable({ ...base, startMin: 11 * 60 + 30, occupied })).toMatchObject({ ok: false, code: 'taken' });
    expect(checkBookable({ ...base, startMin: 11 * 60, occupied }).ok).toBe(true);
    expect(checkBookable({ ...base, startMin: 13 * 60, occupied }).ok).toBe(true);
  });
  it('刻みが違う開始時刻は不可', () => expect(checkBookable({ ...base, startMin: 615 })).toMatchObject({ ok: false }));
  it('休業日は不可', () => expect(checkBookable({ ...base, startMin: 600, isHoliday: true })).toMatchObject({ ok: false, code: 'day' }));
  it('直前すぎる予約は不可', () => {
    expect(checkBookable({ ...base, date: '2026-12-22', startMin: 10 * 60 + 30 })).toMatchObject({ ok: false, code: 'lead' });
    expect(checkBookable({ ...base, date: '2026-12-22', startMin: 11 * 60 }).ok).toBe(true);
  });
});

describe('キャンセル期限', () => {
  const b = (date: string, startMin: number, status = 'confirmed') => ({ date, startMin, status });
  it('開始の 24 時間前までは可、それより後は不可', () => {
    // 現在 12/22 10:00。12/23 10:00 開始はちょうど 24 時間前 → 可
    expect(canCustomerCancel(b('2026-12-23', 600), rules, now).ok).toBe(true);
    expect(canCustomerCancel(b('2026-12-23', 570), rules, now)).toMatchObject({ ok: false });
    expect(canCustomerCancel(b('2026-12-22', 900), rules, now)).toMatchObject({ ok: false });
  });
  it('開始後・キャンセル済みは不可', () => {
    expect(canCustomerCancel(b('2026-12-22', 540), rules, now)).toMatchObject({ ok: false });
    expect(canCustomerCancel(b('2026-12-30', 600, 'cancelled'), rules, now)).toMatchObject({ ok: false });
  });
  it('店ごとに期限を変えられる(12 時間)', () => {
    expect(canCustomerCancel(b('2026-12-22', 22 * 60), { cancelDeadlineHours: 12 }, now).ok).toBe(true);
    expect(canCustomerCancel(b('2026-12-22', 20 * 60), { cancelDeadlineHours: 12 }, now).ok).toBe(false);
  });
});
