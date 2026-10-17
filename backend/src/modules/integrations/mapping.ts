import { parseCsv } from '../../utils/csv';

/** Format d'échange PharmaLoc (webhook, agent, import) : { mode, items: [{ code, quantity, ... }] }. */
export interface NormalizedItem {
  code: string;
  barcode?: string;
  name?: string;
  quantity: number;
  price?: number;
  batchNumber?: string;
  expirationDate?: Date;
}
export interface FieldMap {
  itemsPath?: string;
  code: string;
  barcode?: string;
  name?: string;
  quantity: string;
  price?: string;
  batchNumber?: string;
  expirationDate?: string;
}
export const MAX_ITEMS = 20000;

const BLOCKED = new Set(['__proto__', 'constructor', 'prototype']);
/** Chemin pointé (`data.stock.qty`, `items.0.sku`). Refuse les clés dangereuses. */
export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return undefined;
  let cur: unknown = obj;
  for (const seg of path.split('.')) {
    if (BLOCKED.has(seg) || cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/** Liste des éléments bruts : `fieldMap.itemsPath`, sinon `items` (format PharmaLoc), sinon le corps s'il est déjà un tableau. */
export function extractRawItems(payload: unknown, map?: FieldMap): unknown[] {
  const found = map?.itemsPath ? getPath(payload, map.itemsPath) : Array.isArray(payload) ? payload : getPath(payload, 'items');
  return Array.isArray(found) ? found : [];
}

const toInt = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const s = v.trim().replace(/\s/g, '').replace(',', '.');
    if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return undefined;
    return Number(s);
  }
  return undefined;
};

/** jj/mm/aaaa, mm/aaaa (dernier jour du mois), aaaa-mm-jj ou ISO. */
export function parseDate(v: unknown): Date | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v;
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return new Date(Date.UTC(+m[3]!, +m[2]! - 1, +m[1]!));
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return new Date(Date.UTC(+m[2]!, +m[1]!, 0));
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : new Date(t);
}

export interface NormalizeResult {
  items: NormalizedItem[];
  errors: { index: number; code?: string; message: string }[];
}

/** Valide chaque élément ; une ligne invalide est signalée sans bloquer les autres. */
export function normalizeItems(raw: unknown[], map?: FieldMap): NormalizeResult {
  const items: NormalizedItem[] = [];
  const errors: NormalizeResult['errors'] = [];
  const f = { code: 'code', barcode: 'barcode', name: 'name', quantity: 'quantity', price: 'price', batchNumber: 'batchNumber', expirationDate: 'expirationDate', ...(map ?? {}) };
  raw.slice(0, MAX_ITEMS).forEach((r, index) => {
    const codeRaw = getPath(r, f.code);
    const code = typeof codeRaw === 'number' ? String(codeRaw) : typeof codeRaw === 'string' ? codeRaw.trim() : '';
    if (!code || code.length > 64) return void errors.push({ index, message: 'Code produit manquant ou trop long' });
    const q = toInt(getPath(r, f.quantity));
    if (q === undefined || !Number.isInteger(q) || q < 0 || q > 1_000_000) return void errors.push({ index, code, message: 'Quantité invalide (entier entre 0 et 1 000 000 attendu)' });
    const item: NormalizedItem = { code, quantity: q };
    const bc = getPath(r, f.barcode);
    if (typeof bc === 'string' && bc.trim() && bc.trim().length <= 64) item.barcode = bc.trim();
    const nm = getPath(r, f.name);
    if (typeof nm === 'string' && nm.trim()) item.name = nm.trim().slice(0, 200);
    const pr = toInt(getPath(r, f.price));
    if (pr !== undefined) {
      if (pr < 0 || pr > 10_000_000) return void errors.push({ index, code, message: 'Prix invalide' });
      item.price = Math.round(pr);
    }
    const bn = getPath(r, f.batchNumber);
    if (typeof bn === 'string' && bn.trim()) item.batchNumber = bn.trim().slice(0, 60);
    const ed = getPath(r, f.expirationDate);
    if (ed !== undefined && ed !== null && ed !== '') {
      const d = parseDate(ed);
      if (!d) return void errors.push({ index, code, message: 'Date de péremption illisible' });
      item.expirationDate = d;
    }
    items.push(item);
  });
  if (raw.length > MAX_ITEMS) errors.push({ index: MAX_ITEMS, message: `Maximum ${MAX_ITEMS} produits par envoi : le reste est ignoré` });
  return { items, errors };
}

// --- CSV (cas C : export du logiciel) -------------------------------------------------------------
const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES: Record<keyof Omit<FieldMap, 'itemsPath'>, string[]> = {
  code: ['code', 'codebarre', 'codebarres', 'cip', 'cip13', 'cip7', 'ean', 'ean13', 'barcode', 'reference', 'ref', 'sku', 'codeproduit', 'codearticle'],
  barcode: ['gtin'],
  name: ['nom', 'designation', 'libelle', 'produit', 'name', 'article'],
  quantity: ['quantite', 'qte', 'stock', 'quantity', 'qty', 'stockactuel'],
  price: ['prix', 'prixvente', 'pv', 'price', 'prixttc', 'prixpublic'],
  batchNumber: ['lot', 'numerolot', 'nlot', 'batch', 'numlot'],
  expirationDate: ['peremption', 'dateperemption', 'expiration', 'dlc', 'dluo', 'dateexpiration', 'expirationdate'],
};

/** Transforme un export CSV en éléments bruts. `columns` force le nom d'une colonne ; sinon détection par alias usuels. */
export function csvToRaw(text: string, columns?: Partial<Record<keyof Omit<FieldMap, 'itemsPath'>, string>>): { raw: Record<string, unknown>[]; missing: string[] } {
  const rows = parseCsv(text);
  if (rows.length < 2) return { raw: [], missing: [] };
  const header = rows[0]!.map((h) => h.trim());
  const norm = header.map(strip);
  const col: Partial<Record<string, number>> = {};
  for (const key of Object.keys(ALIASES) as (keyof typeof ALIASES)[]) {
    const wanted = columns?.[key];
    let idx = wanted ? header.findIndex((h) => h === wanted || strip(h) === strip(wanted)) : -1;
    if (idx < 0 && !wanted) idx = norm.findIndex((h) => ALIASES[key].includes(h));
    if (idx >= 0) col[key] = idx;
  }
  const missing = ['code', 'quantity'].filter((k) => col[k] === undefined);
  const raw = rows.slice(1).map((r) => {
    const o: Record<string, unknown> = {};
    for (const [k, i] of Object.entries(col)) o[k] = r[i!]?.trim();
    return o;
  });
  return { raw, missing };
}
