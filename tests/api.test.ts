import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, jstNow } from '../src/shared/time';
import { hashPassword } from '../src/worker/auth';
import { DEMO_PASSWORD } from '../src/worker/seed';
import { api, seeded } from './helpers';

let ctx: Awaited<ReturnType<typeof seeded>>;
let call: ReturnType<typeof api>;
let openDate = ''; // ヘアサロンが営業していて、シードの予約がない日
const SHOP = 'hinata-hair';

beforeAll(async () => {
  ctx = await seeded();
  call = api(ctx.env);
  for (let i = 30; i < 45 && !openDate; i++) {
    const d = addDays(jstNow().date, i);
    const r = await call('GET', `/api/shops/${SHOP}/availability?date=${d}&serviceId=s_h_cut`);
    if (r.data.status === 'ok') openDate = d;
  }
}, 60000);
afterAll(async () => ctx.mf.dispose());

const book = (over: Record<string, unknown> = {}, who = call) =>
  who('POST', `/api/shops/${SHOP}/bookings`, { serviceId: 's_h_cut', date: openDate, startMin: 600, name: 'テスト 太郎', ...over });

describe('お客様側: 空き枠・予約', () => {
  it('店の一覧とメニュー・営業時間を返す', async () => {
    const list = await call('GET', '/api/shops');
    expect(list.data.shops.map((s: any) => s.slug).sort()).toEqual(['hinata-hair', 'yasuragi-seitai']);
    const shop = await call('GET', `/api/shops/${SHOP}`);
    expect(shop.data.services).toHaveLength(4);
    expect(shop.data.hours).toHaveLength(7);
    expect(shop.data.shop.id).toBeUndefined(); // 内部 ID は出さない
    expect((await call('GET', '/api/shops/nope')).status).toBe(404);
  });

  it('空き枠を返す(10:00 開始がある)', async () => {
    const r = await call('GET', `/api/shops/${SHOP}/availability?date=${openDate}&serviceId=s_h_cut`);
    expect(r.status).toBe(200);
    expect(r.data.slots.find((s: any) => s.start === 600)?.available).toBe(true);
  });

  it('予約でき、確認コードが返る。その枠は埋まり、重なる予約は 409', async () => {
    const r = await book();
    expect(r.status).toBe(201);
    expect(r.data.booking.code).toMatch(/^[A-Z2-9]{8}$/);
    const av = await call('GET', `/api/shops/${SHOP}/availability?date=${openDate}&serviceId=s_h_cut`);
    expect(av.data.slots.find((s: any) => s.start === 600).available).toBe(false);
    expect(av.data.slots.find((s: any) => s.start === 570)).toBeUndefined();
    // 同じ時間・30 分ずらして重なる時間はどちらも 409
    expect((await book()).status).toBe(409);
    expect((await book({ startMin: 630 })).status).toBe(409);
    // 隣り合う(11:00 開始)は OK
    expect((await book({ startMin: 660 })).status).toBe(201);
  });

  it('二重予約の防止: 同時に同じ枠へ 5 件送っても 1 件しか通らない', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => book({ startMin: 14 * 60, name: `同時 ${i}` })));
    const codes = results.map((r) => r.status).sort();
    expect(codes.filter((s) => s === 201)).toHaveLength(1);
    expect(codes.filter((s) => s === 409)).toHaveLength(4);
    // 失敗した分の予約・枠が残っていない(1 件の枠 = 60 分 = 4 枠だけ)
    const cnt = await ctx.db.prepare('SELECT COUNT(*) AS n FROM booking_cells WHERE tenant_id = ? AND date = ? AND cell BETWEEN 56 AND 59').bind('t_hinata', openDate).first<{ n: number }>();
    expect(cnt!.n).toBe(4);
  });

  it('DB の制約でも二重予約を防ぐ(枠の主キー)', async () => {
    await expect(
      ctx.db.prepare("INSERT INTO booking_cells (tenant_id, date, cell, booking_id) SELECT tenant_id, date, cell, booking_id FROM booking_cells LIMIT 1").run(),
    ).rejects.toThrow();
  });

  it('営業時間外・定休日・休業日・過去・直前・入力不正は拒否', async () => {
    expect((await book({ startMin: 9 * 60 })).status).toBe(422); // 開店前
    expect((await book({ startMin: 18 * 60 + 30 })).status).toBe(422); // 閉店をまたぐ(19:00 閉店)
    expect((await book({ date: addDays(jstNow().date, -1) })).status).toBe(422);
    expect((await book({ date: '2026-13-01' })).status).toBe(422);
    expect((await book({ name: '' })).status).toBe(422);
    expect((await book({ name: 'あ'.repeat(41) })).status).toBe(422);
    expect((await book({ phone: 'abc' })).status).toBe(422);
    expect((await book({ startMin: 601 })).status).toBe(422);
    expect((await book({ serviceId: 'nope' })).status).toBe(404);
    const closed = Array.from({ length: 14 }, (_, i) => addDays(openDate, i)).find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1)!; // 月曜は定休日
    const r = await book({ date: closed });
    expect(r.status).toBe(422);
    expect(r.data.error).toContain('定休日');
  });

  it('JSON 以外は 400', async () => {
    const { app } = await import('../src/worker/index');
    const res = await app.request(`http://localhost/api/shops/${SHOP}/bookings`, { method: 'POST', body: 'x' }, ctx.env);
    expect(res.status).toBe(400);
  });
});

describe('お客様側: 確認とキャンセル', () => {
  it('確認コードで予約を確認し、期限前ならキャンセルできる', async () => {
    const created = await book({ startMin: 16 * 60 });
    const code = created.data.booking.code;
    const info = await call('GET', `/api/bookings/${code.toLowerCase()}`);
    expect(info.status).toBe(200);
    expect(info.data.booking.serviceName).toBe('カット');
    expect(info.data.booking.customerPhone).toBeUndefined();
    expect(info.data.canCancel).toBe(true);
    const c1 = await call('POST', `/api/bookings/${code}/cancel`);
    expect(c1.status).toBe(200);
    expect(c1.data.booking.status).toBe('cancelled');
    // 枠が空く / 2 回目は拒否
    const av = await call('GET', `/api/shops/${SHOP}/availability?date=${openDate}&serviceId=s_h_cut`);
    expect(av.data.slots.find((s: any) => s.start === 16 * 60).available).toBe(true);
    expect((await call('POST', `/api/bookings/${code}/cancel`)).status).toBe(409);
  });

  it('キャンセル期限(開始の 24 時間前)を過ぎると拒否される', async () => {
    const soon = seededSoon();
    const r = await call('GET', `/api/bookings/${soon}`);
    expect(r.data.canCancel).toBe(false);
    const c = await call('POST', `/api/bookings/${soon}/cancel`);
    expect(c.status).toBe(409);
    expect(c.data.reason).toBe('cancel_deadline');
  });

  it('不正・存在しない確認コード', async () => {
    expect((await call('GET', '/api/bookings/ZZZZ')).status).toBe(422);
    expect((await call('GET', '/api/bookings/AAAAAAAA')).status).toBe(404);
  });

  // 今日の予約(開始まで 24 時間未満)をシードから 1 件取る
  function seededSoon(): string {
    return soonCode;
  }
  let soonCode = '';
  beforeAll(async () => {
    const today = jstNow().date;
    const row = await ctx.db.prepare("SELECT code FROM bookings WHERE tenant_id = 't_hinata' AND date = ? AND status = 'confirmed' LIMIT 1").bind(today).first<{ code: string }>();
    if (row) soonCode = row.code;
    else {
      // 今日が定休日などでシードがなければ、DB へ直接入れる
      await ctx.db.batch([
        ctx.db.prepare("INSERT INTO bookings (id, tenant_id, service_id, service_name, price_yen, date, start_min, end_min, customer_name, code, status, created_at) VALUES ('b_soon','t_hinata','s_h_cut','カット',5500,?,1380,1440,'直前','SOON2222','confirmed','x')").bind(today),
      ]);
      soonCode = 'SOON2222';
    }
  });
});

describe('店側: 認証', () => {
  const login = (who: typeof call, email = 'demo-hinata@example.com', password = DEMO_PASSWORD) => who('POST', '/api/admin/login', { email, password });

  it('ログインしないと店側 API は 401', async () => {
    const anon = api(ctx.env);
    for (const p of ['/api/admin/me', '/api/admin/settings', '/api/admin/stats', `/api/admin/bookings?from=${openDate}&to=${openDate}`]) {
      expect((await anon('GET', p)).status).toBe(401);
    }
  });

  it('パスワードが違えば 401、正しければ Cookie(HttpOnly)でログインできる', async () => {
    const who = api(ctx.env);
    expect((await login(who, undefined, 'wrong-password')).status).toBe(401);
    expect((await login(who, 'nobody@example.com')).status).toBe(401);
    const ok = await login(who);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(ok.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
    const me = await who('GET', '/api/admin/me');
    expect(me.data.shop.slug).toBe(SHOP);
    expect(me.data.user.role).toBe('demo');
    // ログアウトで無効
    await who('POST', '/api/admin/logout');
    expect((await who('GET', '/api/admin/me')).status).toBe(401);
  });

  it('パスワードは PBKDF2 のハッシュで保存され、平文は入らない', async () => {
    const row = await ctx.db.prepare('SELECT password_hash FROM users LIMIT 1').first<{ password_hash: string }>();
    expect(row!.password_hash).toMatch(/^pbkdf2\$100000\$/);
    expect(row!.password_hash).not.toContain(DEMO_PASSWORD);
    const h1 = await hashPassword('same');
    const h2 = await hashPassword('same');
    expect(h1).not.toBe(h2); // 毎回違う salt
  });

  it('別のサイトからの更新リクエスト(Origin 違い)は 403', async () => {
    const r = await call('POST', '/api/admin/login', { email: 'a@example.com', password: 'x' }, { Origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });
});

describe('店側: 予約一覧・設定・集計(マルチテナント)', () => {
  let hinata: ReturnType<typeof api>;
  let yasuragi: ReturnType<typeof api>;
  beforeAll(async () => {
    hinata = api(ctx.env);
    yasuragi = api(ctx.env);
    await hinata('POST', '/api/admin/login', { email: 'demo-hinata@example.com', password: DEMO_PASSWORD });
    await yasuragi('POST', '/api/admin/login', { email: 'demo-yasuragi@example.com', password: DEMO_PASSWORD });
  });

  it('自分の店の予約だけが見える(他の店は見えない)', async () => {
    const from = addDays(jstNow().date, -6);
    const to = jstNow().date;
    const a = await hinata('GET', `/api/admin/bookings?from=${from}&to=${to}`);
    const b = await yasuragi('GET', `/api/admin/bookings?from=${from}&to=${to}`);
    expect(a.status).toBe(200);
    expect(a.data.bookings.length).toBeGreaterThan(0);
    const names = (r: any) => new Set(r.data.bookings.map((x: any) => x.serviceName));
    expect(names(a).has('カット') || names(a).has('カラー') || names(a).has('ヘッドスパ') || names(a).has('カット + カラー')).toBe(true);
    for (const n of names(b)) expect(String(n)).not.toMatch(/^(カット|カラー|ヘッドスパ)/);
    expect((await hinata('GET', `/api/admin/bookings?from=${from}&to=${addDays(from, 40)}`)).status).toBe(422);
  });

  it('他の店の予約はキャンセルできない(404)。自分の店なら店側からキャンセルでき、期限に関係なく可', async () => {
    const day = jstNow().date;
    const mine = await hinata('GET', `/api/admin/bookings?from=${day}&to=${addDays(day, 10)}`);
    const target = mine.data.bookings.find((x: any) => x.status === 'confirmed');
    expect(target).toBeTruthy();
    expect((await yasuragi('POST', `/api/admin/bookings/${target.id}/cancel`)).status).toBe(404);
    const ok = await hinata('POST', `/api/admin/bookings/${target.id}/cancel`);
    expect(ok.status).toBe(200);
    expect(ok.data.booking.cancelledBy).toBe('shop');
    expect((await hinata('POST', `/api/admin/bookings/${target.id}/cancel`)).status).toBe(409);
  });

  it('売上の集計: キャンセルを除いた日別・メニュー別', async () => {
    const r = await hinata('GET', '/api/admin/stats?days=14');
    expect(r.status).toBe(200);
    expect(r.data.daily).toHaveLength(14);
    const sum = r.data.daily.reduce((s: number, d: any) => s + d.revenue, 0);
    expect(sum).toBe(r.data.totals.revenue);
    const direct = await ctx.db
      .prepare("SELECT COALESCE(SUM(price_yen),0) AS s FROM bookings WHERE tenant_id='t_hinata' AND status='confirmed' AND date BETWEEN ? AND ?")
      .bind(r.data.from, r.data.to)
      .first<{ s: number }>();
    expect(r.data.totals.revenue).toBe(direct!.s);
    expect(r.data.byService.reduce((s: number, x: any) => s + x.revenue, 0)).toBe(sum);
  });

  it('デモのアカウントは営業時間・料金・休日は変えられるが、メニュー名の追加・変更はできない', async () => {
    const settings = await hinata('GET', '/api/admin/settings');
    const hours = settings.data.hours.map((h: any) => (h.weekday === 3 ? { ...h, closeMin: 18 * 60 } : h));
    const put = await hinata('PUT', '/api/admin/hours', hours);
    expect(put.status).toBe(200);
    expect(put.data.hours.find((h: any) => h.weekday === 3).closeMin).toBe(1080);
    expect((await hinata('PUT', '/api/admin/hours', hours.slice(1))).status).toBe(422);
    expect((await hinata('PUT', '/api/admin/hours', hours.map((h: any) => (h.weekday === 2 ? { ...h, openMin: 1200, closeMin: 600 } : h)))).status).toBe(422);

    expect((await hinata('PATCH', '/api/admin/services/s_h_cut', { priceYen: 6000 })).status).toBe(200);
    expect((await hinata('PATCH', '/api/admin/services/s_h_cut', { name: '宣伝文' })).status).toBe(403);
    expect((await hinata('POST', '/api/admin/services', { name: '新メニュー', durationMin: 30, priceYen: 1000 })).status).toBe(403);
    expect((await hinata('PATCH', '/api/admin/services/s_y_30', { priceYen: 1 })).status).toBe(404); // 他の店のメニュー

    const hd = await hinata('POST', '/api/admin/holidays', { date: addDays(jstNow().date, 40), note: '好きな文章' });
    expect(hd.data.holidays.find((h: any) => h.date === addDays(jstNow().date, 40)).note).toBe('臨時休業'); // デモは定型文に置き換え
    const del = await hinata('DELETE', `/api/admin/holidays/${addDays(jstNow().date, 40)}`);
    expect(del.data.holidays.find((h: any) => h.date === addDays(jstNow().date, 40))).toBeUndefined();
  });

  it('オーナー用アカウントはメニューの追加・名前の変更ができ、お客様側にも反映される', async () => {
    await ctx.db
      .prepare("INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ('u_own','t_yasuragi','owner@example.com',?, 'owner')")
      .bind(await hashPassword('owner-password-1'))
      .run();
    const owner = api(ctx.env);
    expect((await owner('POST', '/api/admin/login', { email: 'owner@example.com', password: 'owner-password-1' })).status).toBe(200);
    const added = await owner('POST', '/api/admin/services', { name: '足つぼ 20 分', durationMin: 30, priceYen: 2500 });
    expect(added.status).toBe(201);
    const pub = await owner('GET', '/api/shops/yasuragi-seitai');
    expect(pub.data.services.some((s: any) => s.name === '足つぼ 20 分')).toBe(true);
    const id = added.data.services.find((s: any) => s.name === '足つぼ 20 分').id;
    await owner('PATCH', `/api/admin/services/${id}`, { active: false });
    const pub2 = await owner('GET', '/api/shops/yasuragi-seitai');
    expect(pub2.data.services.some((s: any) => s.id === id)).toBe(false); // 非公開にすると予約画面から消える
    expect((await owner('POST', '/api/admin/services', { name: '', durationMin: 30, priceYen: 1 })).status).toBe(422);
    expect((await owner('POST', '/api/admin/services', { name: 'x', durationMin: 20, priceYen: 1 })).status).toBe(422);
  });
});

describe('デモの初期化・回数制限', () => {
  it('リセットで予約が初期状態に戻り、ユーザーとログイン中のセッションは残る', async () => {
    const who = api(ctx.env);
    await who('POST', '/api/admin/login', { email: 'demo-yasuragi@example.com', password: DEMO_PASSWORD });
    await ctx.db.prepare("DELETE FROM bookings WHERE tenant_id = 't_yasuragi'").run().catch(() => {});
    const { resetDemo } = await import('../src/worker/seed');
    const r = await resetDemo(ctx.env);
    expect(r.bookings).toBeGreaterThan(50);
    expect((await who('GET', '/api/admin/me')).status).toBe(200);
    const av = await call('GET', `/api/shops/${SHOP}/availability?date=${openDate}&serviceId=s_h_cut`);
    expect(av.data.slots.find((s: any) => s.start === 600).available).toBe(true); // テストで入れた予約は消えた
  });

  it('リセット用の API は合言葉がないと 403', async () => {
    expect((await call('POST', '/api/internal/reset')).status).toBe(403);
    expect((await call('POST', '/api/internal/reset', undefined, { 'X-Reset-Token': 'x' })).status).toBe(403);
  });

  it('デモ時: IP ごとの予約回数の上限で 429、全体の上限でも 429', async () => {
    const c2 = await seeded({ DEMO_MODE: 'true', DEMO_BOOKINGS_PER_IP_PER_DAY: '2', DEMO_BOOKINGS_TOTAL_PER_DAY: '3' });
    try {
      const w = api(c2.env);
      const ipA = { 'CF-Connecting-IP': '203.0.113.1' };
      const post = (startMin: number, ip: Record<string, string>) =>
        w('POST', `/api/shops/${SHOP}/bookings`, { serviceId: 's_h_spa', date: openDate, startMin, name: 'a' }, ip);
      expect((await post(600, ipA)).status).toBe(201);
      expect((await post(660, ipA)).status).toBe(201);
      const third = await post(720, ipA);
      expect(third.status).toBe(429);
      expect(third.data.demoLimit).toBe(true);
      expect((await post(720, { 'CF-Connecting-IP': '203.0.113.2' })).status).toBe(201); // 別 IP は通る(全体 3 件目)
      const over = await post(780, { 'CF-Connecting-IP': '203.0.113.3' });
      expect(over.status).toBe(429);
      expect(over.data.error).toContain('本日のデモの上限');
    } finally {
      await c2.mf.dispose();
    }
  });

  it('デモ時: ログインの試行回数にも上限がある', async () => {
    const c3 = await seeded({ DEMO_MODE: 'true', DEMO_LOGIN_PER_IP_PER_DAY: '3' });
    try {
      const w = api(c3.env);
      const ip = { 'CF-Connecting-IP': '198.51.100.9' };
      for (let i = 0; i < 3; i++) expect((await w('POST', '/api/admin/login', { email: 'x@example.com', password: 'bad' }, ip)).status).toBe(401);
      expect((await w('POST', '/api/admin/login', { email: 'x@example.com', password: 'bad' }, ip)).status).toBe(429);
    } finally {
      await c3.mf.dispose();
    }
  });
});
