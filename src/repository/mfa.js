const { query } = require("../config/db");
const { fieldCipher } = require("../lib/field-crypto");

// Le contexte (AAD) lie chaque chiffré à sa ligne : un secret recopié sur un autre compte ne se déchiffre pas.
function secretContext(userId) {
  return `totp_credentials.secret:${userId}`;
}

// Lit la configuration 2FA d'un utilisateur et déchiffre son secret TOTP.
async function getCredential(userId) {
  const { rows } = await query(
    "SELECT secret, enabled, last_counter FROM totp_credentials WHERE user_id = $1",
    [userId]
  );
  if (!rows[0]) return null;
  return { ...rows[0], secret: fieldCipher().decrypt(rows[0].secret, secretContext(userId)) };
}

// Crée (ou remplace) un secret TOTP chiffré, en attente d'activation.
async function createPending(userId, secret) {
  await query(
    `INSERT INTO totp_credentials (user_id, secret, enabled)
     VALUES ($1, $2, false)
     ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, enabled = false, last_counter = NULL`,
    [userId, fieldCipher().encrypt(secret, secretContext(userId))]
  );
}

// Renvoie tous les secrets TOTP tels que stockés (chiffrés), pour la rotation de clé.
async function storedSecrets() {
  const { rows } = await query("SELECT user_id, secret FROM totp_credentials ORDER BY user_id");
  return rows;
}

// Remplacement conditionnel : si la ligne a changé entre la lecture et l'écriture, rien n'est écrasé.
async function replaceStoredSecret(userId, previous, next) {
  const { rowCount } = await query(
    "UPDATE totp_credentials SET secret = $3 WHERE user_id = $1 AND secret = $2",
    [userId, previous, next]
  );
  return rowCount > 0;
}

// Active la 2FA et mémorise le compteur du code utilisé pour l'activer.
async function enable(userId, counter) {
  await query(
    "UPDATE totp_credentials SET enabled = true, last_counter = $2 WHERE user_id = $1",
    [userId, counter]
  );
}

// Anti-rejeu : n'accepte un code que si son compteur est plus récent que le dernier utilisé.
async function updateCounter(userId, counter) {
  const { rowCount } = await query(
    "UPDATE totp_credentials SET last_counter = $2 WHERE user_id = $1 AND (last_counter IS NULL OR last_counter < $2)",
    [userId, counter]
  );
  return rowCount > 0;
}

// Désactive la 2FA : supprime le secret et les codes de secours.
async function disable(userId) {
  await query("DELETE FROM totp_credentials WHERE user_id = $1", [userId]);
  await query("DELETE FROM backup_codes WHERE user_id = $1", [userId]);
}

// Remplace les codes de secours de l'utilisateur par les nouveaux hachés.
async function addBackupCodes(userId, hashes) {
  await query("DELETE FROM backup_codes WHERE user_id = $1", [userId]);
  for (const codeHash of hashes) {
    await query("INSERT INTO backup_codes (user_id, code_hash) VALUES ($1, $2)", [userId, codeHash]);
  }
}

// Renvoie les codes de secours (hachés) pas encore utilisés.
async function unusedBackupCodes(userId) {
  const { rows } = await query(
    "SELECT id, code_hash FROM backup_codes WHERE user_id = $1 AND used_at IS NULL",
    [userId]
  );
  return rows;
}

// Marque un code de secours comme utilisé ; renvoie false s'il l'était déjà.
async function consumeBackupCode(codeId) {
  const { rowCount } = await query(
    "UPDATE backup_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL",
    [codeId]
  );
  return rowCount > 0;
}

// Crée un défi 2FA temporaire (5 min par défaut) après un mot de passe correct.
async function createChallenge(userId, tokenHash, seconds = 300) {
  await query("DELETE FROM mfa_challenges WHERE user_id = $1 OR expires_at <= now()", [userId]);
  await query(
    "INSERT INTO mfa_challenges (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))",
    [tokenHash, userId, seconds]
  );
}

// Renvoie le défi 2FA correspondant au jeton s'il n'a pas expiré.
async function getChallenge(tokenHash) {
  const { rows } = await query(
    "SELECT user_id FROM mfa_challenges WHERE token_hash = $1 AND expires_at > now()",
    [tokenHash]
  );
  return rows[0] || null;
}

// Supprime le défi 2FA et renvoie l'utilisateur : un défi ne sert qu'une fois.
async function consumeChallenge(tokenHash) {
  const { rows } = await query(
    `DELETE FROM mfa_challenges
      WHERE token_hash = $1 AND expires_at > now()
      RETURNING user_id`,
    [tokenHash]
  );
  return rows[0] || null;
}

// Supprime un défi 2FA.
async function clearChallenge(tokenHash) {
  await query("DELETE FROM mfa_challenges WHERE token_hash = $1", [tokenHash]);
}

module.exports = {
  secretContext, storedSecrets, replaceStoredSecret,
  getCredential, createPending, enable, updateCounter, disable,
  addBackupCodes, unusedBackupCodes, consumeBackupCode,
  createChallenge, getChallenge, consumeChallenge, clearChallenge,
};