// 日時の扱い。店はすべて日本時間(JST)。日付は 'YYYY-MM-DD'、時刻は 0:00 からの経過分で持つ
export const CELL_MIN = 15;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface JstNow {
  date: string;
  minutes: number;
  /** JST の壁時計を UTC として数えた「分」。予約の開始との差を出すのに使う */
  epochMin: number;
}

export function jstNow(now: Date = new Date()): JstNow {
  const j = new Date(now.getTime() + JST_OFFSET_MS);
  return {
    date: j.toISOString().slice(0, 10),
    minutes: j.getUTCHours() * 60 + j.getUTCMinutes(),
    epochMin: Math.floor(j.getTime() / 60000),
  };
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

export function toEpochMin(date: string, minutes: number): number {
  return Date.parse(`${date}T00:00:00Z`) / 60000 + minutes;
}

export function fmtMin(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
