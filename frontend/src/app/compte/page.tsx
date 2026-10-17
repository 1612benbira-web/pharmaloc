'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Input, Notice, Page } from '@/components/ui';
import { api, errMsg, session, type Session } from '@/lib/api';
import { RequireRole, useAuth } from '@/lib/auth';

function Account() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null);
  const [delPw, setDelPw] = useState('');
  const [delMsg, setDelMsg] = useState('');

  const change = async () => {
    try {
      const r = await api<{ data: Session }>('/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      session.set(r.data); // session neuve : les autres appareils sont déconnectés
      setCur(''); setNext(''); setMsg({ t: 'ok', m: 'Mot de passe modifié. Vos autres appareils ont été déconnectés.' });
    } catch (e) { setMsg({ t: 'error', m: errMsg(e) }); }
  };
  const exportData = async () => {
    try {
      const r = await api<{ data: unknown }>('/auth/me/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'mes-donnees-pharmaloc.json'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setMsg({ t: 'error', m: errMsg(e) }); }
  };
  const remove = async () => {
    if (!window.confirm('Supprimer définitivement votre compte ? Cette action est irréversible.')) return;
    try { await api('/auth/me', { method: 'DELETE', body: { password: delPw } }); session.set(null); router.push('/'); } catch (e) { setDelMsg(errMsg(e)); }
  };

  return (
    <Page title="Mon compte" subtitle={`${user?.firstName ?? ''} ${user?.lastName ?? ''} · ${user?.email ?? ''}`}>
      <div className="space-y-4">
        <Card className="space-y-3">
          <h2 className="font-bold">Changer mon mot de passe</h2>
          <form onSubmit={(e) => { e.preventDefault(); change(); }} className="grid gap-3 sm:grid-cols-2">
            <Input label="Mot de passe actuel" type="password" value={cur} onChange={(e) => setCur(e.target.value)} required autoComplete="current-password" />
            <Input label="Nouveau mot de passe" type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={8} autoComplete="new-password" />
            <div className="sm:col-span-2"><Button disabled={!cur || next.length < 8}>Modifier</Button></div>
          </form>
          {msg && <Notice tone={msg.t}>{msg.m}</Notice>}
        </Card>
        <Card className="space-y-2">
          <h2 className="font-bold">Mes données</h2>
          <p className="text-sm text-ink/70">Téléchargez une copie de vos données personnelles (profil, adresses, commandes, notifications).</p>
          <Button variant="outline" onClick={exportData}>Télécharger mes données</Button>
        </Card>
        {user?.role === 'PATIENT' && (
          <Card className="space-y-2 border-red-200">
            <h2 className="font-bold text-red-700">Supprimer mon compte</h2>
            <p className="text-sm text-ink/70">Votre identité et vos adresses sont effacées. Les commandes passées sont conservées sans votre adresse précise (obligations comptables des pharmacies). Impossible tant qu’une commande est en cours.</p>
            <div className="max-w-xs"><Input label="Votre mot de passe" type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" /></div>
            {delMsg && <Notice>{delMsg}</Notice>}
            <Button variant="danger" disabled={!delPw} onClick={remove}>Supprimer mon compte</Button>
          </Card>
        )}
        <Button variant="outline" onClick={logout}>Me déconnecter</Button>
      </div>
    </Page>
  );
}
export default function P() { return <RequireRole roles={['PATIENT', 'PHARMACIST', 'DELIVERY_AGENT', 'ADMIN']}><Account /></RequireRole>; }
