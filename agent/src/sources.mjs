import { readFile } from 'node:fs/promises';
import { csvToItems } from './csv.mjs';

/** Garde-fou : seule une lecture est acceptée. À compléter par un compte SQL en LECTURE SEULE (voir README). */
export function assertReadOnlySql(sql) {
  const q = String(sql ?? '').trim().replace(/;+\s*$/, '');
  if (!/^(select|with)\b/i.test(q)) throw new Error('La requête doit commencer par SELECT (lecture seule)');
  if (q.includes(';')) throw new Error('Une seule requête est autorisée (pas de « ; »)');
  if (/--|\/\*/.test(q)) throw new Error('Les commentaires SQL ne sont pas autorisés dans la requête');
  if (/\b(insert|update|delete|drop|alter|create|truncate|exec|execute|merge|grant|revoke|attach|pragma|into)\b/i.test(q)) throw new Error('La requête contient un mot-clé d’écriture : refusée');
  return q;
}

async function optionalImport(name, hint) {
  try { return await import(name); } catch { throw new Error(`Le pilote « ${name} » n'est pas installé. Dans le dossier de l'agent : npm install ${hint ?? name}`); }
}

/** Lit le stock. Retourne une liste de lignes brutes { code, quantity, name?, price?, batchNumber?, expirationDate? }. */
export async function readSource(source) {
  if (source.type === 'csv') {
    const buf = await readFile(source.path);
    const enc = (source.encoding ?? 'utf8').toLowerCase();
    const text = enc === 'utf8' || enc === 'utf-8' ? buf.toString('utf8') : new TextDecoder(enc === 'latin1' ? 'windows-1252' : enc).decode(buf);
    return csvToItems(text, source.columns ?? {});
  }
  if (source.type === 'sql') {
    const sql = assertReadOnlySql(source.query);
    const c = source.connection ?? {};
    let rows;
    switch (source.driver) {
      case 'sqlite': {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(c.path, { readOnly: true });
        try { rows = db.prepare(sql).all(); } finally { db.close(); }
        break;
      }
      case 'postgres': {
        const pgMod = await optionalImport('pg');
        const pg = pgMod.default ?? pgMod;
        const client = new pg.Client({ ...c, statement_timeout: 30000 });
        await client.connect();
        try { await client.query('SET default_transaction_read_only = on'); rows = (await client.query(sql)).rows; } finally { await client.end(); }
        break;
      }
      case 'mysql': {
        const mysql = await optionalImport('mysql2/promise', 'mysql2');
        const conn = await mysql.createConnection({ ...c, multipleStatements: false });
        try { await conn.query('SET SESSION TRANSACTION READ ONLY'); [rows] = await conn.query({ sql, timeout: 30000 }); } finally { await conn.end(); }
        break;
      }
      case 'mssql': {
        const msMod = await optionalImport('mssql');
        const mssql = msMod.default ?? msMod;
        const pool = await mssql.connect({ ...c, options: { readOnlyIntent: true, ...(c.options ?? {}) } });
        try { rows = (await pool.request().query(sql)).recordset; } finally { await pool.close(); }
        break;
      }
      default: throw new Error(`Pilote SQL inconnu : « ${source.driver} » (sqlite, postgres, mysql, mssql)`);
    }
    return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '' : String(v)])));
  }
  throw new Error(`Source inconnue : « ${source.type} » (csv ou sql)`);
}
