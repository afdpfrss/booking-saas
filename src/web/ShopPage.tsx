import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, WEEK, api, fmtDateLong, hhmm, wdOf, yen, type Booking, type Holiday, type HourRow, type ShopInfo, type Service, type Slot } from './api';

interface ShopData { shop: ShopInfo; hours: HourRow[]; services: Service[]; holidays: Holiday[]; today: string }

export function ShopPage() {
  const { slug } = useParams();
  const [data, setData] = useState<ShopData | null>(null);
  const [err, setErr] = useState('');
  const [service, setService] = useState<Service | null>(null);
  const [date, setDate] = useState('');
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotErr, setSlotErr] = useState('');
  const [start, setStart] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [done, setDone] = useState<Booking | null>(null);

  useEffect(() => {
    setData(null);
    api<ShopData>('GET', `/api/shops/${slug}`).then(setData).catch((e) => setErr(e.message));
  }, [slug]);

  const loadSlots = (d: string, s: Service) => {
    setSlots(null);
    setSlotErr('');
    api<{ slots: Slot[] }>('GET', `/api/shops/${slug}/availability?date=${d}&serviceId=${s.id}`)
      .then((r) => setSlots(r.slots))
      .catch((e) => setSlotErr(e.message));
  };

  useEffect(() => {
    if (date && service) {
      setStart(null);
      loadSlots(date, service);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, service]);

  if (err) return <div className="card"><p className="error">{err}</p><Link to="/">トップへ</Link></div>;
  if (!data) return <p className="muted">読み込み中…</p>;
  const { shop } = data;

  if (done) {
    return (
      <div className="card done">
        <h1>予約が完了しました</h1>
        <p className="muted">{shop.name}</p>
        <div className="code-box" data-testid="code">{done.code}</div>
        <p>この <strong>確認コード</strong> は予約の確認・キャンセルに使います。メールは送信しないので、控えておいてください。</p>
        <dl className="summary">
          <dt>メニュー</dt><dd>{done.serviceName}({yen(done.priceYen)})</dd>
          <dt>日時</dt><dd>{fmtDateLong(done.date)} {hhmm(done.startMin)}〜{hhmm(done.endMin)}</dd>
          <dt>お名前</dt><dd>{done.customerName}</dd>
        </dl>
        <p className="muted">キャンセルは開始の {shop.cancelDeadlineHours} 時間前までできます。</p>
        <div className="row">
          <Link className="btn" to={`/booking/${done.code}`}>予約を確認する</Link>
          <Link className="btn ghost" to="/">トップへ</Link>
        </div>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service || !date || start == null) return;
    setBusy(true);
    setFormErr('');
    try {
      const r = await api<{ booking: Booking }>('POST', `/api/shops/${slug}/bookings`, { serviceId: service.id, date, startMin: start, name, phone });
      setDone(r.booking);
    } catch (e2) {
      setFormErr((e2 as ApiError).message);
      if (e2 instanceof ApiError && e2.status === 409) {
        setStart(null);
        loadSlots(date, service);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="shop-head">
        <span className="tag">{shop.category}</span>
        <h1>{shop.name}</h1>
        <p className="muted">{shop.description}</p>
        <p className="hours-line">{hoursSummary(data.hours)}</p>
      </div>

      <section className="card">
        <h2><span className="step">1</span>メニューを選ぶ</h2>
        <div className="menu-list">
          {data.services.map((s) => (
            <button key={s.id} type="button" className={`menu-item ${service?.id === s.id ? 'selected' : ''}`} onClick={() => setService(s)} aria-pressed={service?.id === s.id}>
              <span className="menu-name">{s.name}</span>
              <span className="muted">{s.durationMin} 分</span>
              <span className="price">{yen(s.priceYen)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className={`card ${service ? '' : 'disabled'}`}>
        <h2><span className="step">2</span>日にちを選ぶ</h2>
        {service ? <Calendar data={data} value={date} onChange={setDate} /> : <p className="muted">先にメニューを選んでください。</p>}
      </section>

      <section className={`card ${service && date ? '' : 'disabled'}`}>
        <h2><span className="step">3</span>時間を選ぶ</h2>
        {!date && <p className="muted">日にちを選ぶと、空いている時間が表示されます。</p>}
        {date && !slots && !slotErr && <p className="muted">読み込み中…</p>}
        {slotErr && <p className="error">{slotErr}</p>}
        {slots && slots.length === 0 && <p className="muted">この日は予約できません。別の日を選んでください。</p>}
        {slots && slots.length > 0 && (
          <>
            <p className="muted">{fmtDateLong(date)}</p>
            <div className="slots">
              {slots.map((s) => (
                <button key={s.start} type="button" disabled={!s.available} className={`slot ${start === s.start ? 'selected' : ''}`} onClick={() => setStart(s.start)} aria-pressed={start === s.start}>
                  {hhmm(s.start)}
                </button>
              ))}
            </div>
            {slots.every((s) => !s.available) && <p className="muted">この日の空きはありません。</p>}
          </>
        )}
      </section>

      <form className={`card ${start != null ? '' : 'disabled'}`} onSubmit={submit}>
        <h2><span className="step">4</span>お客様情報</h2>
        {start != null && service && (
          <p className="pick">{fmtDateLong(date)} {hhmm(start)}〜{hhmm(start + service.durationMin)} / {service.name} / {yen(service.priceYen)}</p>
        )}
        <label>お名前<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required disabled={start == null} autoComplete="off" /></label>
        <label>電話番号(任意)<input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} inputMode="tel" disabled={start == null} autoComplete="off" /></label>
        {formErr && <p className="error" role="alert">{formErr}</p>}
        <button className="btn" disabled={start == null || busy || !name.trim()}>{busy ? '送信中…' : '予約する'}</button>
        <p className="muted small-text">デモのため、実際の予約・連絡は行われません。入力は架空の名前でお願いします。</p>
      </form>
    </>
  );
}

function hoursSummary(hours: HourRow[]) {
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order
    .map((wd) => {
      const h = hours.find((x) => x.weekday === wd);
      return `${WEEK[wd]} ${h && h.openMin != null && h.closeMin != null ? `${hhmm(h.openMin)}-${hhmm(h.closeMin)}` : '定休'}`;
    })
    .join(' / ');
}

function Calendar({ data, value, onChange }: { data: ShopData; value: string; onChange: (d: string) => void }) {
  const today = data.today;
  const [ym, setYm] = useState(today.slice(0, 7));
  const maxDate = useMemo(() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + data.shop.maxAdvanceDays);
    return d.toISOString().slice(0, 10);
  }, [today, data.shop.maxAdvanceDays]);
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = first.getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const holidays = new Set(data.holidays.map((h) => h.date));
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setYm(d.toISOString().slice(0, 7));
  };
  const cells: Array<string | null> = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  return (
    <div className="calendar">
      <div className="cal-head">
        <button type="button" className="icon-btn" onClick={() => shift(-1)} disabled={ym <= today.slice(0, 7)} aria-label="前の月">‹</button>
        <strong>{y}年{m}月</strong>
        <button type="button" className="icon-btn" onClick={() => shift(1)} disabled={ym >= maxDate.slice(0, 7)} aria-label="次の月">›</button>
      </div>
      <div className="cal-grid">
        {WEEK.map((w, i) => (
          <div key={w} className={`cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}`}>{w}</div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const wd = wdOf(d);
          const h = data.hours.find((x) => x.weekday === wd);
          const closed = !h || h.openMin == null;
          const holiday = holidays.has(d);
          const out = d < today || d > maxDate;
          const off = out || closed || holiday;
          return (
            <button key={d} type="button" disabled={off} onClick={() => onChange(d)} aria-pressed={value === d}
              className={`cal-day ${value === d ? 'selected' : ''} ${d === today ? 'today' : ''}`} title={holiday ? '休業日' : closed ? '定休日' : ''}>
              {Number(d.slice(8))}
              {!out && (holiday || closed) && <small>休</small>}
            </button>
          );
        })}
      </div>
      <p className="muted small-text">「休」は定休日・休業日です。</p>
    </div>
  );
}
