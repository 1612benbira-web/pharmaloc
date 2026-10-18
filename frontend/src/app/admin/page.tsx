'use client';
import { useState } from 'react';
import { Badge, BarChart, Button, Card, Input, Notice, Page, Select, Stat, useFetch } from '@/components/ui';
import { api, errMsg, type Obj } from '@/lib/api';
import { RequireRole } from '@/lib/auth';
import { ALERT_LABEL, dt, fcfa, STATUS_LABEL } from '@/lib/format';
import { LazyMap, MapView } from '@/components/MapView';

const TABS = ['Aperçu', 'Demandes', 'Finances', 'Pharmacies', 'Utilisateurs', 'Livreurs', 'Audit'] as const;
const RESET_ROLE: Record<string, string> = { PATIENT: 'Patient', PHARMACIST: 'Pharmacien', DELIVERY_AGENT: 'Livreur', ADMIN: 'Admin' };
const ROLE_LABEL: Record<string, string> = { PATIENT: 'Patients', PHARMACIST: 'Pharmaciens', DELIVERY_AGENT: 'Livreurs', ADMIN: 'Admins' };

function Admin() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Aperçu');
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null);
  const dash = useFetch<Obj>('/dashboard/admin', 30000);
  const requests = useFetch<Obj[]>('/users/requests', 20000);
  const resetReqs = useFetch<Obj[]>('/users/reset-requests', 20000);
  const [linkMsg, setLinkMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null);
  const fin = useFetch<Obj>(tab === 'Finances' ? '/settlements/overview' : null, 20000);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const pharmacies = useFetch<Obj[]>(tab === 'Pharmacies' ? '/pharmacies?all=true&limit=100' : null);
  const users = useFetch<Obj[]>(tab === 'Utilisateurs' ? '/users?limit=100' : null);
  const agents = useFetch<Obj[]>(tab === 'Livreurs' ? '/agents' : null);
  const audit = useFetch<Obj[]>(tab === 'Audit' ? '/audit-logs?limit=50' : null);
  const [nu, setNu] = useState({ firstName: '', lastName: '', email: '', password: '', role: 'PHARMACIST', pharmacyId: '' });
  /** Lien de réinitialisation à usage unique (1 h) à transmettre à la personne APRÈS avoir vérifié son identité. */
  const resetLink = async (id: string, fromCard = false) => {
    if (!window.confirm('Générer un lien de réinitialisation ? Ne le transmettez qu’après avoir vérifié l’identité de la personne.')) return;
    try {
      const r = await api<{ data: Obj }>(`/users/${id}/reset-token`, { method: 'POST' });
      const url = `${window.location.origin}${r.data.path}`;
      try { await navigator.clipboard.writeText(url); } catch { /* copie impossible : le lien reste affiché */ }
      const ok = { t: 'ok' as const, m: `Lien à transmettre (valable 1 h, usage unique, copié dans le presse-papiers) : ${url}` };
      fromCard ? setLinkMsg(ok) : setMsg(ok);
      resetReqs.reload();
    } catch (e) { const bad = { t: 'error' as const, m: errMsg(e) }; fromCard ? setLinkMsg(bad) : setMsg(bad); }
  };
  const run = async (fn: () => Promise<unknown>, ok: string, reload: () => void) => { try { await fn(); setMsg({ t: 'ok', m: ok }); reload(); dash.reload(); } catch (e) { setMsg({ t: 'error', m: errMsg(e) }); } };
  const decide = (id: string, decision: 'approve' | 'reject') =>
    run(() => api(`/users/${id}/approval`, { method: 'POST', body: decision === 'reject' ? { decision, reason: reasons[id] } : { decision } }), decision === 'approve' ? 'Demande acceptée.' : 'Demande refusée.', requests.reload);
  const s = dash.data?.stats; const c = dash.data?.charts;

  return (
    <Page title="Administration" subtitle="Supervision de la plateforme">
      {((resetReqs.data?.length ?? 0) > 0 || linkMsg) && (
        <Card className="mb-4 border-amber-300 bg-amber-50">
          <h2 className="font-bold">🔑 Demandes de réinitialisation de mot de passe{(resetReqs.data?.length ?? 0) > 0 && ` (${resetReqs.data!.length})`}</h2>
          {(resetReqs.data?.length ?? 0) > 0 && <p className="mt-1 text-sm text-ink/70">Vérifiez l’identité de la personne (appel, WhatsApp…) <b>avant</b> de lui transmettre le lien. Il est valable 1 heure et ne sert qu’une fois.</p>}
          <div className="mt-3 space-y-2">
            {resetReqs.data?.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 text-sm">
                <div>
                  <p><b>{r.firstName} {r.lastName}</b> <span className="text-ink/60">· {RESET_ROLE[r.role] ?? r.role}</span></p>
                  <p className="text-ink/60">{r.email} · demandé le {dt(r.requestedAt)}</p>
                </div>
                <Button onClick={() => resetLink(r.id, true)}>Générer le lien</Button>
              </div>
            ))}
          </div>
          {linkMsg && (
            <div className="mt-3 space-y-2">
              <Notice tone={linkMsg.t}>{linkMsg.m}</Notice>
              <Button variant="outline" onClick={() => setLinkMsg(null)}>{linkMsg.t === 'ok' ? 'J’ai transmis le lien' : 'Fermer'}</Button>
            </div>
          )}
        </Card>
      )}
      <div className="mb-4 flex flex-wrap gap-1 border-b border-brand-100">{TABS.map((t) => <button key={t} onClick={() => { setTab(t); setMsg(null); }} className={`rounded-t-lg px-4 py-2 text-sm font-semibold ${tab === t ? 'bg-brand-600 text-white' : 'text-brand-800 hover:bg-brand-50'}`}>{t}{t === 'Demandes' && !!requests.data?.length && <span className="ml-1 rounded-full bg-red-600 px-1.5 text-xs text-white">{requests.data.length}</span>}</button>)}</div>
      {msg && <div className="mb-3"><Notice tone={msg.t}>{msg.m}</Notice></div>}

      {tab === 'Aperçu' && s && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Utilisateurs" value={s.users} /><Stat label="Pharmacies" value={s.pharmacies} /><Stat label="À valider" value={s.pharmaciesPendingValidation} tone={s.pharmaciesPendingValidation ? 'amber' : undefined} /><Stat label="Médicaments" value={s.medicines} />
            <Stat label="Commandes" value={s.orders} /><Stat label="Chiffre d’affaires livré" value={fcfa(s.revenue)} tone="green" /><Stat label="Livraisons actives" value={s.activeDeliveries} /><Stat label="Alertes stock ouvertes" value={s.openAlerts} tone={s.openAlerts ? 'red' : undefined} />
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Card><h2 className="mb-2 font-semibold">Commandes par jour</h2><BarChart data={c.ordersPerDay} x="date" y="orders" color="#0ea5e9" /></Card>
            <Card><h2 className="mb-2 font-semibold">Chiffre d’affaires par jour</h2><BarChart data={c.ordersPerDay} x="date" y="revenue" fmt={fcfa} /></Card>
            <Card><h2 className="mb-2 font-semibold">Commandes par statut</h2><div className="space-y-1 text-sm">{c.ordersByStatus.map((o: Obj) => <div key={o.status} className="flex items-center gap-2"><span className="w-32">{STATUS_LABEL[o.status]}</span><div className="h-3 flex-1 rounded bg-brand-50"><div className="h-3 rounded bg-brand-600" style={{ width: `${(o.count / Math.max(1, s.orders)) * 100}%` }} /></div><b>{o.count}</b></div>)}</div></Card>
            <Card><h2 className="mb-2 font-semibold">Utilisateurs et alertes</h2><div className="flex flex-wrap gap-2">{Object.entries(s.usersByRole).map(([r, n]) => <span key={r} className="rounded-lg bg-brand-50 px-3 py-2 text-sm">{ROLE_LABEL[r]} <b>{String(n)}</b></span>)}</div>
              <div className="mt-3 flex flex-wrap gap-2">{c.alertsByType.map((a: Obj) => <Badge key={a.type} tone="amber">{ALERT_LABEL[a.type]} : {a.count}</Badge>)}{c.alertsByType.length === 0 && <span className="text-sm text-ink/50">Aucune alerte.</span>}</div>
              <p className="mt-3 text-sm text-ink/60">Stocks suivis : {s.stockLines} · en faible/rupture : {s.stockLowOrOut}</p></Card>
          </div>
        </>
      )}

      {tab === 'Demandes' && (
        <div className="space-y-3">
          {requests.data?.length === 0 && <Card className="text-center text-ink/60">Aucune demande en attente ✅</Card>}
          {requests.data?.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-semibold">{r.role === 'PHARMACIST' ? '🏪 Pharmacie' : '🛵 Livreur'} · {r.firstName} {r.lastName}</p><p className="text-sm text-ink/60">{r.email} · {r.phone} · demandé le {dt(r.createdAt)}</p></div><Badge tone="amber">À valider</Badge>
              </div>
              {r.pharmacy && (
                <div className="mt-2 rounded-xl bg-brand-50 p-3 text-sm">
                  <p className="font-semibold">{r.pharmacy.name}</p>
                  <p>N° d’agrément : <b>{r.pharmacy.licenseNumber ?? '—'}</b></p>
                  <p>{r.pharmacy.address}{r.pharmacy.neighborhood && `, ${r.pharmacy.neighborhood}`} · {r.pharmacy.city}</p>
                  <p>Livraison {r.pharmacy.offersDelivery ? 'oui' : 'non'} · Retrait {r.pharmacy.offersPickup ? 'oui' : 'non'} · {r.pharmacy.is24h ? '24 h/24' : 'horaires définis'}</p>
                  <div className="mt-2"><LazyMap label="Vérifier la position sur la carte"><MapView markers={[{ id: 'p', lat: r.pharmacy.latitude, lng: r.pharmacy.longitude, kind: 'pharmacy', title: r.pharmacy.name, popup: [r.pharmacy.name, r.pharmacy.address] }]} fitKey={r.id} height={260} /></LazyMap></div>
                </div>
              )}
              {r.courier && <p className="mt-2 rounded-xl bg-brand-50 p-3 text-sm">Véhicule : <b>{r.courier.vehicle ?? '—'}</b></p>}
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Button onClick={() => decide(r.id, 'approve')}>✓ Approuver</Button>
                <div className="min-w-56 flex-1"><Input label="Motif (obligatoire pour refuser)" value={reasons[r.id] ?? ''} onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })} /></div>
                <Button variant="danger" disabled={(reasons[r.id] ?? '').trim().length < 3} onClick={() => decide(r.id, 'reject')}>✕ Refuser</Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'Finances' && fin.data && (
        <div className="space-y-4">
          <Notice tone="info">Mode DEMO : aucun argent réel. Répartition à la livraison : médicaments → pharmacie, frais de livraison → livreur. En espèces, le livreur garde ses frais et remet le reste.</Notice>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Volume total livré" value={fcfa(fin.data.volume.total)} tone="green" />
            <Stat label="Payé en ligne" value={fcfa(fin.data.volume.online)} />
            <Stat label="Espèces à la livraison" value={fcfa(fin.data.volume.cashDelivery)} />
            <Stat label="Espèces au retrait" value={fcfa(fin.data.volume.cashPickup)} />
          </div>
          <Card>
            <h2 className="mb-2 font-semibold">Espèces détenues par les livreurs (plafond {fcfa(fin.data.cashLimit)})</h2>
            {fin.data.cashHeldByCouriers.length === 0 ? <p className="text-sm text-ink/60">Aucune espèce en attente de remise ✅</p> : (
              <table className="w-full text-left text-sm"><thead className="text-xs uppercase text-ink/50"><tr><th className="py-2">Livreur</th><th>Courses</th><th>À remettre</th><th>Depuis</th></tr></thead>
                <tbody>{fin.data.cashHeldByCouriers.map((c: Obj) => <tr key={c.courierId} className="border-t border-brand-50"><td className="py-2 font-medium">{c.name}</td><td>{c.count}</td><td className={c.amount > fin.data!.cashLimit ? 'font-bold text-red-700' : 'font-semibold'}>{fcfa(c.amount)}</td><td>{c.oldestDays} j</td></tr>)}</tbody></table>
            )}
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold">Versements à corriger</h2>
            {fin.data.payoutsToFix.length === 0 ? <p className="text-sm text-ink/60">Aucun versement en attente ou en échec ✅</p> : (
              <div className="space-y-2">{fin.data.payoutsToFix.map((p: Obj) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 p-3 text-sm">
                  <div><b>{p.recipientType === 'PHARMACY' ? 'Pharmacie' : 'Livreur'}</b> · {fcfa(p.amount)} · <Badge tone={p.status === 'failed' ? 'red' : 'amber'}>{p.status === 'failed' ? 'Échec' : 'En attente'}</Badge><p className="text-xs text-ink/60">{p.reason ?? '—'} · {p.attempts} tentative(s)</p></div>
                  <Button variant="outline" onClick={() => run(() => api(`/settlements/${p.settlementId}/retry`, { method: 'POST' }), 'Relance effectuée.', fin.reload)}>Relancer</Button>
                </div>
              ))}</div>
            )}
          </Card>
          {fin.data.deliveredWithoutSettlement > 0 && (
            <Notice>{fin.data.deliveredWithoutSettlement} commande(s) livrée(s) sans répartition. <button className="font-semibold underline" onClick={() => run(() => api('/settlements/reconcile', { method: 'POST' }), 'Répartitions rattrapées.', fin.reload)}>Rattraper maintenant</button></Notice>
          )}
        </div>
      )}

      {tab === 'Pharmacies' && (
        <div className="space-y-3">{pharmacies.data?.map((p) => (
          <Card key={p.id} className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">{p.name}</p><p className="text-sm text-ink/60">{p.address} · {p.neighborhood}{p.licenseNumber && ` · agrément ${p.licenseNumber}`}</p><p className="text-xs text-ink/40">ID : {p.id}</p></div>
            <div className="flex items-center gap-2">{p.isValidated ? <Badge tone="green">Validée</Badge> : <Badge tone="amber">En attente</Badge>}
              <Button variant={p.isValidated ? 'outline' : 'primary'} onClick={() => run(() => api(`/pharmacies/${p.id}/validation`, { method: 'PATCH', body: { isValidated: !p.isValidated } }), p.isValidated ? 'Pharmacie suspendue.' : 'Pharmacie validée.', pharmacies.reload)}>{p.isValidated ? 'Suspendre' : 'Valider'}</Button></div></Card>
        ))}</div>
      )}

      {tab === 'Utilisateurs' && (
        <>
          <Card className="mb-4"><h2 className="mb-3 font-semibold">Créer un compte professionnel</h2>
            <div className="grid gap-3 sm:grid-cols-3"><Input label="Prénom" value={nu.firstName} onChange={(e) => setNu({ ...nu, firstName: e.target.value })} /><Input label="Nom" value={nu.lastName} onChange={(e) => setNu({ ...nu, lastName: e.target.value })} /><Input label="Email" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
              <Input label="Mot de passe" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
              <Select label="Rôle" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}><option value="PHARMACIST">Pharmacien</option><option value="DELIVERY_AGENT">Livreur</option><option value="ADMIN">Administrateur</option><option value="PATIENT">Patient</option></Select>
              {nu.role === 'PHARMACIST' && <Input label="ID de la pharmacie" value={nu.pharmacyId} onChange={(e) => setNu({ ...nu, pharmacyId: e.target.value })} placeholder="Voir l’onglet Pharmacies" />}</div>
            <Button className="mt-3" onClick={() => run(() => api('/users', { method: 'POST', body: { ...nu, pharmacyId: nu.role === 'PHARMACIST' && nu.pharmacyId ? nu.pharmacyId : undefined } }), 'Compte créé.', users.reload)}>Créer</Button></Card>
          <Card className="overflow-x-auto !p-0"><table className="w-full text-left text-sm"><thead className="bg-brand-50 text-xs uppercase text-ink/60"><tr><th className="p-3">Nom</th><th>Email</th><th>Rôle</th><th>État</th><th /></tr></thead>
            <tbody>{users.data?.map((u) => <tr key={u.id} className="border-t border-brand-50"><td className="p-3">{u.firstName} {u.lastName}</td><td>{u.email}</td><td>{u.role}</td><td>{u.isActive ? <Badge tone="green">Actif</Badge> : <Badge tone="red">Désactivé</Badge>}</td>
              <td className="pr-3 text-right"><Button variant="ghost" onClick={() => resetLink(u.id)}>Lien mot de passe</Button><Button variant="ghost" onClick={() => run(() => api(`/users/${u.id}/status`, { method: 'PATCH', body: { isActive: !u.isActive } }), u.isActive ? 'Compte désactivé.' : 'Compte réactivé.', users.reload)}>{u.isActive ? 'Désactiver' : 'Réactiver'}</Button></td></tr>)}</tbody></table></Card>
        </>
      )}

      {tab === 'Livreurs' && (
        <div className="grid gap-3 sm:grid-cols-2">{agents.data?.map((a) => (
          <Card key={a.user._id}><div className="flex justify-between"><p className="font-semibold">{a.user.firstName} {a.user.lastName}</p>{a.profile?.isAvailable ? <Badge tone="green">Disponible</Badge> : <Badge tone="gray">Indisponible</Badge>}</div>
            <p className="text-sm text-ink/60">{a.profile?.vehicle ?? 'Véhicule non renseigné'} · {a.activeDeliveries} livraison(s) en cours</p></Card>
        ))}</div>
      )}

      {tab === 'Audit' && (
        <Card className="overflow-x-auto !p-0"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-brand-50 text-xs uppercase text-ink/60"><tr><th className="p-3">Date</th><th>Action</th><th>Entité</th><th>Détails</th><th>IP</th></tr></thead>
          <tbody>{audit.data?.map((l) => <tr key={l._id} className="border-t border-brand-50"><td className="p-3">{dt(l.createdAt)}</td><td className="font-medium">{l.action}</td><td>{l.entity ?? '—'}</td><td className="max-w-xs truncate text-ink/60">{l.metadata ? JSON.stringify(l.metadata) : ''}</td><td className="text-ink/50">{l.ip}</td></tr>)}</tbody></table></Card>
      )}
    </Page>
  );
}
export default function P() { return <RequireRole roles={['ADMIN']}><Admin /></RequireRole>; }
