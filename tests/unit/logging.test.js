const { test } = require("node:test");
const assert = require("node:assert/strict");
const { sanitize, pseudonym, log } = require("../../src/lib/logger");
const { FailureAlarm } = require("../../src/lib/security-alerts");

// Capture ce que log() écrit sur stderr.
function captureLogs(fn) {
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(line);
  try {
    fn();
  } finally {
    console.error = original;
  }
  return lines;
}

test("sanitize masque mots de passe, jetons, cookies et codes, même imbriqués", () => {
  const clean = sanitize({
    password: "hunter2-hunter2",
    confirmation: "x",
    body: { newPassword: "p", code: "123456", backupCode: "ABCDE-12345" },
    headers: { cookie: "rempart_session=abc", authorization: "Bearer xyz" },
    sessionToken: "abc",
    status: 401,
  });
  const text = JSON.stringify(clean);
  for (const secret of ["hunter2", "123456", "ABCDE-12345", "rempart_session=abc", "Bearer xyz"]) {
    assert.ok(!text.includes(secret), `${secret} ne doit pas apparaître`);
  }
  assert.equal(clean.password, "[REDACTED]");
  assert.equal(clean.confirmation, "[REDACTED]");
  assert.equal(clean.body.code, "[REDACTED]");
  assert.equal(clean.status, 401);
});

test("l'e-mail est remplacé par un pseudonyme stable, même dans un texte libre", () => {
  const clean = sanitize({ email: "Alice@Example.com", message: 'Key (email)=(alice@example.com) already exists' });
  assert.equal(clean.email, undefined);
  assert.match(clean.account, /^[0-9a-f]{16}$/);
  assert.equal(clean.account, pseudonym("alice@example.com"), "insensible à la casse : même compte, même pseudonyme");
  assert.ok(!JSON.stringify(clean).includes("alice@example.com"));
  assert.ok(clean.message.includes(`<account:${clean.account}>`));
  assert.notEqual(pseudonym("bob@example.com"), clean.account);
});

test("log écrit une seule ligne JSON, sans secret, et neutralise les sauts de ligne", () => {
  const lines = captureLogs(() => log("warn", { event: "auth.login_failed", email: "a@b.fr", password: "secret123", ip: "1.2.3.4\n{\"level\":\"info\"}" }));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].split("\n").length, 1, "un seul enregistrement, pas d'injection de ligne");
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.level, "warn");
  assert.equal(entry.event, "auth.login_failed");
  assert.equal(entry.password, "[REDACTED]");
  assert.ok(!lines[0].includes("a@b.fr"));
  assert.ok(!lines[0].includes("secret123"));
});

test("alerte : 10 échecs en 60 s déclenchent une seule alerte, 9 non", () => {
  let now = 0;
  const notified = [];
  const alarm = new FailureAlarm({ threshold: 10, windowMs: 60_000, now: () => now, notify: (entry) => notified.push(entry) });
  const logs = captureLogs(() => {
    for (let i = 0; i < 9; i += 1) {
      now += 1000;
      assert.equal(alarm.record({ ip: `10.0.0.${i % 3}` }), null);
    }
    now += 1000;
    const entry = alarm.record({ ip: "10.0.0.9", event: "auth.mfa_failed" });
    assert.equal(entry.level, "alert");
    assert.equal(entry.event, "security.alert.login_failures");
    assert.equal(entry.failures, 10);
    assert.equal(entry.distinctIps, 4);
    now += 1000;
    assert.equal(alarm.record({ ip: "10.0.0.1" }), null, "pas de seconde alerte dans la même minute");
  });
  assert.equal(notified.length, 1);
  assert.equal(logs.filter((line) => JSON.parse(line).level === "alert").length, 1);
});

test("alerte : 10 échecs étalés sur plus d'une minute ne déclenchent rien", () => {
  let now = 0;
  const alarm = new FailureAlarm({ threshold: 10, windowMs: 60_000, now: () => now, notify: () => {} });
  captureLogs(() => {
    for (let i = 0; i < 30; i += 1) {
      now += 7000; // un échec toutes les 7 s : au plus 9 dans une fenêtre de 60 s
      assert.equal(alarm.record({ ip: "10.0.0.1" }), null);
    }
  });
});
