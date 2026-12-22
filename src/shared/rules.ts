// 予約のルール(画面にも API にも依存しない純粋な関数。テストの中心)
import { CELL_MIN, JstNow, addDays, daysBetween, isValidDate, toEpochMin, weekdayOf } from './time';

export interface ShopRules {
  slotStepMin: number;
  minLeadMin: number;
  maxAdvanceDays: number;
  cancelDeadlineHours: number;
}

export interface DayHours {
  openMin: number | null;
  closeMin: number | null;
}

export interface Slot {
  start: number;
  available: boolean;
  reason?: 'past' | 'lead' | 'taken';
}

/** 予約が使う 15 分枠の番号(開始 10:00・60 分 → 40,41,42,43) */
export function cellsFor(startMin: number, durationMin: number): number[] {
  const cells: number[] = [];
  for (let m = startMin; m < startMin + durationMin; m += CELL_MIN) cells.push(m / CELL_MIN);
  return cells;
}

export type DayStatus = 'ok' | 'invalid' | 'past' | 'too_far' | 'holiday' | 'closed';

export function dayStatus(
  date: string,
  hours: DayHours | undefined,
  isHoliday: boolean,
  rules: ShopRules,
  now: JstNow,
): DayStatus {
  if (!isValidDate(date)) return 'invalid';
  if (date < now.date) return 'past';
  if (daysBetween(now.date, date) > rules.maxAdvanceDays) return 'too_far';
  if (isHoliday) return 'holiday';
  if (!hours || hours.openMin == null || hours.closeMin == null) return 'closed';
  return 'ok';
}

/** その日の予約できる開始時刻の一覧。occupied は他の予約が使っている枠の番号 */
export function computeSlots(args: {
  date: string;
  durationMin: number;
  hours: DayHours | undefined;
  isHoliday: boolean;
  occupied: ReadonlySet<number>;
  rules: ShopRules;
  now: JstNow;
}): { status: DayStatus; slots: Slot[] } {
  const { date, durationMin, hours, isHoliday, occupied, rules, now } = args;
  const status = dayStatus(date, hours, isHoliday, rules, now);
  if (status !== 'ok' || !hours || hours.openMin == null || hours.closeMin == null) return { status, slots: [] };

  const slots: Slot[] = [];
  for (let start = hours.openMin; start + durationMin <= hours.closeMin; start += rules.slotStepMin) {
    if (date === now.date && start < now.minutes) {
      slots.push({ start, available: false, reason: 'past' });
    } else if (date === now.date && start < now.minutes + rules.minLeadMin) {
      slots.push({ start, available: false, reason: 'lead' });
    } else if (cellsFor(start, durationMin).some((c) => occupied.has(c))) {
      slots.push({ start, available: false, reason: 'taken' });
    } else {
      slots.push({ start, available: true });
    }
  }
  return { status, slots };
}

/** 指定の開始時刻で予約できるか(API が登録前に確かめる) */
export function checkBookable(args: {
  date: string;
  startMin: number;
  durationMin: number;
  hours: DayHours | undefined;
  isHoliday: boolean;
  occupied: ReadonlySet<number>;
  rules: ShopRules;
  now: JstNow;
}): { ok: true } | { ok: false; code: 'day' | 'hours' | 'lead' | 'taken'; message: string } {
  const { date, startMin, durationMin, hours, isHoliday, occupied, rules, now } = args;
  const status = dayStatus(date, hours, isHoliday, rules, now);
  const dayMessages: Record<Exclude<DayStatus, 'ok'>, string> = {
    invalid: '日付が正しくありません',
    past: '過去の日付は予約できません',
    too_far: `予約は ${rules.maxAdvanceDays} 日先まで受け付けています`,
    holiday: 'この日は休業日です',
    closed: 'この日は定休日です',
  };
  if (status !== 'ok') return { ok: false, code: 'day', message: dayMessages[status] };
  if (startMin % rules.slotStepMin !== 0 || startMin % CELL_MIN !== 0)
    return { ok: false, code: 'hours', message: `開始時刻は ${rules.slotStepMin} 分刻みで選んでください` };
  if (!hours || hours.openMin == null || hours.closeMin == null) return { ok: false, code: 'day', message: 'この日は定休日です' };
  if (startMin < hours.openMin || startMin + durationMin > hours.closeMin)
    return { ok: false, code: 'hours', message: '営業時間外です' };
  if (toEpochMin(date, startMin) < now.epochMin + rules.minLeadMin)
    return { ok: false, code: 'lead', message: `予約は ${rules.minLeadMin} 分前まで受け付けています` };
  if (cellsFor(startMin, durationMin).some((c) => occupied.has(c)))
    return { ok: false, code: 'taken', message: 'その時間は埋まっています。別の時間を選んでください' };
  return { ok: true };
}

/** お客様自身によるキャンセルができるか(開始の N 時間前まで) */
export function canCustomerCancel(
  booking: { date: string; startMin: number; status: string },
  rules: Pick<ShopRules, 'cancelDeadlineHours'>,
  now: JstNow,
): { ok: true } | { ok: false; message: string } {
  if (booking.status === 'cancelled') return { ok: false, message: 'この予約はすでにキャンセルされています' };
  const startEpoch = toEpochMin(booking.date, booking.startMin);
  if (startEpoch <= now.epochMin) return { ok: false, message: 'すでに開始時刻を過ぎています' };
  if (startEpoch - now.epochMin < rules.cancelDeadlineHours * 60)
    return {
      ok: false,
      message: `キャンセルは開始の ${rules.cancelDeadlineHours} 時間前までです。お手数ですが店舗へ直接ご連絡ください`,
    };
  return { ok: true };
}

/** 週の開始日(月曜) */
export function weekStart(date: string): string {
  const wd = weekdayOf(date);
  return addDays(date, -((wd + 6) % 7));
}
