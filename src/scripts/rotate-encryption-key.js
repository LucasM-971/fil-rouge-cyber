// Rechiffre tous les secrets 2FA avec la clé active (la première de ENCRYPTION_KEYS).
// Usage : docker compose exec app node src/scripts/rotate-encryption-key.js [--dry-run]
// Migre aussi les secrets encore en clair d'une base créée avant le chiffrement.
const { fieldCipher } = require("../lib/field-crypto");
const { mfa } = require("../repository");
const { close } = require("../config/db");

const LEGACY_PLAINTEXT = /^[A-Z2-7]{16,}$/;

// Rechiffre chaque secret avec la clé active, compte les résultats et vérifie qu'il ne reste rien sous une ancienne clé.
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const cipher = fieldCipher();
  const counts = { current: 0, rotated: 0, migrated: 0, changed: 0, errors: 0 };

  for (const row of await mfa.storedSecrets()) {
    const context = mfa.secretContext(row.user_id);
    let plaintext;
    let kind;
    if (LEGACY_PLAINTEXT.test(row.secret)) {
      plaintext = row.secret;
      kind = "migrated";
    } else {
      try {
        if (cipher.keyIdOf(row.secret) === cipher.currentKeyId) {
          cipher.decrypt(row.secret, context);
          counts.current++;
          continue;
        }
        plaintext = cipher.decrypt(row.secret, context);
        kind = "rotated";
      } catch (err) {
        console.error(`utilisateur ${row.user_id} : ${err.message}`);
        counts.errors++;
        continue;
      }
    }
    if (dryRun) {
      counts[kind]++;
      continue;
    }
    const replaced = await mfa.replaceStoredSecret(row.user_id, row.secret, cipher.encrypt(plaintext, context));
    counts[replaced ? kind : "changed"]++;
  }

  const remaining = (await mfa.storedSecrets()).filter((row) => {
    try {
      return cipher.keyIdOf(row.secret) !== cipher.currentKeyId;
    } catch {
      return true;
    }
  }).length;

  console.log(JSON.stringify({ activeKey: cipher.currentKeyId, dryRun, ...counts, remainingUnderOtherKey: remaining }));
  return counts.errors === 0 && (dryRun || remaining === 0);
}

// Lance le script, fixe le code de sortie et ferme la base.
main()
  .then((ok) => { process.exitCode = ok ? 0 : 1; })
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => close());
