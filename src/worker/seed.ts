// デモの初期データ(架空の店 2 つ)。毎日の自動リセットと初回の投入で同じ処理を使う
import { cellsFor } from '../shared/rules';
import { addDays, jstNow, weekdayOf } from '../shared/time';
import type { Env } from './env';

// デモ用の店側アカウントのパスワードは README に載せている公開の値(demo-pass-2026)。
export const DEMO_PASSWORD = 'demo-pass-2026';
const DEMO_PASSWORD_HASH = 'pbkdf2$100000$Ym9va2luZy1zYWFzLWRlbQ==$9/wUU7vCRxbzxwkHXPXI9o9G/e7lMc0A655/CAGhoSM=';

interface SeedService {
  id: string;
  name: string;
  dur: number;
  price: number;
}
interface SeedShop {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  cancelHours: number;
  hours: Array<[number, number] | null>; // 日曜〜土曜(null は定休日)
  services: SeedService[];
  holidayOffsets: number[];
  demoEmail: string;
}

const h = (a: number, b: number): [number, number] => [a * 60, b * 60];

export const SHOPS: SeedShop[] = [
  {
    id: 't_hinata',
    slug: 'hinata-hair',
    name: 'ヘアサロン ひなた',
    category: '美容室',
    description: '駅から徒歩 5 分の小さな美容室です。(デモ用の架空の店)',
    cancelHours: 24,
    hours: [h(10, 18), null, h(10, 19), h(10, 19), h(10, 19), h(10, 20), h(9, 19)],
    services: [
      { id: 's_h_cut', name: 'カット', dur: 60, price: 5500 },
      { id: 's_h_color', name: 'カラー', dur: 90, price: 8800 },
      { id: 's_h_set', name: 'カット + カラー', dur: 120, price: 12800 },
      { id: 's_h_spa', name: 'ヘッドスパ', dur: 30, price: 3300 },
    ],
    holidayOffsets: [9, 23],
    demoEmail: 'demo-hinata@example.com',
  },
  {
    id: 't_yasuragi',
    slug: 'yasuragi-seitai',
    name: 'やすらぎ整体院',
    category: '整体',
    description: '肩こり・腰痛のケアを行う予約制の整体院です。(デモ用の架空の店)',
    cancelHours: 12,
    hours: [null, h(9, 19), h(9, 19), null, h(9, 19), h(9, 19), h(9, 17)],
    services: [
      { id: 's_y_30', name: '整体 30 分', dur: 30, price: 3500 },
      { id: 's_y_60', name: '整体 60 分', dur: 60, price: 6500 },
      { id: 's_y_pelvis', name: '骨盤ケア 45 分', dur: 45, price: 5000 },
      { id: 's_y_neck', name: '肩こり集中 30 分', dur: 30, price: 3000 },
    ],
    holidayOffsets: [5, 16],
    demoEmail: 'demo-yasuragi@example.com',
  },
];

const NAMES = ['青木 様', '石井 様', '伊藤 様', '上田 様', '大野 様', '加藤 様', '木村 様', '小林 様', '佐藤 様', '清水 様', '鈴木 様', '高橋 様', '中村 様', '西川 様', '林 様', '松本 様'];
export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 乱数(固定の種。毎回同じデモデータになる) */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

async function runBatches(db: D1Database, stmts: D1PreparedStatement[]) {
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
}

/** 予約・設定・制限カウンタを初期状態へ戻す。ユーザーとセッションは残す(ログイン中でも画面が壊れない) */
export async function resetDemo(env: Pick<Env, 'DB'>, now: Date = new Date()): Promise<{ bookings: number }> {
  const db = env.DB;
  const today = jstNow(now).date;

  await db.batch([
    db.prepare('DELETE FROM booking_cells'),
    db.prepare('DELETE FROM bookings'),
    db.prepare('DELETE FROM holidays'),
    db.prepare('DELETE FROM rate_limits'),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Math.floor(now.getTime() / 1000)),
  ]);

  const stmts: D1PreparedStatement[] = [];
  let total = 0;
  const usedCodes = new Set<string>();
  for (const [shopIdx, shop] of SHOPS.entries()) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO tenants (id, slug, name, description, category, cancel_deadline_hours) VALUES (?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, name=excluded.name, description=excluded.description,
             category=excluded.category, slot_step_min=30, min_lead_min=60, max_advance_days=60, cancel_deadline_hours=excluded.cancel_deadline_hours`,
        )
        .bind(shop.id, shop.slug, shop.name, shop.description, shop.category, shop.cancelHours),
      db
        .prepare(
          `INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES (?,?,?,?, 'demo')
           ON CONFLICT(id) DO UPDATE SET password_hash=excluded.password_hash, email=excluded.email`,
        )
        .bind(`u_${shop.id}`, shop.id, shop.demoEmail, DEMO_PASSWORD_HASH),
    );
    shop.hours.forEach((hr, wd) =>
      stmts.push(
        db
          .prepare(
            `INSERT INTO business_hours (tenant_id, weekday, open_min, close_min) VALUES (?,?,?,?)
             ON CONFLICT(tenant_id, weekday) DO UPDATE SET open_min=excluded.open_min, close_min=excluded.close_min`,
          )
          .bind(shop.id, wd, hr ? hr[0] : null, hr ? hr[1] : null),
      ),
    );
    shop.services.forEach((s, i) =>
      stmts.push(
        db
          .prepare(
            `INSERT INTO services (id, tenant_id, name, duration_min, price_yen, active, sort) VALUES (?,?,?,?,?,1,?)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, duration_min=excluded.duration_min, price_yen=excluded.price_yen, active=1, sort=excluded.sort`,
          )
          .bind(s.id, shop.id, s.name, s.dur, s.price, i),
      ),
    );
    // 予約を消した後なので、デモ中に増やしたメニューも消せる
    stmts.push(
      db
        .prepare(`DELETE FROM services WHERE tenant_id = ? AND id NOT IN (${shop.services.map(() => '?').join(',')})`)
        .bind(shop.id, ...shop.services.map((s) => s.id)),
    );
    for (const off of shop.holidayOffsets)
      stmts.push(db.prepare('INSERT INTO holidays (tenant_id, date, note) VALUES (?,?,?)').bind(shop.id, addDays(today, off), '臨時休業'));

    // 予約: 28 日前〜10 日先。営業日ごとに 3〜6 件を重ならないように置く
    const rnd = lcg(1000 + shopIdx);
    for (let off = -28; off <= 10; off++) {
      const date = addDays(today, off);
      const hr = shop.hours[weekdayOf(date)];
      if (!hr || shop.holidayOffsets.includes(off)) continue;
      const taken = new Set<number>();
      const tries = 3 + Math.floor(rnd() * 4);
      for (let t = 0; t < tries; t++) {
        const svc = shop.services[Math.floor(rnd() * shop.services.length)];
        const steps = Math.floor((hr[1] - hr[0] - svc.dur) / 30) + 1;
        if (steps <= 0) continue;
        const start = hr[0] + Math.floor(rnd() * steps) * 30;
        const cells = cellsFor(start, svc.dur);
        if (cells.some((c) => taken.has(c))) continue;
        cells.forEach((c) => taken.add(c));
        let code = '';
        do code = Array.from({ length: 8 }, () => CODE_CHARS[Math.floor(rnd() * CODE_CHARS.length)]).join('');
        while (usedCodes.has(code));
        usedCodes.add(code);
        const cancelled = off < 0 && rnd() < 0.1;
        const id = `b_${shop.id}_${off + 100}_${t}`;
        stmts.push(
          db
            .prepare(
              `INSERT INTO bookings (id, tenant_id, service_id, service_name, price_yen, date, start_min, end_min, customer_name, customer_phone, code, status, cancelled_by, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            )
            .bind(id, shop.id, svc.id, svc.name, svc.price, date, start, start + svc.dur, NAMES[Math.floor(rnd() * NAMES.length)], '', code,
              cancelled ? 'cancelled' : 'confirmed', cancelled ? 'customer' : null, now.toISOString()),
        );
        if (!cancelled) {
          stmts.push(
            db
              .prepare(`INSERT INTO booking_cells (tenant_id, date, cell, booking_id) VALUES ${cells.map(() => '(?,?,?,?)').join(',')}`)
              .bind(...cells.flatMap((c) => [shop.id, date, c, id])),
          );
        }
        total++;
      }
    }
  }
  await runBatches(db, stmts);
  return { bookings: total };
}
