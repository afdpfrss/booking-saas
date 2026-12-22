import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, fmtDateLong, hhmm, yen, type Booking } from './api';

interface Lookup {
  booking: Booking;
  shop: { slug: string; name: string; cancelDeadlineHours: number };
  canCancel: boolean;
  cancelMessage: string | null;
}

export function LookupPage() {
  const { code: paramCode } = useParams();
  const nav = useNavigate();
  const [input, setInput] = useState(paramCode ?? '');
  const [info, setInfo] = useState<Lookup | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async (code: string) => {
    setErr('');
    setMsg('');
    setInfo(null);
    try {
      setInfo(await api<Lookup>('GET', `/api/bookings/${encodeURIComponent(code)}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    if (paramCode) load(paramCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramCode]);

  const cancel = async () => {
    if (!info || !window.confirm('この予約をキャンセルします。よろしいですか?')) return;
    setBusy(true);
    try {
      await api('POST', `/api/bookings/${info.booking.code}/cancel`);
      setMsg('予約をキャンセルしました。');
      await load(info.booking.code);
      setMsg('予約をキャンセルしました。');
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>予約の確認・キャンセル</h1>
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (input.trim()) nav(`/booking/${input.trim().toUpperCase()}`); }}>
        <label>確認コード(8 文字)<input value={input} onChange={(e) => setInput(e.target.value)} maxLength={8} placeholder="例: ABCD2345" autoComplete="off" style={{ textTransform: 'uppercase' }} /></label>
        <button className="btn" disabled={input.trim().length !== 8}>確認する</button>
      </form>
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className="ok" role="status">{msg}</p>}
      {info && (
        <div className="card">
          <span className={`badge ${info.booking.status}`}>{info.booking.status === 'confirmed' ? '予約確定' : 'キャンセル済み'}</span>
          <h2>{info.shop.name}</h2>
          <dl className="summary">
            <dt>確認コード</dt><dd>{info.booking.code}</dd>
            <dt>メニュー</dt><dd>{info.booking.serviceName}({yen(info.booking.priceYen)})</dd>
            <dt>日時</dt><dd>{fmtDateLong(info.booking.date)} {hhmm(info.booking.startMin)}〜{hhmm(info.booking.endMin)}</dd>
            <dt>お名前</dt><dd>{info.booking.customerName}</dd>
          </dl>
          {info.booking.status === 'confirmed' &&
            (info.canCancel ? (
              <button className="btn danger" onClick={cancel} disabled={busy}>この予約をキャンセルする</button>
            ) : (
              <p className="error">{info.cancelMessage}</p>
            ))}
        </div>
      )}
    </>
  );
}
