import { useCallback, useEffect, useState } from 'react';
import { api, addDays, fmtDate, fmtDateLong, hhmm, weekStart, wdOf, yen, type Booking } from '../api';
import type { Me } from './Dashboard';

export function BookingsTab({ me }: { me: Me }) {
  const [view, setView] = useState<'day' | 'week'>('day');
  const [date, setDate] = useState(me.today);
  const [list, setList] = useState<Booking[] | null>(null);
  const [err, setErr] = useState('');

  const from = view === 'day' ? date : weekStart(date);
  const to = view === 'day' ? date : addDays(from, 6);

  const load = useCallback(() => {
    setErr('');
    api<{ bookings: Booking[] }>('GET', `/api/admin/bookings?from=${from}&to=${to}`)
      .then((r) => setList(r.bookings))
      .catch((e) => setErr(e.message));
  }, [from, to]);
  useEffect(() => { setList(null); load(); }, [load]);

  const cancel = async (b: Booking) => {
    if (!window.confirm(`${b.customerName} さんの予約をキャンセルします。よろしいですか?`)) return;
    try {
      await api('POST', `/api/admin/bookings/${b.id}/cancel`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const step = view === 'day' ? 1 : 7;
  const active = list?.filter((b) => b.status === 'confirmed') ?? [];

  return (
    <div>
      <div className="toolbar">
        <div className="seg">
          <button className={view === 'day' ? 'active' : ''} onClick={() => setView('day')}>日</button>
          <button className={view === 'week' ? 'active' : ''} onClick={() => setView('week')}>週</button>
        </div>
        <div className="row">
          <button className="icon-btn" onClick={() => setDate(addDays(date, -step))} aria-label="前へ">‹</button>
          <strong className="range">{view === 'day' ? fmtDateLong(date) : `${fmtDate(from)} 〜 ${fmtDate(to)}`}</strong>
          <button className="icon-btn" onClick={() => setDate(addDays(date, step))} aria-label="次へ">›</button>
          <button className="btn ghost small" onClick={() => setDate(me.today)}>今日</button>
        </div>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {!list && !err && <p className="muted">読み込み中…</p>}
      {list && (
        <>
          <p className="muted">予約 {active.length} 件 / 見込み売上 {yen(active.reduce((s, b) => s + b.priceYen, 0))}</p>
          {view === 'day' ? (
            <DayList list={list} onCancel={cancel} />
          ) : (
            <div className="week">
              {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => (
                <div key={d} className={`week-col ${d === me.today ? 'today' : ''}`}>
                  <div className="week-title">{fmtDate(d)}</div>
                  {list.filter((b) => b.date === d).length === 0 && <p className="muted small-text">予約なし</p>}
                  {list.filter((b) => b.date === d).map((b) => (
                    <div key={b.id} className={`wk-item ${b.status}`}>
                      <strong>{hhmm(b.startMin)}</strong> {b.serviceName}
                      <div className="muted small-text">{b.customerName}{b.status === 'cancelled' && '(取消)'}</div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DayList({ list, onCancel }: { list: Booking[]; onCancel: (b: Booking) => void }) {
  if (list.length === 0) return <div className="card"><p className="muted">この日の予約はありません(定休日・休業日の場合もあります)。</p></div>;
  return (
    <div className="day-list">
      {list.map((b) => (
        <div key={b.id} className={`booking-row ${b.status}`}>
          <div className="time">{hhmm(b.startMin)}<small>〜{hhmm(b.endMin)}</small></div>
          <div className="info">
            <strong>{b.serviceName}</strong> <span className="muted">{yen(b.priceYen)}</span>
            <div>{b.customerName} <span className="muted small-text">コード {b.code}</span></div>
          </div>
          <div>
            {b.status === 'confirmed' ? (
              <button className="btn ghost small danger-text" onClick={() => onCancel(b)}>キャンセル</button>
            ) : (
              <span className="badge cancelled">{b.cancelledBy === 'shop' ? '店で取消' : 'お客様が取消'}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export { wdOf };
