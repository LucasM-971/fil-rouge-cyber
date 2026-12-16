// Chiffrement de champ au repos : AES-256-GCM, nonce aléatoire de 96 bits par valeur.
// Format stocké : v1:<id de clé>:<nonce base64url>:<chiffré + tag base64url>
// Les clés viennent de ENCRYPTION_KEYS="k2:<base64>,k1:<base64>" : la première chiffre,
// toutes déchiffrent (rotation sans coupure, voir README « Chiffrement au repos »).
const crypto = require("node:crypto");

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID = /^[a-z0-9]{1,16}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

// Lit et valide ENCRYPTION_KEYS ; la première clé est celle qui chiffre.
function parseKeys(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error("ENCRYPTION_KEYS manquant : générer une clé avec `openssl rand -base64 32`");
  }
  const keys = new Map();
  let current = null;
  for (const entry of raw.split(",").map((part) => part.trim()).filter(Boolean)) {
    const separator = entry.indexOf(":");
    const id = entry.slice(0, separator);
    const encoded = entry.slice(separator + 1);
    if (separator < 1 || !KEY_ID.test(id)) throw new Error("ENCRYPTION_KEYS : format attendu id:clé_base64 (id en minuscules et chiffres)");
    const key = Buffer.from(encoded, "base64");
    if (key.length !== KEY_BYTES || key.toString("base64") !== encoded) {
      throw new Error(`ENCRYPTION_KEYS : la clé ${id} doit faire exactement ${KEY_BYTES} octets encodés en base64`);
    }
    if (keys.has(id)) throw new Error(`ENCRYPTION_KEYS : identifiant ${id} en double`);
    keys.set(id, key);
    current ??= id;
  }
  if (!current) throw new Error("ENCRYPTION_KEYS ne contient aucune clé");
  return { keys, current };
}

// Crée un objet de chiffrement de champ à partir de la liste de clés.
function createFieldCipher(raw) {
  const { keys, current } = parseKeys(raw);

  // Chiffre un texte avec la clé active et un nonce aléatoire, lié au contexte (AAD).
  function encrypt(plaintext, aad) {
    if (typeof plaintext !== "string" || typeof aad !== "string") throw new TypeError("encrypt(texte, contexte) attend deux chaînes");
    const nonce = crypto.randomBytes(NONCE_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, keys.get(current), nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
    return [VERSION, current, nonce.toString("base64url"), body.toString("base64url")].join(":");
  }

  // Découpe et valide une valeur chiffrée stockée (version, clé, nonce, chiffré).
  function parse(stored) {
    const parts = typeof stored === "string" ? stored.split(":") : [];
    if (parts.length !== 4 || parts[0] !== VERSION || !KEY_ID.test(parts[1]) || !BASE64URL.test(parts[2]) || !BASE64URL.test(parts[3])) {
      throw new Error("valeur chiffrée illisible");
    }
    const nonce = Buffer.from(parts[2], "base64url");
    const body = Buffer.from(parts[3], "base64url");
    if (nonce.length !== NONCE_BYTES || body.length < TAG_BYTES) throw new Error("valeur chiffrée illisible");
    return { keyId: parts[1], nonce, body };
  }

  // Déchiffre une valeur stockée avec la clé qui l'a chiffrée, en vérifiant son intégrité.
  function decrypt(stored, aad) {
    const { keyId, nonce, body } = parse(stored);
    const key = keys.get(keyId);
    if (!key) throw new Error(`clé de chiffrement ${keyId} absente de ENCRYPTION_KEYS`);
    const decipher = crypto.createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
    // final() lève une erreur si le chiffré, le nonce, le tag ou le contexte ont été modifiés.
    return Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_BYTES)), decipher.final()]).toString("utf8");
  }

  // Renvoie l'identifiant de la clé qui a chiffré une valeur.
  function keyIdOf(stored) {
    return parse(stored).keyId;
  }

  return { encrypt, decrypt, keyIdOf, currentKeyId: current };
}

let defaultCipher = null;

// Renvoie l'instance partagée, créée au premier appel depuis ENCRYPTION_KEYS.
function fieldCipher() {
  defaultCipher ??= createFieldCipher(process.env.ENCRYPTION_KEYS);
  return defaultCipher;
}

module.exports = { createFieldCipher, fieldCipher };
