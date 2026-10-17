// Lecteur CSV autonome (l'agent n'a aucune dépendance). Même logique que le serveur : séparateur détecté, guillemets, BOM.
export function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let q = false;
  for (const ch of first) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const strip = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES = {
  code: ['code', 'codebarre', 'codebarres', 'cip', 'cip13', 'cip7', 'ean', 'ean13', 'barcode', 'reference', 'ref', 'sku', 'codeproduit', 'codearticle'],
  name: ['nom', 'designation', 'libelle', 'produit', 'name', 'article'],
  quantity: ['quantite', 'qte', 'stock', 'quantity', 'qty', 'stockactuel'],
  price: ['prix', 'prixvente', 'pv', 'price', 'prixttc', 'prixpublic'],
  batchNumber: ['lot', 'numerolot', 'nlot', 'batch', 'numlot'],
  expirationDate: ['peremption', 'dateperemption', 'expiration', 'dlc', 'dluo', 'dateexpiration', 'expirationdate'],
};

/** Texte CSV -> lignes { code, quantity, ... }. `columns` force le nom d'une colonne ; sinon alias usuels des logiciels français. */
export function csvToItems(text, columns = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim());
  const norm = header.map(strip);
  const col = {};
  for (const key of Object.keys(ALIASES)) {
    const wanted = columns[key];
    let idx = wanted ? header.findIndex((h) => h === wanted || strip(h) === strip(wanted)) : -1;
    if (idx < 0 && !wanted) idx = norm.findIndex((h) => ALIASES[key].includes(h));
    if (idx >= 0) col[key] = idx;
  }
  const missing = ['code', 'quantity'].filter((k) => col[k] === undefined);
  if (missing.length) throw new Error(`Colonne(s) introuvable(s) dans le fichier : ${missing.join(', ')}. En-têtes lus : ${header.join(' | ')}. Indiquez-les dans "source.columns".`);
  return rows.slice(1).map((r) => Object.fromEntries(Object.entries(col).map(([k, i]) => [k, (r[i] ?? '').trim()])));
}
