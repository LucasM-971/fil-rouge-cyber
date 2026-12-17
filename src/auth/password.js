const argon2 = require("argon2");

const MIN_LENGTH = 12;
const MAX_LENGTH = 128;

const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

const dummyHash = argon2.hash("rempart-dummy-password", OPTIONS);

// Mots de passe courants refusés même s'ils atteignent la longueur minimale (comparaison insensible à la casse).
const COMMON_PASSWORDS = new Set([
  "123456789012", "1234567890123", "12345678901234", "azertyuiop12", "azertyuiopqsd",
  "qwertyuiop12", "qwertyuiopasd", "motdepasse123", "motdepasse1234", "password1234",
  "password12345", "passwordpassword", "iloveyou1234", "abcdefghijkl", "abc123abc123",
  "azerty123456", "qwerty123456", "administrateur", "administrator", "bonjour12345",
  "soleil123456", "football1234", "rempart12345", "000000000000", "111111111111",
]);

// Vérifie la longueur (en caractères Unicode) et rejette les mots de passe triviaux ou courants.
function isAcceptable(password) {
  if (typeof password !== "string") return false;
  const chars = [...password];
  if (chars.length < MIN_LENGTH || chars.length > MAX_LENGTH) return false;
  if (new Set(chars).size < 4) return false; // ex. "aaaaaaaaaaaa", "abababababab"
  return !COMMON_PASSWORDS.has(password.toLowerCase());
}

// Hache un mot de passe avec Argon2id.
function hashPassword(password) {
  return argon2.hash(password, OPTIONS);
}

// Compare un mot de passe à son hash ; utilise un hash factice si le compte n'existe pas (temps constant).
async function verifyPassword(hash, password) {
  const candidate = typeof password === "string" && password.length <= MAX_LENGTH * 4 ? password : "";
  try {
    return await argon2.verify(hash || (await dummyHash), candidate);
  } catch {
    return false;
  }
}

module.exports = { MIN_LENGTH, MAX_LENGTH, isAcceptable, hashPassword, verifyPassword };
