import { useEffect, useState } from 'react';
import { WEEK, api, fmtDate, hhmm, type Holiday, type HourRow, type Service } from '../api';
import type { Me } from './Dashboard';

interface Settings { hours: HourRow[]; services: Service[]; holidays: Holiday[] }
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function SettingsTab({ me }: { me: Me }) {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const isDemo = me.user.role === 'demo';

  const load = () => api<Settings>('GET', '/api/admin/settings').then(setS).catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<unknown>, okText: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: okText });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  if (!s) return <p className="muted">読み込み中…</p>;
  return (
    <div>
      {isDemo && <p className="notice">デモのアカウントでは、メニュー名の追加・変更はできません。料金・所要時間・営業時間・休日は変更できます(毎日 3:00 に元へ戻ります)。</p>}
      {msg && <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>}

      <HoursEditor hours={s.hours} onSave={(rows) => run(() => api('PUT', '/api/admin/hours', rows), '営業時間を保存しました')} />

      <div className="card">
        <h2>メニュー</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>メニュー名</th><th>所要時間(分)</th><th>料金(円)</th><th>公開</th><th /></tr></thead>
            <tbody>{s.services.map((sv) => <ServiceRow key={sv.id} sv={sv} onSave={(p) => run(() => api('PATCH', `/api/admin/services/${sv.id}`, p), `「${sv.name}」を更新しました`)} />)}</tbody>
          </table>
        </div>
        <NewService disabled={isDemo} onAdd={(v) => run(() => api('POST', '/api/admin/services', v), 'メニューを追加しました')} />
      </div>

      <div className="card">
        <h2>休日(臨時休業)</h2>
        <ul className="plain">
          {s.holidays.length === 0 && <li className="muted">登録された休日はありません</li>}
          {s.holidays.map((h) => (
            <li key={h.date} className="row between">
              <span>{fmtDate(h.date)} <span className="muted">{h.note}</span></span>
              <button className="btn ghost small danger-text" onClick={() => run(() => api('DELETE', `/api/admin/holidays/${h.date}`), '休日を削除しました')}>削除</button>
            </li>
          ))}
        </ul>
        <HolidayForm isDemo={isDemo} today={me.today} onAdd={(date, note) => run(() => api('POST', '/api/admin/holidays', { date, note }), '休日を追加しました')} />
      </div>
    </div>
  );
}

function HoursEditor({ hours, onSave }: { hours: HourRow[]; onSave: (rows: HourRow[]) => void }) {
  const [rows, setRows] = useState(hours);
  useEffect(() => {
    setRows(hours);
  }, [hours]);
  const upd = (wd: number, p: Partial<HourRow>) => setRows(rows.map((r) => (r.weekday === wd ? { ...r, ...p } : r)));
  return (
    <div className="card">
      <h2>営業時間</h2>
      {ORDER.map((wd) => {
        const r = rows.find((x) => x.weekday === wd)!;
        const closed = r.openMin == null;
        return (
          <div key={wd} className="hours-row">
            <strong className="wd">{WEEK[wd]}</strong>
            <label className="inline"><input type="checkbox" checked={closed} onChange={(e) => upd(wd, e.target.checked ? { openMin: null, closeMin: null } : { openMin: 600, closeMin: 1080 })} /> 定休日</label>
            {!closed && (
              <span className="row">
                <input type="time" step={900} value={hhmm(r.openMin!)} onChange={(e) => upd(wd, { openMin: toMin(e.target.value) })} aria-label={`${WEEK[wd]}曜の開店`} />
                〜
                <input type="time" step={900} value={hhmm(r.closeMin!)} onChange={(e) => upd(wd, { closeMin: toMin(e.target.value) })} aria-label={`${WEEK[wd]}曜の閉店`} />
              </span>
            )}
          </div>
        );
      })}
      <button className="btn" onClick={() => onSave(rows)}>営業時間を保存</button>
    </div>
  );
}

function ServiceRow({ sv, onSave }: { sv: Service; onSave: (p: Partial<Service>) => void }) {
  const [dur, setDur] = useState(String(sv.durationMin));
  const [price, setPrice] = useState(String(sv.priceYen));
  const [active, setActive] = useState(sv.active);
  useEffect(() => { setDur(String(sv.durationMin)); setPrice(String(sv.priceYen)); setActive(sv.active); }, [sv]);
  return (
    <tr>
      <td>{sv.name}</td>
      <td><input className="num" type="number" min={15} max={240} step={15} value={dur} onChange={(e) => setDur(e.target.value)} aria-label={`${sv.name}の所要時間`} /></td>
      <td><input className="num" type="number" min={0} step={100} value={price} onChange={(e) => setPrice(e.target.value)} aria-label={`${sv.name}の料金`} /></td>
      <td><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} aria-label={`${sv.name}を公開`} /></td>
      <td><button className="btn small" onClick={() => onSave({ durationMin: Number(dur), priceYen: Number(price), active })}>保存</button></td>
    </tr>
  );
}

function NewService({ onAdd, disabled }: { onAdd: (v: { name: string; durationMin: number; priceYen: number }) => void; disabled: boolean }) {
  const [name, setName] = useState('');
  const [dur, setDur] = useState('60');
  const [price, setPrice] = useState('5000');
  return (
    <form className="row wrap new-service" onSubmit={(e) => { e.preventDefault(); onAdd({ name, durationMin: Number(dur), priceYen: Number(price) }); setName(''); }}>
      <input placeholder="新しいメニュー名" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} disabled={disabled} required />
      <input className="num" type="number" step={15} min={15} max={240} value={dur} onChange={(e) => setDur(e.target.value)} disabled={disabled} aria-label="所要時間" />分
      <input className="num" type="number" step={100} min={0} value={price} onChange={(e) => setPrice(e.target.value)} disabled={disabled} aria-label="料金" />円
      <button className="btn small" disabled={disabled}>追加</button>
    </form>
  );
}

function HolidayForm({ onAdd, isDemo, today }: { onAdd: (d: string, note: string) => void; isDemo: boolean; today: string }) {
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  return (
    <form className="row wrap new-service" onSubmit={(e) => { e.preventDefault(); if (date) onAdd(date, note); setDate(''); setNote(''); }}>
      <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} required aria-label="休日の日付" />
      <input placeholder={isDemo ? 'メモ(デモでは定型文になります)' : 'メモ(例: 研修のため休業)'} value={note} onChange={(e) => setNote(e.target.value)} maxLength={40} disabled={isDemo} />
      <button className="btn small">休日を追加</button>
    </form>
  );
}
