const argon2 = require("argon2");

const MIN_LENGTH = 6;
const MAX_LENGTH = 128;

const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

const dummyHash = argon2.hash("rempart-dummy-password", OPTIONS);

// Vérifie que le mot de passe est une chaîne de longueur autorisée (en caractères Unicode).
function isAcceptable(password) {
  if (typeof password !== "string") return false;
  const length = [...password].length;
  return length >= MIN_LENGTH && length <= MAX_LENGTH;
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
