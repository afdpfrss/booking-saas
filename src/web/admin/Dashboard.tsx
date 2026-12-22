import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api';
import { BookingsTab } from './BookingsTab';
import { SalesTab } from './SalesTab';
import { SettingsTab } from './SettingsTab';

export interface Me {
  user: { email: string; role: 'owner' | 'demo' };
  shop: { slug: string; name: string; category: string };
  today: string;
  demo: boolean;
}

type Tab = 'bookings' | 'sales' | 'settings';

export function Dashboard() {
  const nav = useNavigate();
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('bookings');

  useEffect(() => {
    api<Me>('GET', '/api/admin/me').then(setMe).catch((e: ApiError) => {
      if (e.status === 401) nav('/admin/login');
    });
  }, [nav]);

  const logout = useCallback(async () => {
    await api('POST', '/api/admin/logout');
    nav('/admin/login');
  }, [nav]);

  if (!me) return <p className="muted">読み込み中…</p>;
  const tabs: Array<[Tab, string]> = [['bookings', '予約一覧'], ['sales', '売上'], ['settings', '設定']];
  return (
    <>
      <div className="admin-head">
        <div>
          <span className="tag">管理画面</span>
          <h1>{me.shop.name}</h1>
          <p className="muted">{me.user.email}{me.user.role === 'demo' && '(デモ用アカウント)'}</p>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/s/${me.shop.slug}`} target="_blank" rel="noreferrer">お客様側を見る</a>
          <button className="btn ghost small" onClick={logout}>ログアウト</button>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === 'bookings' && <BookingsTab me={me} />}
      {tab === 'sales' && <SalesTab />}
      {tab === 'settings' && <SettingsTab me={me} />}
    </>
  );
}
