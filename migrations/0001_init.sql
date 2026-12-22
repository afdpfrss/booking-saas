-- 店(テナント)。すべてのデータは tenant_id で分ける
CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  slot_step_min INTEGER NOT NULL DEFAULT 30,
  min_lead_min INTEGER NOT NULL DEFAULT 60,
  max_advance_days INTEGER NOT NULL DEFAULT 60,
  cancel_deadline_hours INTEGER NOT NULL DEFAULT 24
);

-- 曜日ごとの営業時間(open_min が NULL なら定休日)。分は 0:00 からの経過分
CREATE TABLE business_hours (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open_min INTEGER,
  close_min INTEGER,
  PRIMARY KEY (tenant_id, weekday)
);

CREATE TABLE holidays (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, date)
);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  price_yen INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_services_tenant ON services(tenant_id);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  service_id TEXT NOT NULL REFERENCES services(id),
  service_name TEXT NOT NULL,
  price_yen INTEGER NOT NULL,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  cancelled_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_bookings_tenant_date ON bookings(tenant_id, date);

-- 二重予約の防止: 予約が使う 15 分の枠を 1 行ずつ入れる。
-- (tenant_id, date, cell) が主キーなので、同じ枠に 2 件目は入らない(予約と枠は 1 つのバッチで原子的に登録)
CREATE TABLE booking_cells (
  tenant_id TEXT NOT NULL,
  date TEXT NOT NULL,
  cell INTEGER NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  PRIMARY KEY (tenant_id, date, cell)
);
CREATE INDEX idx_cells_booking ON booking_cells(booking_id);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'demo'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);

-- デモの乱用対策(1 日の回数制限)
CREATE TABLE rate_limits (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
