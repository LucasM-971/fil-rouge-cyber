const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createFieldCipher } = require("../../src/lib/field-crypto");

const k1 = `k1:${crypto.randomBytes(32).toString("base64")}`;
const k2 = `k2:${crypto.randomBytes(32).toString("base64")}`;
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const CONTEXT = "totp_credentials.secret:42";

test("chiffre puis déchiffre la valeur d'origine, sans la laisser en clair", () => {
  const cipher = createFieldCipher(k1);
  const stored = cipher.encrypt(SECRET, CONTEXT);
  assert.match(stored, /^v1:k1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]+$/);
  assert.ok(!stored.includes(SECRET));
  assert.equal(cipher.decrypt(stored, CONTEXT), SECRET);
});

test("un nonce unique par valeur : la même donnée chiffrée deux fois donne deux résultats différents", () => {
  const cipher = createFieldCipher(k1);
  const nonces = new Set();
  for (let i = 0; i < 1000; i++) nonces.add(cipher.encrypt(SECRET, CONTEXT).split(":")[2]);
  assert.equal(nonces.size, 1000);
});

test("refuse un chiffré modifié (tag GCM invalide)", () => {
  const cipher = createFieldCipher(k1);
  const [version, id, nonce, body] = cipher.encrypt(SECRET, CONTEXT).split(":");
  const bytes = Buffer.from(body, "base64url");
  bytes[0] ^= 1;
  assert.throws(() => cipher.decrypt([version, id, nonce, bytes.toString("base64url")].join(":"), CONTEXT));
});

test("refuse un chiffré recopié sur la ligne d'un autre utilisateur (AAD)", () => {
  const cipher = createFieldCipher(k1);
  const stored = cipher.encrypt(SECRET, CONTEXT);
  assert.throws(() => cipher.decrypt(stored, "totp_credentials.secret:43"));
});

test("rotation : la nouvelle clé chiffre, l'ancienne déchiffre encore", () => {
  const before = createFieldCipher(k1).encrypt(SECRET, CONTEXT);
  const during = createFieldCipher(`${k2},${k1}`);
  assert.equal(during.decrypt(before, CONTEXT), SECRET);
  assert.equal(during.keyIdOf(during.encrypt(SECRET, CONTEXT)), "k2");
  assert.throws(() => createFieldCipher(k2).decrypt(before, CONTEXT), /k1 absente/);
});

test("refuse de démarrer sans clé ou avec une clé de mauvaise taille", () => {
  assert.throws(() => createFieldCipher(undefined), /manquant/);
  assert.throws(() => createFieldCipher(""), /manquant/);
  assert.throws(() => createFieldCipher(`k1:${crypto.randomBytes(16).toString("base64")}`), /32 octets/);
  assert.throws(() => createFieldCipher("cle-sans-identifiant"), /format/);
  assert.throws(() => createFieldCipher(`${k1},${k1}`), /double/);
});
