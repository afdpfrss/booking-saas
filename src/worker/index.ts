// 予約管理 SaaS の API(Hono on Cloudflare Workers + D1)
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { canCustomerCancel, cellsFor, checkBookable, computeSlots, type DayHours, type ShopRules } from '../shared/rules';
import {
  codeSchema,
  createBookingSchema,
  dateSchema,
  holidaySchema,
  hoursSchema,
  loginSchema,
  serviceInputSchema,
  servicePatchSchema,
} from '../shared/schemas';
import { addDays, daysBetween, jstNow } from '../shared/time';
import { DUMMY_HASH, SESSION_COOKIE, SESSION_TTL_SEC, newSessionToken, sha256Hex, verifyPassword } from './auth';
import type { Env } from './env';
import { newCode, resetDemo } from './seed';

interface AuthUser {
  id: string;
  tenantId: string;
  role: 'owner' | 'demo';
  email: string;
}
type AppEnv = { Bindings: Env; Variables: { user: AuthUser } };
type Ctx = Context<AppEnv>;

export const app = new Hono<AppEnv>();

// ---------- 共通 ----------
class ApiError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 422 | 429,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message, ...err.extra }, err.status);
  if (err instanceof z.ZodError) {
    return c.json({ error: err.issues[0]?.message ?? '入力が正しくありません', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 422);
  }
  console.error(err);
  return c.json({ error: 'サーバーでエラーが起きました' }, 500);
});

app.notFound((c) => c.json({ error: 'not found' }, 404));

// セキュリティヘッダと CSRF 対策(別のサイトからの更新リクエストを拒否)
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('Origin');
    if (origin && new URL(origin).host !== new URL(c.req.url).host) throw new ApiError(403, '別のサイトからのリクエストは受け付けません');
  }
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Cache-Control', 'no-store');
});

async function body<T extends z.ZodTypeAny>(c: Ctx, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(400, 'JSON で送信してください');
  }
  return schema.parse(raw);
}

// ---------- デモの乱用対策(IP ごと・全体の 1 日の回数制限) ----------
const isDemo = (env: Env) => env.DEMO_MODE === 'true';

async function bump(db: D1Database, day: string, key: string): Promise<number> {
  const row = await db
    .prepare('INSERT INTO rate_limits (day, key, count) VALUES (?,?,1) ON CONFLICT(day, key) DO UPDATE SET count = count + 1 RETURNING count')
    .bind(day, key)
    .first<{ count: number }>();
  return row?.count ?? 1;
}

async function demoLimit(c: Ctx, kind: 'booking' | 'login' | 'lookup') {
  if (!isDemo(c.env)) return;
  const ip = c.req.header('CF-Connecting-IP') ?? 'local';
  const day = jstNow().date;
  const cfg = {
    booking: [Number(c.env.DEMO_BOOKINGS_PER_IP_PER_DAY ?? 10), Number(c.env.DEMO_BOOKINGS_TOTAL_PER_DAY ?? 150)],
    login: [Number(c.env.DEMO_LOGIN_PER_IP_PER_DAY ?? 30), 0],
    lookup: [Number(c.env.DEMO_LOOKUP_PER_IP_PER_DAY ?? 60), 0],
  }[kind];
  const perIp = await bump(c.env.DB, day, `${kind}:ip:${ip}`);
  if (perIp > cfg[0]) throw new ApiError(429, 'このデモは 1 日の回数の上限に達しました(同じ環境からの操作が多すぎます)。明日またお試しください。', { demoLimit: true });
  if (cfg[1] > 0) {
    const total = await bump(c.env.DB, day, `${kind}:total`);
    if (total > cfg[1]) throw new ApiError(429, '本日のデモの上限に達しました。明日またお試しください。', { demoLimit: true });
  }
}

// ---------- データ取得の部品 ----------
interface ShopRow extends ShopRules {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
}

async function getShop(db: D1Database, slug: string): Promise<ShopRow> {
  const r = await db
    .prepare('SELECT id, slug, name, description, category, slot_step_min, min_lead_min, max_advance_days, cancel_deadline_hours FROM tenants WHERE slug = ?')
    .bind(slug)
    .first<Record<string, string | number>>();
  if (!r) throw new ApiError(404, '店が見つかりません');
  return shopFromRow(r);
}

async function getShopById(db: D1Database, id: string): Promise<ShopRow> {
  const r = await db
    .prepare('SELECT id, slug, name, description, category, slot_step_min, min_lead_min, max_advance_days, cancel_deadline_hours FROM tenants WHERE id = ?')
    .bind(id)
    .first<Record<string, string | number>>();
  if (!r) throw new ApiError(404, '店が見つかりません');
  return shopFromRow(r);
}

function shopFromRow(r: Record<string, string | number>): ShopRow {
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    description: String(r.description),
    category: String(r.category),
    slotStepMin: Number(r.slot_step_min),
    minLeadMin: Number(r.min_lead_min),
    maxAdvanceDays: Number(r.max_advance_days),
    cancelDeadlineHours: Number(r.cancel_deadline_hours),
  };
}

async function getHours(db: D1Database, tenantId: string): Promise<Array<{ weekday: number; openMin: number | null; closeMin: number | null }>> {
  const { results } = await db
    .prepare('SELECT weekday, open_min, close_min FROM business_hours WHERE tenant_id = ? ORDER BY weekday')
    .bind(tenantId)
    .all<{ weekday: number; open_min: number | null; close_min: number | null }>();
  return results.map((r) => ({ weekday: r.weekday, openMin: r.open_min, closeMin: r.close_min }));
}

async function getServices(db: D1Database, tenantId: string, activeOnly: boolean) {
  const { results } = await db
    .prepare(`SELECT id, name, duration_min, price_yen, active FROM services WHERE tenant_id = ? ${activeOnly ? 'AND active = 1' : ''} ORDER BY sort, name`)
    .bind(tenantId)
    .all<{ id: string; name: string; duration_min: number; price_yen: number; active: number }>();
  return results.map((r) => ({ id: r.id, name: r.name, durationMin: r.duration_min, priceYen: r.price_yen, active: r.active === 1 }));
}

async function getHolidays(db: D1Database, tenantId: string, from?: string) {
  const { results } = await db
    .prepare('SELECT date, note FROM holidays WHERE tenant_id = ? AND date >= ? ORDER BY date')
    .bind(tenantId, from ?? '0000-00-00')
    .all<{ date: string; note: string }>();
  return results;
}

async function getOccupied(db: D1Database, tenantId: string, date: string): Promise<Set<number>> {
  const { results } = await db.prepare('SELECT cell FROM booking_cells WHERE tenant_id = ? AND date = ?').bind(tenantId, date).all<{ cell: number }>();
  return new Set(results.map((r) => r.cell));
}

interface BookingRow {
  id: string;
  tenant_id: string;
  service_id: string;
  service_name: string;
  price_yen: number;
  date: string;
  start_min: number;
  end_min: number;
  customer_name: string;
  customer_phone: string;
  code: string;
  status: 'confirmed' | 'cancelled';
  cancelled_by: string | null;
}

const bookingJson = (b: BookingRow, withPrivate: boolean) => ({
  id: b.id,
  code: b.code,
  serviceId: b.service_id,
  serviceName: b.service_name,
  priceYen: b.price_yen,
  date: b.date,
  startMin: b.start_min,
  endMin: b.end_min,
  status: b.status,
  cancelledBy: b.cancelled_by,
  customerName: b.customer_name,
  ...(withPrivate ? { customerPhone: b.customer_phone } : {}),
});

async function cancelBooking(db: D1Database, bookingId: string, by: 'customer' | 'shop') {
  await db.batch([
    db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_by = ? WHERE id = ? AND status = 'confirmed'").bind(by, bookingId),
    db.prepare('DELETE FROM booking_cells WHERE booking_id = ?').bind(bookingId),
  ]);
}

// ---------- お客様側 API ----------
app.get('/api/shops', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT slug, name, description, category FROM tenants ORDER BY name').all();
  return c.json({ shops: results, demo: isDemo(c.env) });
});

app.get('/api/shops/:slug', async (c) => {
  const shop = await getShop(c.env.DB, c.req.param('slug'));
  const today = jstNow().date;
  const [hours, services, holidays] = await Promise.all([
    getHours(c.env.DB, shop.id),
    getServices(c.env.DB, shop.id, true),
    getHolidays(c.env.DB, shop.id, today),
  ]);
  const { id: _id, ...pub } = shop;
  return c.json({ shop: pub, hours, services, holidays, today });
});

app.get('/api/shops/:slug/availability', async (c) => {
  const shop = await getShop(c.env.DB, c.req.param('slug'));
  const q = z.object({ date: dateSchema, serviceId: z.string().min(1).max(64) }).parse({ date: c.req.query('date'), serviceId: c.req.query('serviceId') });
  const svc = (await getServices(c.env.DB, shop.id, true)).find((s) => s.id === q.serviceId);
  if (!svc) throw new ApiError(404, 'メニューが見つかりません');
  const [hours, holidays, occupied] = await Promise.all([
    getHours(c.env.DB, shop.id),
    getHolidays(c.env.DB, shop.id),
    getOccupied(c.env.DB, shop.id, q.date),
  ]);
  const wd = new Date(`${q.date}T00:00:00Z`).getUTCDay();
  const result = computeSlots({
    date: q.date,
    durationMin: svc.durationMin,
    hours: hours.find((h) => h.weekday === wd),
    isHoliday: holidays.some((h) => h.date === q.date),
    occupied,
    rules: shop,
    now: jstNow(),
  });
  return c.json({ date: q.date, status: result.status, slots: result.slots });
});

app.post('/api/shops/:slug/bookings', async (c) => {
  const shop = await getShop(c.env.DB, c.req.param('slug'));
  const input = await body(c, createBookingSchema);
  const svc = (await getServices(c.env.DB, shop.id, true)).find((s) => s.id === input.serviceId);
  if (!svc) throw new ApiError(404, 'メニューが見つかりません');

  const [hours, holidays, occupied] = await Promise.all([
    getHours(c.env.DB, shop.id),
    getHolidays(c.env.DB, shop.id),
    getOccupied(c.env.DB, shop.id, input.date),
  ]);
  const wd = new Date(`${input.date}T00:00:00Z`).getUTCDay();
  const check = checkBookable({
    date: input.date,
    startMin: input.startMin,
    durationMin: svc.durationMin,
    hours: hours.find((h) => h.weekday === wd) as DayHours | undefined,
    isHoliday: holidays.some((h) => h.date === input.date),
    occupied,
    rules: shop,
    now: jstNow(),
  });
  if (!check.ok) throw new ApiError(check.code === 'taken' ? 409 : 422, check.message, { reason: check.code });

  await demoLimit(c, 'booking');

  // 予約本体と 15 分枠を 1 つのバッチ(= 1 トランザクション)で登録する。
  // 同時に同じ枠を取りに来た 2 件目は booking_cells の主キー違反になり、全体が取り消される。
  const id = crypto.randomUUID();
  let code = newCode();
  for (let i = 0; i < 5; i++) {
    const exists = await c.env.DB.prepare('SELECT 1 FROM bookings WHERE code = ?').bind(code).first();
    if (!exists) break;
    code = newCode();
  }
  const cells = cellsFor(input.startMin, svc.durationMin);
  try {
    await c.env.DB.batch([
      c.env.DB
        .prepare(
          `INSERT INTO bookings (id, tenant_id, service_id, service_name, price_yen, date, start_min, end_min, customer_name, customer_phone, code, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?, 'confirmed', ?)`,
        )
        .bind(id, shop.id, svc.id, svc.name, svc.priceYen, input.date, input.startMin, input.startMin + svc.durationMin, input.name, input.phone, code, new Date().toISOString()),
      c.env.DB
        .prepare(`INSERT INTO booking_cells (tenant_id, date, cell, booking_id) VALUES ${cells.map(() => '(?,?,?,?)').join(',')}`)
        .bind(...cells.flatMap((cell) => [shop.id, input.date, cell, id])),
    ]);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String(e))) throw new ApiError(409, 'その時間は直前に埋まりました。別の時間を選んでください', { reason: 'taken' });
    throw e;
  }
  return c.json({ booking: bookingJson({ id, tenant_id: shop.id, service_id: svc.id, service_name: svc.name, price_yen: svc.priceYen, date: input.date, start_min: input.startMin, end_min: input.startMin + svc.durationMin, customer_name: input.name, customer_phone: input.phone, code, status: 'confirmed', cancelled_by: null }, false), shopName: shop.name }, 201);
});

async function findByCode(c: Ctx) {
  await demoLimit(c, 'lookup');
  const code = codeSchema.parse(c.req.param('code'));
  const b = await c.env.DB.prepare('SELECT * FROM bookings WHERE code = ?').bind(code).first<BookingRow>();
  if (!b) throw new ApiError(404, '確認コードが見つかりません');
  const shop = await getShopById(c.env.DB, b.tenant_id);
  return { b, shop };
}

app.get('/api/bookings/:code', async (c) => {
  const { b, shop } = await findByCode(c);
  const cancel = canCustomerCancel({ date: b.date, startMin: b.start_min, status: b.status }, shop, jstNow());
  return c.json({
    booking: bookingJson(b, false),
    shop: { slug: shop.slug, name: shop.name, cancelDeadlineHours: shop.cancelDeadlineHours },
    canCancel: cancel.ok,
    cancelMessage: cancel.ok ? null : cancel.message,
  });
});

app.post('/api/bookings/:code/cancel', async (c) => {
  const { b, shop } = await findByCode(c);
  const cancel = canCustomerCancel({ date: b.date, startMin: b.start_min, status: b.status }, shop, jstNow());
  if (!cancel.ok) throw new ApiError(409, cancel.message, { reason: 'cancel_deadline' });
  await cancelBooking(c.env.DB, b.id, 'customer');
  return c.json({ booking: bookingJson({ ...b, status: 'cancelled', cancelled_by: 'customer' }, false) });
});

// ---------- 店側 API(ログイン) ----------
app.post('/api/admin/login', async (c) => {
  const input = await body(c, loginSchema);
  await demoLimit(c, 'login');
  const u = await c.env.DB.prepare('SELECT id, tenant_id, email, password_hash, role FROM users WHERE email = ?')
    .bind(input.email)
    .first<{ id: string; tenant_id: string; email: string; password_hash: string; role: 'owner' | 'demo' }>();
  const ok = await verifyPassword(input.password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok) throw new ApiError(401, 'メールアドレスまたはパスワードが違います');
  const token = newSessionToken();
  const expires = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').bind(await sha256Hex(token), u.id, expires).run();
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: SESSION_TTL_SEC });
  const shop = await getShopById(c.env.DB, u.tenant_id);
  return c.json({ user: { email: u.email, role: u.role }, shop: { slug: shop.slug, name: shop.name } });
});

app.post('/api/admin/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

const admin = new Hono<AppEnv>();
admin.use('*', async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) throw new ApiError(401, 'ログインしてください');
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.tenant_id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(await sha256Hex(token), Math.floor(Date.now() / 1000))
    .first<{ id: string; tenant_id: string; email: string; role: 'owner' | 'demo' }>();
  if (!row) throw new ApiError(401, 'ログインの有効期限が切れました');
  c.set('user', { id: row.id, tenantId: row.tenant_id, email: row.email, role: row.role });
  await next();
});

/** デモのアカウントは自由入力の文字を変更できない(乱用・不適切な文言の対策) */
function requireText(c: Ctx) {
  if (c.get('user').role === 'demo') throw new ApiError(403, 'デモのアカウントでは、メニュー名の追加・変更はできません(料金・所要時間・営業時間・休日・予約のキャンセルは試せます)');
}

admin.get('/me', async (c) => {
  const u = c.get('user');
  const shop = await getShopById(c.env.DB, u.tenantId);
  return c.json({ user: { email: u.email, role: u.role }, shop: { slug: shop.slug, name: shop.name, category: shop.category, ...pickRules(shop) }, today: jstNow().date, demo: isDemo(c.env) });
});

const pickRules = (s: ShopRules) => ({ slotStepMin: s.slotStepMin, minLeadMin: s.minLeadMin, maxAdvanceDays: s.maxAdvanceDays, cancelDeadlineHours: s.cancelDeadlineHours });

admin.get('/bookings', async (c) => {
  const q = z.object({ from: dateSchema, to: dateSchema }).parse({ from: c.req.query('from'), to: c.req.query('to') });
  if (q.to < q.from || daysBetween(q.from, q.to) > 31) throw new ApiError(422, '期間は 31 日以内で指定してください');
  const { results } = await c.env.DB.prepare('SELECT * FROM bookings WHERE tenant_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min')
    .bind(c.get('user').tenantId, q.from, q.to)
    .all<BookingRow>();
  return c.json({ bookings: results.map((b) => bookingJson(b, true)) });
});

admin.post('/bookings/:id/cancel', async (c) => {
  const b = await c.env.DB.prepare('SELECT * FROM bookings WHERE id = ? AND tenant_id = ?').bind(c.req.param('id'), c.get('user').tenantId).first<BookingRow>();
  if (!b) throw new ApiError(404, '予約が見つかりません');
  if (b.status === 'cancelled') throw new ApiError(409, 'すでにキャンセルされています');
  await cancelBooking(c.env.DB, b.id, 'shop');
  return c.json({ booking: bookingJson({ ...b, status: 'cancelled', cancelled_by: 'shop' }, true) });
});

admin.get('/settings', async (c) => {
  const u = c.get('user');
  const [hours, services, holidays] = await Promise.all([
    getHours(c.env.DB, u.tenantId),
    getServices(c.env.DB, u.tenantId, false),
    getHolidays(c.env.DB, u.tenantId, addDays(jstNow().date, -1)),
  ]);
  return c.json({ hours, services, holidays });
});

admin.put('/hours', async (c) => {
  const rows = await body(c, hoursSchema);
  const tenantId = c.get('user').tenantId;
  await c.env.DB.batch(
    rows.map((r) =>
      c.env.DB
        .prepare(
          `INSERT INTO business_hours (tenant_id, weekday, open_min, close_min) VALUES (?,?,?,?)
           ON CONFLICT(tenant_id, weekday) DO UPDATE SET open_min = excluded.open_min, close_min = excluded.close_min`,
        )
        .bind(tenantId, r.weekday, r.openMin, r.closeMin),
    ),
  );
  return c.json({ hours: await getHours(c.env.DB, tenantId) });
});

admin.post('/services', async (c) => {
  requireText(c);
  const input = await body(c, serviceInputSchema);
  const tenantId = c.get('user').tenantId;
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM services WHERE tenant_id = ?').bind(tenantId).first<{ n: number }>();
  if ((count?.n ?? 0) >= 30) throw new ApiError(422, 'メニューは 30 件までです');
  const id = `s_${crypto.randomUUID().slice(0, 8)}`;
  await c.env.DB.prepare('INSERT INTO services (id, tenant_id, name, duration_min, price_yen, active, sort) VALUES (?,?,?,?,?,?,?)')
    .bind(id, tenantId, input.name, input.durationMin, input.priceYen, input.active ? 1 : 0, (count?.n ?? 0) + 1)
    .run();
  return c.json({ services: await getServices(c.env.DB, tenantId, false) }, 201);
});

admin.patch('/services/:id', async (c) => {
  const patch = await body(c, servicePatchSchema);
  if (patch.name !== undefined) requireText(c);
  const tenantId = c.get('user').tenantId;
  const cur = (await getServices(c.env.DB, tenantId, false)).find((s) => s.id === c.req.param('id'));
  if (!cur) throw new ApiError(404, 'メニューが見つかりません');
  await c.env.DB.prepare('UPDATE services SET name = ?, duration_min = ?, price_yen = ?, active = ? WHERE id = ? AND tenant_id = ?')
    .bind(patch.name ?? cur.name, patch.durationMin ?? cur.durationMin, patch.priceYen ?? cur.priceYen, (patch.active ?? cur.active) ? 1 : 0, cur.id, tenantId)
    .run();
  return c.json({ services: await getServices(c.env.DB, tenantId, false) });
});

admin.post('/holidays', async (c) => {
  const input = await body(c, holidaySchema);
  const tenantId = c.get('user').tenantId;
  const note = c.get('user').role === 'demo' ? '臨時休業' : input.note;
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM holidays WHERE tenant_id = ?').bind(tenantId).first<{ n: number }>();
  if ((n?.n ?? 0) >= 100) throw new ApiError(422, '休日は 100 件までです');
  await c.env.DB.prepare('INSERT INTO holidays (tenant_id, date, note) VALUES (?,?,?) ON CONFLICT(tenant_id, date) DO UPDATE SET note = excluded.note')
    .bind(tenantId, input.date, note)
    .run();
  return c.json({ holidays: await getHolidays(c.env.DB, tenantId, addDays(jstNow().date, -1)) }, 201);
});

admin.delete('/holidays/:date', async (c) => {
  const date = dateSchema.parse(c.req.param('date'));
  const tenantId = c.get('user').tenantId;
  await c.env.DB.prepare('DELETE FROM holidays WHERE tenant_id = ? AND date = ?').bind(tenantId, date).run();
  return c.json({ holidays: await getHolidays(c.env.DB, tenantId, addDays(jstNow().date, -1)) });
});

// 売上の簡単な集計(キャンセルを除く。日別・メニュー別)
admin.get('/stats', async (c) => {
  const days = z.coerce.number().int().min(7).max(60).catch(14).parse(c.req.query('days'));
  const tenantId = c.get('user').tenantId;
  const today = jstNow().date;
  const from = addDays(today, -(days - 1));
  const { results } = await c.env.DB.prepare(
    `SELECT date, service_name, COUNT(*) AS n, SUM(price_yen) AS revenue FROM bookings
     WHERE tenant_id = ? AND status = 'confirmed' AND date BETWEEN ? AND ? GROUP BY date, service_name`,
  )
    .bind(tenantId, from, today)
    .all<{ date: string; service_name: string; n: number; revenue: number }>();
  const daily = Array.from({ length: days }, (_, i) => ({ date: addDays(from, i), revenue: 0, count: 0 }));
  const byService = new Map<string, { name: string; revenue: number; count: number }>();
  for (const r of results) {
    const d = daily.find((x) => x.date === r.date);
    if (d) {
      d.revenue += r.revenue;
      d.count += r.n;
    }
    const s = byService.get(r.service_name) ?? { name: r.service_name, revenue: 0, count: 0 };
    s.revenue += r.revenue;
    s.count += r.n;
    byService.set(r.service_name, s);
  }
  const cancelled = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE tenant_id = ? AND status = 'cancelled' AND date BETWEEN ? AND ?")
    .bind(tenantId, from, today)
    .first<{ n: number }>();
  const upcoming = await c.env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(price_yen), 0) AS revenue FROM bookings WHERE tenant_id = ? AND status = 'confirmed' AND date > ?")
    .bind(tenantId, today)
    .first<{ n: number; revenue: number }>();
  return c.json({
    from,
    to: today,
    daily,
    byService: [...byService.values()].sort((a, b) => b.revenue - a.revenue),
    totals: {
      revenue: daily.reduce((s, d) => s + d.revenue, 0),
      count: daily.reduce((s, d) => s + d.count, 0),
      cancelled: cancelled?.n ?? 0,
    },
    upcoming: { count: upcoming?.n ?? 0, revenue: upcoming?.revenue ?? 0 },
  });
});

app.route('/api/admin', admin);

// ---------- デモの初期化 ----------
app.post('/api/internal/reset', async (c) => {
  const token = c.req.header('X-Reset-Token');
  if (!c.env.DEMO_RESET_TOKEN || !token || token !== c.env.DEMO_RESET_TOKEN) throw new ApiError(403, 'forbidden');
  return c.json(await resetDemo(c.env));
});

export default {
  fetch: app.fetch,
  // 毎日 3:00(JST)にデモを初期状態へ戻す
  async scheduled(_event: ScheduledController, env: Env) {
    if (isDemo(env)) await resetDemo(env);
  },
};
