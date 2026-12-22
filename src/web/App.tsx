import { useEffect, useState } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api';
import { Home } from './Home';
import { ShopPage } from './ShopPage';
import { LookupPage } from './LookupPage';
import { AdminLogin } from './admin/AdminLogin';
import { Dashboard } from './admin/Dashboard';

export function App() {
  const { pathname } = useLocation();
  const [demo, setDemo] = useState(true);
  useEffect(() => {
    api<{ demo: boolean }>('GET', '/api/shops').then((r) => setDemo(r.demo)).catch(() => {});
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      {demo && <div className="demo-bar">デモ環境です。架空の店・架空のデータで、毎日 3:00(日本時間)に初期状態へ戻ります。</div>}
      <header className="site-header">
        <Link to="/" className="brand"><span className="logo">予</span> 予約管理 SaaS デモ</Link>
        <nav>
          <Link to="/booking">予約の確認・キャンセル</Link>
          <Link to="/admin">店側ログイン</Link>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/s/:slug" element={<ShopPage />} />
          <Route path="/booking" element={<LookupPage />} />
          <Route path="/booking/:code" element={<LookupPage />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<Dashboard />} />
          <Route path="*" element={<div className="card"><h1>ページが見つかりません</h1><Link to="/">トップへ</Link></div>} />
        </Routes>
      </main>
      <footer>個人制作のポートフォリオ作品(Suno12)。決済機能は含みません。</footer>
    </>
  );
}
