/**
 * Crée un administrateur, ou réinitialise le mot de passe d'un administrateur existant.
 *
 *   npm run admin -- --email vous@exemple.sn [--first Prénom] [--last Nom] [--reset]
 *
 * Le mot de passe est demandé de façon MASQUÉE (il n'apparaît ni à l'écran ni dans l'historique du terminal).
 * Pour un usage non interactif : variable d'environnement ADMIN_PASSWORD.
 * Agit sur la base désignée par MONGODB_URI (celle de backend/.env).
 */
import readline from 'node:readline';
import { connectDb, disconnectDb } from '../config/db';
import { upsertAdmin } from '../services/adminAccount';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // on n'écrit à l'écran que les retours à la ligne : les caractères tapés restent invisibles
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => { if (/[\r\n]/.test(s)) process.stdout.write(s); };
    process.stdout.write(question);
    rl.question('', (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

async function main() {
  const email = arg('email');
  if (!email) throw new Error('Indiquez l’email : npm run admin -- --email vous@exemple.sn');
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    if (!process.stdin.isTTY) throw new Error('Terminal non interactif : définissez ADMIN_PASSWORD.');
    password = await askHidden('Mot de passe (8 caractères minimum, avec lettres et chiffres) : ');
    if (password !== (await askHidden('Confirmez le mot de passe : '))) throw new Error('Les deux mots de passe ne correspondent pas.');
  }
  await connectDb();
  try {
    const r = await upsertAdmin({ email, password, firstName: arg('first'), lastName: arg('last'), resetExisting: process.argv.includes('--reset') });
    console.log(r.created ? `✔ Administrateur créé : ${r.email}` : `✔ Mot de passe réinitialisé : ${r.email} (toutes ses sessions ont été fermées)`);
  } finally {
    await disconnectDb();
  }
}
main().catch((e) => {
  // une erreur de validation porte le détail (ex. « Doit contenir un chiffre ») : on l'affiche
  const details = (e as { details?: { message?: string }[] }).details;
  const why = Array.isArray(details) ? details.map((d) => d.message).filter(Boolean).join(' ; ') : '';
  console.error('❌', e instanceof Error ? e.message : e, why ? `: ${why}` : '');
  process.exitCode = 1;
});
