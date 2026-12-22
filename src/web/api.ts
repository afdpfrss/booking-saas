// API クライアント(型はサーバーの返す JSON に合わせる)
export interface Service { id: string; name: string; durationMin: number; priceYen: number; active: boolean }
export interface HourRow { weekday: number; openMin: number | null; closeMin: number | null }
export interface Holiday { date: string; note: string }
export interface ShopInfo { slug: string; name: string; description: string; category: string; slotStepMin: number; minLeadMin: number; maxAdvanceDays: number; cancelDeadlineHours: number }
export interface Slot { start: number; available: boolean; reason?: string }
export interface Booking {
  id: string; code: string; serviceId: string; serviceName: string; priceYen: number;
  date: string; startMin: number; endMin: number; status: 'confirmed' | 'cancelled';
  cancelledBy: string | null; customerName: string; customerPhone?: string;
}
export interface Stats {
  from: string; to: string;
  daily: Array<{ date: string; revenue: number; count: number }>;
  byService: Array<{ name: string; revenue: number; count: number }>;
  totals: { revenue: number; count: number; cancelled: number };
  upcoming: { count: number; revenue: number };
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch { /* 本文なし */ }
  if (!res.ok) throw new ApiError(data?.error ?? `エラーが発生しました (${res.status})`, res.status, data ?? {});
  return data as T;
}

export const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
export const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const wdOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const fmtDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${WEEK[wdOf(date)]})`;
export const fmtDateLong = (date: string) => `${date.slice(0, 4)}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日(${WEEK[wdOf(date)]})`;
export function weekStart(date: string) {
  return addDays(date, -((wdOf(date) + 6) % 7));
}
