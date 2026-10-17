'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Button, Card, Input, Notice } from '@/components/ui';
import { api, errMsg } from '@/lib/api';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError('');
    try { await api('/auth/forgot-password', { method: 'POST', body: { email } }); setSent(true); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card className="space-y-4">
        <h1 className="text-2xl font-extrabold">Mot de passe oublié</h1>
        {sent ? (
          <>
            <Notice tone="ok">Votre demande est enregistrée. Un administrateur PharmaLoc va vérifier votre identité puis vous transmettre un lien de réinitialisation valable 1 heure.</Notice>
            <p className="text-sm text-ink/70">Vous avez déjà reçu un lien ? <Link href="/reinitialiser" className="font-semibold text-brand-700 underline">Choisir un nouveau mot de passe</Link></p>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
            <p className="text-sm text-ink/70">Saisissez l’email de votre compte. Pour votre sécurité, un administrateur vérifie votre identité avant de vous donner un lien de réinitialisation.</p>
            <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            {error && <Notice>{error}</Notice>}
            <Button className="w-full" disabled={busy}>Envoyer la demande</Button>
          </form>
        )}
        <p className="text-center text-sm"><Link href="/connexion" className="font-semibold text-brand-700 underline">Retour à la connexion</Link></p>
      </Card>
    </main>
  );
}
