import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';

const DEMOS = [
  { label: 'ヘアサロン ひなた(美容室)', email: 'demo-hinata@example.com' },
  { label: 'やすらぎ整体院(整体)', email: 'demo-yasuragi@example.com' },
];

export function AdminLogin() {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await api('POST', '/api/admin/login', { email, password });
      nav('/admin');
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="narrow">
      <h1>店側ログイン</h1>
      <form className="card" onSubmit={submit}>
        <label>メールアドレス<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
        <label>パスワード<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? '確認中…' : 'ログイン'}</button>
      </form>
      <div className="card demo-cred">
        <h2>デモ用アカウント</h2>
        <p className="muted">ボタンを押すと入力されます。パスワードはどちらも <code>demo-pass-2026</code> です(公開しているデモ用の値)。</p>
        {DEMOS.map((d) => (
          <div key={d.email} className="cred-row">
            <div><strong>{d.label}</strong><br /><code>{d.email}</code></div>
            <button type="button" className="btn small ghost" onClick={() => { setEmail(d.email); setPassword('demo-pass-2026'); }}>入力する</button>
          </div>
        ))}
        <p className="muted small-text">デモでは、メニュー名の追加・変更はできません(料金・営業時間・休日・予約のキャンセルは試せます)。</p>
      </div>
    </div>
  );
}
