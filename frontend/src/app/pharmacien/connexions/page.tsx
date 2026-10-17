'use client';
import { useState } from 'react';
import { Badge, Button, Card, Input, Notice, Page, Select, useFetch } from '@/components/ui';
import { API_URL, api, errMsg, type Obj } from '@/lib/api';
import { RequireRole } from '@/lib/auth';
import { dt } from '@/lib/format';

const TYPE_LABEL: Record<string, string> = {
  webhook: 'Webhooks : le logiciel envoie les changements',
  api_pull: 'API du logiciel : PharmaLoc la consulte',
  agent: 'Agent local : base de données ou export',
  csv_import: 'Import de fichier (sans installation)',
};
const STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'red' }> = { active: { label: 'Actif', tone: 'green' }, paused: { label: 'En pause', tone: 'amber' }, error: { label: 'En erreur', tone: 'red' } };
const origin = () => { try { return new URL(API_URL).origin; } catch { return ''; } };

type Secrets = { id: string; name: string; type: string; webhookSecret?: string; agentKey?: string };

function SecretsPanel({ s, onClose }: { s: Secrets; onClose: () => void }) {
  const url = `${origin()}/api/webhooks/integrations/${s.id}`;
  return (
    <Card className="mb-4 border-amber-300 bg-amber-50">
      <h2 className="font-bold">« {s.name} » : copiez ce secret maintenant</h2>
      <p className="mt-1 text-sm text-ink/70">Il ne sera <b>plus jamais affiché</b>. En cas de perte, utilisez « Renouveler le secret » (l’ancien cessera de fonctionner).</p>
      {s.webhookSecret && (
        <div className="mt-3 space-y-2 text-sm">
          <p>Adresse à donner au logiciel : <code className="break-all rounded bg-white px-1.5 py-0.5">{url}</code></p>
          <p>Secret de signature : <code className="break-all rounded bg-white px-1.5 py-0.5">{s.webhookSecret}</code></p>
          <p className="text-ink/70">Chaque envoi (POST JSON) doit contenir <code>eventId</code>, <code>mode</code> (« snapshot » ou « delta ») et <code>items</code> [{'{'} code, quantity, price?, batchNumber?, expirationDate? {'}'}], avec les en-têtes <code>X-PharmaLoc-Timestamp</code> (secondes Unix) et <code>X-PharmaLoc-Signature: sha256=…</code> = HMAC-SHA256 du texte « timestamp.corps » avec le secret. Détails dans INTEGRATIONS.md.</p>
        </div>
      )}
      {s.agentKey && (
        <div className="mt-3 space-y-2 text-sm">
          <p>Clé de l’agent : <code className="break-all rounded bg-white px-1.5 py-0.5">{s.agentKey}</code></p>
          <p className="text-ink/70">Installez l’agent sur l’ordinateur de la pharmacie (dossier <code>agent/</code>, voir INTEGRATIONS.md), puis : <code>node pharmaloc-agent.mjs init</code>, collez cette clé et l’adresse <code>{origin() || 'du serveur PharmaLoc'}</code> dans <code>agent.config.json</code>, et lancez <code>node pharmaloc-agent.mjs check</code>.</p>
        </div>
      )}
      <div className="mt-3"><Button variant="outline" onClick={onClose}>J’ai copié le secret</Button></div>
    </Card>
  );
}

function CreateForm({ onCreated }: { onCreated: (s: Secrets) => void }) {
  const [type, setType] = useState('csv_import');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [path, setPath] = useState('');
  const [authType, setAuthType] = useState('bearer');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [header, setHeader] = useState('X-API-Key');
  const [poll, setPoll] = useState('15');
  const [adv, setAdv] = useState(false);
  const [fm, setFm] = useState({ itemsPath: '', code: '', quantity: '', price: '', name: '' });
  const [zero, setZero] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setErr('');
    const body: Obj = { type, name, zeroMissing: zero };
    if (adv && fm.code && fm.quantity) body.fieldMap = Object.fromEntries(Object.entries(fm).filter(([, v]) => v));
    if (type === 'api_pull') {
      body.config = { baseUrl, path, authType, pollMinutes: Number(poll), ...(authType === 'header' ? { authHeaderName: header } : {}) };
      if (authType === 'bearer' || authType === 'header') body.credentials = { token };
      if (authType === 'basic') body.credentials = { username, password };
    }
    try {
      const r = await api<{ data: Obj }>('/integrations', { method: 'POST', body });
      setName(''); setToken(''); setPassword('');
      onCreated({ id: r.data.integration.id, name: r.data.integration.name, type, ...r.data.secrets });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Ajouter une connexion</h2>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        {[
          ['csv_import', 'Cas C : logiciel sans API', 'Je téléverse un export (CSV) quand je veux. Rien à installer.'],
          ['agent', 'Cas B / C : agent sur le poste', 'Un petit programme lit la base du logiciel (lecture seule) ou un export et envoie les changements automatiquement.'],
          ['webhook', 'Cas A : mon logiciel a des webhooks', 'Le logiciel prévient PharmaLoc à chaque changement de stock (envois signés).'],
          ['api_pull', 'Cas A : mon logiciel a une API', 'PharmaLoc consulte l’API du logiciel à intervalle régulier.'],
        ].map(([v, t, d]) => (
          <label key={v} className={`cursor-pointer rounded-xl border p-3 ${type === v ? 'border-brand-600 bg-brand-50' : 'border-brand-100'}`}>
            <input type="radio" name="type" className="mr-2" checked={type === v} onChange={() => setType(v!)} /><b>{t}</b><span className="mt-1 block text-ink/60">{d}</span>
          </label>
        ))}
      </div>
      <p className="text-xs text-ink/60">PharmaLoc <b>lit</b> vos quantités ; il n’écrit jamais dans votre logiciel. Seuls code produit, quantité, prix, lot et péremption sont reçus : aucune donnée de patient.</p>
      <Input label="Nom de la connexion" placeholder="Ex. Winpharma caisse 1" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      {type === 'api_pull' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Adresse de l’API (https://…)" placeholder="https://api.monlogiciel.sn/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          <Input label="Chemin du stock" placeholder="/stock" value={path} onChange={(e) => setPath(e.target.value)} />
          <Select label="Authentification" value={authType} onChange={(e) => setAuthType(e.target.value)}>
            <option value="bearer">Jeton (Bearer)</option><option value="header">Clé d’API dans un en-tête</option><option value="basic">Identifiant + mot de passe</option><option value="none">Aucune</option>
          </Select>
          <Input label="Relever toutes les (minutes)" type="number" min={5} max={1440} value={poll} onChange={(e) => setPoll(e.target.value)} />
          {authType === 'header' && <Input label="Nom de l’en-tête" value={header} onChange={(e) => setHeader(e.target.value)} />}
          {(authType === 'bearer' || authType === 'header') && <Input label="Jeton / clé d’API" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />}
          {authType === 'basic' && <><Input label="Identifiant" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /><Input label="Mot de passe" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></>}
        </div>
      )}
      {(type === 'api_pull' || type === 'webhook') && (
        <div>
          <button type="button" className="text-sm font-semibold text-brand-700 underline" onClick={() => setAdv(!adv)}>{adv ? 'Masquer' : 'Afficher'} la correspondance des champs (si le logiciel n’utilise pas le format PharmaLoc)</button>
          {adv && (
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <Input label="Chemin de la liste (ex. data.products)" value={fm.itemsPath} onChange={(e) => setFm({ ...fm, itemsPath: e.target.value })} />
              <Input label="Champ code produit / code-barres *" value={fm.code} onChange={(e) => setFm({ ...fm, code: e.target.value })} />
              <Input label="Champ quantité *" value={fm.quantity} onChange={(e) => setFm({ ...fm, quantity: e.target.value })} />
              <Input label="Champ prix" value={fm.price} onChange={(e) => setFm({ ...fm, price: e.target.value })} />
            </div>
          )}
        </div>
      )}
      {type !== 'csv_import' && (
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={zero} onChange={(e) => setZero(e.target.checked)} />
          <span>Mettre à zéro les produits absents d’un envoi complet (« snapshot »). <span className="text-ink/60">À n’activer que si le logiciel envoie TOUJOURS la liste entière de son stock.</span></span></label>
      )}
      {err && <Notice>{err}</Notice>}
      <Button disabled={busy || name.trim().length < 2} onClick={submit}>Créer la connexion</Button>
    </Card>
  );
}

function ResultBox({ r }: { r: Obj }) {
  if (r.duplicate) return <Notice tone="info">Envoi déjà traité.</Notice>;
  return (
    <Notice tone={r.errors?.length ? 'info' : 'ok'}>
      {r.received} produit(s) reçu(s) : {r.applied} mis à jour, {r.unchanged} inchangé(s), {r.unmatched} à associer, {r.stale} ignoré(s) car plus anciens.
      {[...(r.warnings ?? []), ...(r.errors ?? [])].slice(0, 6).map((m: string, i: number) => <span key={i} className="mt-1 block text-xs">• {m}</span>)}
    </Notice>
  );
}

function UnmatchedRow({ integrationId, u, done }: { integrationId: string; u: Obj; done: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState('');
  const { data } = useFetch<Obj[]>(q.trim().length >= 2 ? `/medicines?q=${encodeURIComponent(q.trim())}&limit=8` : null);
  const [err, setErr] = useState('');
  const base = `/integrations/${integrationId}/unmatched/${encodeURIComponent(u.externalCode)}`;
  const run = async (p: string, body?: object) => { try { await api(`${base}/${p}`, { method: 'POST', body: body ?? {} }); done(); } catch (e) { setErr(errMsg(e)); } };
  return (
    <div className="rounded-xl border border-brand-100 p-3 text-sm">
      <p><b>{u.name || 'Produit sans nom'}</b> <span className="text-ink/60">· code {u.externalCode} · quantité {u.quantity ?? '?'}</span></p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="min-w-[12rem] flex-1"><Input label="Chercher le médicament PharmaLoc" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {data && data.length > 0 && <div className="min-w-[12rem] flex-1"><Select aria-label="Médicament" value={sel} onChange={(e) => setSel(e.target.value)}><option value="">Choisir…</option>{data.map((m) => <option key={m.id} value={m.id}>{m.name} {m.dosage ?? ''}</option>)}</Select></div>}
        <Button disabled={!sel} onClick={() => run('map', { medicineId: sel })}>Associer</Button>
        <Button variant="ghost" onClick={() => run('ignore')}>Ignorer</Button>
      </div>
      {err && <div className="mt-2"><Notice>{err}</Notice></div>}
    </div>
  );
}

function Details({ i, reload }: { i: Obj; reload: () => void }) {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [mode, setMode] = useState('delta');
  const [res, setRes] = useState<Obj | null>(null);
  const [err, setErr] = useState('');
  const unmatched = useFetch<Obj[]>(`/integrations/${i.id}/unmatched`);
  const runs = useFetch<Obj[]>(`/integrations/${i.id}/runs`);
  const refresh = () => { unmatched.reload(); runs.reload(); reload(); };
  const doImport = async () => { setErr(''); setRes(null); try { setRes((await api<{ data: Obj }>(`/integrations/${i.id}/import`, { method: 'POST', body: { csv, mode } })).data); refresh(); } catch (e) { setErr(errMsg(e)); } };
  return (
    <div className="mt-3 space-y-3 border-t border-brand-100 pt-3">
      {i.type === 'csv_import' && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">Importer un export du logiciel (CSV)</p>
          <input type="file" accept=".csv,.txt,text/csv" aria-label="Fichier CSV" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setFileName(f.name); setRes(null); setErr(''); const buf = await f.arrayBuffer(); let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); } setCsv(text); }} />
          <p className="text-xs text-ink/60">Colonnes reconnues automatiquement : code / code-barres / CIP, quantité / stock / Qté, prix, désignation, lot, péremption. Les accents des fichiers Windows ou UTF-8 sont gérés. Taille maximale : environ 2 Mo.</p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-64"><Select label="Type d’export" value={mode} onChange={(e) => setMode(e.target.value)}><option value="delta">Quelques produits (les autres ne bougent pas)</option><option value="snapshot">Stock complet</option></Select></div>
            <Button disabled={!csv} onClick={doImport}>Importer {fileName && `« ${fileName} »`}</Button>
          </div>
        </div>
      )}
      {err && <Notice>{err}</Notice>}
      {res && <ResultBox r={res} />}
      {(unmatched.data?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">Produits à associer ({unmatched.data!.length}) : PharmaLoc ne les reconnaît pas encore</p>
          {unmatched.data!.slice(0, 20).map((u) => <UnmatchedRow key={u._id} integrationId={i.id} u={u} done={refresh} />)}
        </div>
      )}
      <details><summary className="cursor-pointer text-sm font-semibold">Journal des synchronisations</summary>
        <div className="mt-2 space-y-1 text-xs">
          {runs.data?.length ? runs.data.map((r) => <p key={r._id} className={r.error ? 'text-red-700' : 'text-ink/70'}>{dt(r.createdAt)} · {r.source} · {r.received} reçus, {r.applied} appliqués, {r.unmatched} à associer{r.errorCount ? `, ${r.errorCount} erreur(s)` : ''}{r.error ? ` · ${r.error}` : ''}</p>) : <p className="text-ink/60">Aucune synchronisation pour l’instant.</p>}
        </div>
      </details>
    </div>
  );
}

function IntegrationCard({ i, reload, showSecrets }: { i: Obj; reload: () => void; showSecrets: (s: Secrets) => void }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null);
  const st = STATUS[i.status] ?? STATUS.active!;
  const act = async (fn: () => Promise<unknown>, okMsg?: string) => { try { await fn(); setMsg(okMsg ? { t: 'ok', m: okMsg } : null); reload(); } catch (e) { setMsg({ t: 'error', m: errMsg(e) }); } };
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{i.name} <Badge tone={st.tone}>{st.label}</Badge>{i.unmatchedCount > 0 && <> <Badge tone="amber">{i.unmatchedCount} à associer</Badge></>}</p>
          <p className="text-sm text-ink/60">{TYPE_LABEL[i.type]}</p>
          <p className="text-xs text-ink/60">
            {i.lastSyncAt ? `Dernière synchro : ${dt(i.lastSyncAt)}` : 'Jamais synchronisée'}
            {i.type === 'agent' && (i.lastSeenAt ? ` · agent vu ${dt(i.lastSeenAt)}` : ' · agent jamais connecté')}
            {i.stats?.runs ? ` · ${i.stats.runs} envois, ${i.stats.applied} mises à jour` : ''}
          </p>
          {i.lastError && <p className="text-xs text-red-700">Dernière erreur : {i.lastError}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {i.type === 'api_pull' && <Button variant="outline" onClick={() => act(async () => { const r = await api<{ data: Obj }>(`/integrations/${i.id}/sync`, { method: 'POST' }); setMsg({ t: 'ok', m: `${r.data.applied} mis à jour, ${r.data.unmatched} à associer.` }); }, undefined)}>Synchroniser maintenant</Button>}
          <Button variant="outline" onClick={() => act(() => api(`/integrations/${i.id}`, { method: 'PATCH', body: { status: i.status === 'paused' ? 'active' : 'paused' } }))}>{i.status === 'paused' ? 'Reprendre' : 'Mettre en pause'}</Button>
          {(i.type === 'webhook' || i.type === 'agent') && <Button variant="outline" onClick={() => { if (window.confirm('Renouveler le secret ? L’ancien cessera immédiatement de fonctionner : il faudra mettre à jour le logiciel / l’agent.')) act(async () => { const r = await api<{ data: Obj }>(`/integrations/${i.id}/rotate`, { method: 'POST' }); showSecrets({ id: i.id, name: i.name, type: i.type, ...r.data.secrets }); }); }}>Renouveler le secret</Button>}
          <Button variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Masquer' : 'Détails'}</Button>
          <Button variant="danger" onClick={() => { if (window.confirm(`Supprimer la connexion « ${i.name} » ? Le stock déjà synchronisé est conservé.`)) act(() => api(`/integrations/${i.id}`, { method: 'DELETE' })); }}>Supprimer</Button>
        </div>
      </div>
      {msg && <div className="mt-2"><Notice tone={msg.t}>{msg.m}</Notice></div>}
      {open && <Details i={i} reload={reload} />}
    </Card>
  );
}

function Connections() {
  const { data, error, reload } = useFetch<Obj[]>('/integrations', 20000);
  const [secrets, setSecrets] = useState<Secrets | null>(null);
  return (
    <Page title="Connexions logiciel" subtitle="Synchronisez automatiquement le stock de votre logiciel de pharmacie avec PharmaLoc">
      {error && <div className="mb-3"><Notice>{error}</Notice></div>}
      {secrets && <SecretsPanel s={secrets} onClose={() => setSecrets(null)} />}
      <div className="space-y-4">
        {data?.map((i) => <IntegrationCard key={i.id} i={i} reload={reload} showSecrets={setSecrets} />)}
        {data?.length === 0 && <Card><p className="text-sm text-ink/70">Aucune connexion. Tant qu’aucune n’est configurée, vous gérez votre stock directement dans PharmaLoc. Une fois un logiciel connecté, ses quantités <b>remplacent</b> celles de PharmaLoc à chaque synchronisation : évitez alors de modifier le stock à la main.</p></Card>}
        <CreateForm onCreated={(s) => { setSecrets(s); reload(); }} />
      </div>
    </Page>
  );
}
export default function P() { return <RequireRole roles={['PHARMACIST']}><Connections /></RequireRole>; }
