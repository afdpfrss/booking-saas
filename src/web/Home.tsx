import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';

interface ShopSummary { slug: string; name: string; description: string; category: string }

export function Home() {
  const [shops, setShops] = useState<ShopSummary[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<{ shops: ShopSummary[] }>('GET', '/api/shops').then((r) => setShops(r.shops)).catch((e) => setErr(e.message));
  }, []);
  return (
    <>
      <section className="hero">
        <h1>小さな店のための、予約管理 SaaS</h1>
        <p>1 つのシステムで複数の店の予約を受け付けられます(マルチテナント)。お客様は空き枠から選んで予約、店は管理画面で予約・メニュー・営業時間・売上を確認できます。</p>
      </section>
      <h2>お客様として予約してみる</h2>
      {err && <p className="error">{err}</p>}
      {!shops && !err && <p className="muted">読み込み中…</p>}
      <div className="grid2">
        {shops?.map((s) => (
          <Link key={s.slug} to={`/s/${s.slug}`} className="card shop-card">
            <span className="tag">{s.category}</span>
            <h3>{s.name}</h3>
            <p className="muted">{s.description}</p>
            <span className="btn small">予約する</span>
          </Link>
        ))}
      </div>
      <h2>店側の管理画面を見てみる</h2>
      <div className="card">
        <p>デモ用のアカウントでログインできます(ログイン情報はログイン画面に表示しています)。予約一覧・売上グラフ・メニュー/営業時間/休日の設定を確認できます。</p>
        <Link to="/admin/login" className="btn">管理画面へ</Link>
      </div>
    </>
  );
}
