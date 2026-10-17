'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Card, Input, Notice } from '@/components/ui';
import { api, errMsg } from '@/lib/api';

export default function ResetPassword() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  // le jeton vient du lien (?token=...) ; lu côté navigateur pour garder la page statique
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get('token') ?? ''); }, []);
  const submit = async () => {
    if (password !== confirm) { setError('Les deux mots de passe ne correspondent pas'); return; }
    setBusy(true); setError('');
    try { await api('/auth/reset-password', { method: 'POST', body: { token, newPassword: password } }); setDone(true); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card className="space-y-4">
        <h1 className="text-2xl font-extrabold">Nouveau mot de passe</h1>
        {done ? (
          <>
            <Notice tone="ok">Mot de passe modifié. Toutes vos sessions ont été fermées : connectez-vous avec le nouveau mot de passe.</Notice>
            <Link href="/connexion" className="block text-center font-semibold text-brand-700 underline">Aller à la connexion</Link>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
            {!token && <Input label="Code du lien de réinitialisation" value={token} onChange={(e) => setToken(e.target.value.trim())} required />}
            <Input label="Nouveau mot de passe" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
            <Input label="Confirmer le mot de passe" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} autoComplete="new-password" />
            <p className="text-xs text-ink/60">8 caractères minimum, avec au moins une lettre et un chiffre.</p>
            {error && <Notice>{error}</Notice>}
            <Button className="w-full" disabled={busy || !token}>Enregistrer</Button>
          </form>
        )}
      </Card>
    </main>
  );
}
