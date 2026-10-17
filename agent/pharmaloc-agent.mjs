#!/usr/bin/env node
// Agent local PharmaLoc. Usage : node pharmaloc-agent.mjs <init|check|once|run> [--config chemin]
import { readFile, writeFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { checkServer, runOnce, validateConfig } from './src/sync.mjs';
import { readSource } from './src/sources.mjs';

const args = process.argv.slice(2);
const cmd = args[0];
const cfgPath = resolve(args.includes('--config') ? args[args.indexOf('--config') + 1] : 'agent.config.json');
const statePath = resolve(dirname(cfgPath), 'agent-state.json');
const log = (...m) => console.log(new Date().toISOString(), ...m);

const SAMPLE = {
  serverUrl: 'https://VOTRE-SERVEUR-PHARMALOC',
  agentKey: 'pla_COLLEZ_ICI_LA_CLE_AFFICHEE_A_LA_CREATION',
  intervalMinutes: 5,
  fullSyncEveryHours: 12,
  source: { type: 'csv', path: 'C:\\\\export\\\\stock.csv', encoding: 'windows-1252', columns: {} },
  _exempleSql: { type: 'sql', driver: 'postgres', connection: { host: '127.0.0.1', port: 5432, user: 'pharmaloc_lecture', password: '…', database: 'pharmacie' }, query: 'SELECT cip AS code, designation AS name, stock AS quantity, prix AS price FROM produits' },
};

async function loadConfig() {
  try { return JSON.parse(await readFile(cfgPath, 'utf8')); } catch (e) { throw new Error(`Impossible de lire ${cfgPath} : ${e.message}. Lancez d'abord « init ».`); }
}

async function main() {
  if (cmd === 'init') {
    try { await access(cfgPath); console.log(`${cfgPath} existe déjà : rien écrasé.`); return; } catch { /* absent : on le crée */ }
    await writeFile(cfgPath, JSON.stringify(SAMPLE, null, 2), { mode: 0o600 });
    console.log(`Exemple écrit dans ${cfgPath}. Renseignez serverUrl, agentKey et source, puis lancez « check ».`);
    return;
  }
  const cfg = await loadConfig();
  if (cmd === 'check') {
    const errs = validateConfig(cfg);
    if (errs.length) { console.error('Configuration invalide :\n - ' + errs.join('\n - ')); process.exit(1); }
    const info = await checkServer(cfg);
    console.log(`✔ PharmaLoc joint : connexion « ${info.name} » (${info.pharmacy ?? 'pharmacie'}), état ${info.status}.`);
    const rows = await readSource(cfg.source);
    console.log(`✔ Source lue : ${rows.length} produit(s). Exemple :`);
    console.table(rows.slice(0, 5));
    console.log('Rien n’a été envoyé. Lancez « once » pour une première synchronisation.');
    return;
  }
  if (cmd === 'once') {
    const s = await runOnce(cfg, { statePath });
    log(`Terminé : ${s.read} lus, ${s.sent} envoyés (${s.full ? 'complet' : 'changements'}), ${s.applied} appliqués, ${s.unmatched} à associer dans PharmaLoc, ${s.errors.length} erreur(s).`);
    s.errors.slice(0, 5).forEach((e) => log('  ! ' + e));
    return;
  }
  if (cmd === 'run') {
    const every = Math.max(1, Number(cfg.intervalMinutes ?? 5)) * 60 * 1000;
    log(`Agent démarré (cycle toutes les ${every / 60000} min). Ctrl+C pour arrêter.`);
    for (;;) {
      try {
        const s = await runOnce(cfg, { statePath });
        if (s.sent) log(`${s.sent} produit(s) envoyé(s), ${s.applied} appliqué(s), ${s.unmatched} à associer.`);
      } catch (e) { log('Cycle en échec (nouvel essai au prochain cycle) :', e.message); }
      await new Promise((r) => setTimeout(r, every));
    }
  }
  console.log('Usage : node pharmaloc-agent.mjs <init|check|once|run> [--config chemin]');
}
main().catch((e) => { console.error('Erreur :', e.message); process.exit(1); });
