// Journal structuré (une ligne JSON par événement, sur stderr, collecté par Docker).
// Chaque entrée passe par sanitize() : aucun mot de passe, jeton, cookie ou code n'est écrit,
// et l'e-mail est remplacé par un pseudonyme stable (HMAC) qui permet de corréler sans identifier.
const crypto = require("node:crypto");

// Clés dont la valeur n'est jamais écrite, quel que soit le niveau d'imbrication.
const SECRET_KEY = /pass|confirm|token|secret|cookie|authori[sz]ation|session|otp|totp|backup|api.?key|^code$|^key$|signature|csrf/i;
// Clés de donnée personnelle remplacées par un pseudonyme.
const PERSONAL_KEY = /^e-?mail$/i;
// E-mail glissé dans un texte libre (message d'erreur SQL, chemin…).
const EMAIL_IN_TEXT = /[^\s@"'()<>=,;:]+@[^\s@"'()<>=,;:]+\.[a-z]{2,}/gi;
const MAX_STRING = 300;
const MAX_DEPTH = 4;

let pseudonymKey = null;

// Clé du pseudonyme : dérivée (HKDF) de la clé de chiffrement courante, jamais la clé elle-même.
// Sans ENCRYPTION_KEYS (tests), une clé aléatoire propre au processus.
function getPseudonymKey() {
  if (pseudonymKey) return pseudonymKey;
  const first = (process.env.ENCRYPTION_KEYS || "").split(",")[0] || "";
  const material = Buffer.from(first.slice(first.indexOf(":") + 1), "base64");
  pseudonymKey = material.length === 32
    ? Buffer.from(crypto.hkdfSync("sha256", material, Buffer.alloc(0), "rempart-log-pseudonym", 32))
    : crypto.randomBytes(32);
  return pseudonymKey;
}

// Pseudonyme d'un identifiant (e-mail) : 16 caractères hexadécimaux, non réversible sans la clé.
function pseudonym(value) {
  if (typeof value !== "string" || value === "") return null;
  return crypto.createHmac("sha256", getPseudonymKey()).update(value.trim().toLowerCase()).digest("hex").slice(0, 16);
}

// Retire les secrets, pseudonymise les e-mails et tronque les chaînes trop longues.
function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const masked = value.replace(EMAIL_IN_TEXT, (email) => `<account:${pseudonym(email)}>`);
    return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
  }
  if (typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item, depth + 1));

  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) clean[key] = "[REDACTED]";
    else if (PERSONAL_KEY.test(key)) clean.account = pseudonym(item);
    else clean[key] = sanitize(item, depth + 1);
  }
  return clean;
}

// Écrit une entrée de journal ; les champs passent toujours par sanitize().
function log(level, data = {}) {
  const entry = { level, time: new Date().toISOString(), ...sanitize(data) };
  console.error(JSON.stringify(entry));
  return entry;
}

module.exports = { log, sanitize, pseudonym };
