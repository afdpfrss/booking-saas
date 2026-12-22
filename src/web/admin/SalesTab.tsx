import { useEffect, useState } from 'react';
import { api, yen, type Stats } from '../api';

export function SalesTab() {
  const [days, setDays] = useState(14);
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setS(null);
    api<Stats>('GET', `/api/admin/stats?days=${days}`).then(setS).catch((e) => setErr(e.message));
  }, [days]);

  return (
    <div>
      <div className="toolbar">
        <div className="seg">
          {[7, 14, 30].map((d) => (
            <button key={d} className={days === d ? 'active' : ''} onClick={() => setDays(d)}>{d} 日</button>
          ))}
        </div>
        <span className="muted">キャンセルを除く / 今日までの集計</span>
      </div>
      {err && <p className="error">{err}</p>}
      {!s && !err && <p className="muted">読み込み中…</p>}
      {s && (
        <>
          <div className="stats">
            <Stat label={`売上(${days} 日)`} value={yen(s.totals.revenue)} />
            <Stat label="施術・来店数" value={`${s.totals.count} 件`} />
            <Stat label="キャンセル" value={`${s.totals.cancelled} 件`} />
            <Stat label="今後の予約" value={`${s.upcoming.count} 件 / ${yen(s.upcoming.revenue)}`} />
          </div>
          <div className="card">
            <h2>日別の売上</h2>
            <BarChart data={s.daily} />
          </div>
          <div className="card">
            <h2>メニュー別の売上</h2>
            {s.byService.length === 0 && <p className="muted">この期間の売上はありません。</p>}
            {s.byService.map((x) => {
              const max = s.byService[0].revenue || 1;
              return (
                <div key={x.name} className="hbar">
                  <span className="hbar-label">{x.name}</span>
                  <span className="hbar-track"><span style={{ width: `${(x.revenue / max) * 100}%` }} /></span>
                  <span className="hbar-val">{yen(x.revenue)}<small> {x.count}件</small></span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="muted">{label}</div>
      <div className="stat-val">{value}</div>
    </div>
  );
}

function BarChart({ data }: { data: Array<{ date: string; revenue: number; count: number }> }) {
  const W = 640, H = 220, padL = 44, padB = 26, padT = 10;
  const max = Math.max(1, ...data.map((d) => d.revenue));
  const niceMax = Math.ceil(max / 10000) * 10000 || 10000;
  const bw = (W - padL) / data.length;
  const ticks = [0, 0.5, 1].map((t) => Math.round(niceMax * t));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="日別の売上の棒グラフ">
      {ticks.map((t) => {
        const y = padT + (H - padT - padB) * (1 - t / niceMax);
        return (
          <g key={t}>
            <line x1={padL} x2={W} y1={y} y2={y} stroke="#e5e7eb" />
            <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7280">{t >= 10000 ? `${t / 10000}万` : t}</text>
          </g>
        );
      })}
      {data.map((d, i) => {
        const h = ((H - padT - padB) * d.revenue) / niceMax;
        const x = padL + i * bw;
        return (
          <g key={d.date}>
            <rect x={x + bw * 0.15} y={H - padB - h} width={bw * 0.7} height={h} rx="2" fill="#0f766e">
              <title>{`${d.date}: ${yen(d.revenue)}(${d.count} 件)`}</title>
            </rect>
            {(data.length <= 14 || i % 2 === 0) && (
              <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="#6b7280">{Number(d.date.slice(5, 7))}/{Number(d.date.slice(8))}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
