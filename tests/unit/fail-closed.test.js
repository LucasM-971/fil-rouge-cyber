const { test } = require("node:test");
const assert = require("node:assert/strict");
const { requireAuth, requireRole } = require("../../src/middleware/access");
const { createErrorHandler } = require("../../src/lib/errors");

// Exécute fn en capturant les lignes de journal (JSON sur stderr).
function captureLogs(fn) {
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(JSON.parse(line));
  try {
    fn();
  } finally {
    console.error = original;
  }
  return lines;
}

// Requête dont la lecture de req.user plante, comme une session corrompue ou un bug de chargement.
function crashingRequest(method = "GET") {
  return {
    method,
    path: "/admin",
    ip: "10.0.0.1",
    get user() {
      throw new Error("session illisible");
    },
  };
}

// Réponse factice qui enregistre ce que le middleware ou le gestionnaire en fait.
function fakeResponse({ renderFails = false } = {}) {
  return {
    headersSent: false,
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    set(name, value) { this.headers[name] = value; return this; },
    type(value) { this.headers["Content-Type"] = value; return this; },
    redirect(code, url) { this.statusCode = code; this.location = url; },
    send(body) { this.body = body; },
    render(view, locals, callback) {
      this.locals = locals;
      callback(renderFails ? new Error("template cassé") : null, `<p>${locals.message}</p>`);
    },
  };
}

// Appelle le middleware et renvoie ce qu'il a passé à next (undefined = accès accordé).
function run(middleware, req, res = fakeResponse()) {
  let called = false;
  let argument;
  const logs = captureLogs(() => middleware(req, res, (value) => { called = true; argument = value; }));
  return { called, argument, res, logs };
}

test("rôle : une vérification qui plante renvoie 403, jamais l'accès", () => {
  const { called, argument, logs } = run(requireRole("admin"), crashingRequest());
  assert.equal(called, true);
  assert.ok(argument instanceof Error, "next() sans erreur voudrait dire accès accordé");
  assert.equal(argument.status, 403);
  assert.equal(argument.reason, "check_failed.role.admin");
  assert.equal(logs[0].event, "access.check_failed");
  assert.equal(logs[0].level, "error");
});

test("rôle : toute valeur qui n'est pas exactement le rôle attendu est refusée", () => {
  for (const user of [undefined, null, {}, { role: undefined }, { role: "ADMIN" }, { role: ["admin"] }, { role: { toString: () => "admin" } }]) {
    const { argument } = run(requireRole("admin"), { method: "GET", path: "/admin", user });
    assert.equal(argument?.status, 403, `rôle ${JSON.stringify(user)} : 403 attendu`);
  }
  const { argument } = run(requireRole("admin"), { method: "GET", path: "/admin", user: { id: 1, role: "admin" } });
  assert.equal(argument, undefined, "un vrai admin passe");
});

test("authentification : une vérification qui plante renvoie 403, pas de redirection ni d'accès", () => {
  for (const method of ["GET", "POST"]) {
    const { argument, res } = run(requireAuth, crashingRequest(method));
    assert.equal(argument?.status, 403);
    assert.equal(argument.reason, "check_failed.auth");
    assert.equal(res.location, undefined);
  }
});

test("authentification : un id absent, nul, négatif ou non entier ne passe pas", () => {
  for (const user of [undefined, {}, { id: 0 }, { id: -1 }, { id: "1" }, { id: 1.5 }, { id: NaN }]) {
    const get = run(requireAuth, { method: "GET", user });
    assert.equal(get.called, false);
    assert.equal(get.res.location, "/login", `GET avec ${JSON.stringify(user)} : redirection`);
    const post = run(requireAuth, { method: "POST", user });
    assert.equal(post.argument?.status, 401);
  }
  assert.equal(run(requireAuth, { method: "GET", user: { id: 7 } }).argument, undefined);
});

test("exception : 500 avec message générique, détail et pile seulement dans le journal", () => {
  const handler = createErrorHandler({ debug: false });
  const error = new Error('relation "users" does not exist : SELECT password_hash FROM users');
  const res = fakeResponse();
  const logs = captureLogs(() => handler(error, { method: "GET", path: "/", user: { id: 3 } }, res, () => {}));
  assert.equal(res.statusCode, 500);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.locals.message, "Une erreur est survenue. Réessayez plus tard.");
  assert.equal(res.locals.details, null, "pas de pile en production");
  assert.ok(!res.body.includes("password_hash") && !res.body.includes("relation"));
  assert.match(res.locals.reference, /^[0-9a-f]{8}$/);
  assert.equal(logs[0].reference, res.locals.reference, "la référence affichée retrouve l'entrée du journal");
  assert.ok(logs[0].stack.includes("fail-closed.test.js"));
});

test("exception : un code de statut invalide ou un succès devient 500, jamais 200", () => {
  const handler = createErrorHandler({ debug: false });
  for (const status of [undefined, 200, 302, 99, 600, "403"]) {
    const res = fakeResponse();
    captureLogs(() => handler(Object.assign(new Error("x"), { status }), { method: "GET", path: "/" }, res, () => {}));
    assert.equal(res.statusCode, 500, `status ${status} → 500`);
  }
});

test("exception : si la page d'erreur plante aussi, repli sur un texte générique", () => {
  const handler = createErrorHandler({ debug: false });
  const res = fakeResponse({ renderFails: true });
  const logs = captureLogs(() => handler(new Error("panne"), { method: "GET", path: "/" }, res, () => {}));
  assert.equal(res.statusCode, 500);
  assert.equal(res.headers["Content-Type"], "text/plain");
  assert.match(res.body, /^Une erreur est survenue\. Réessayez plus tard\. Référence : [0-9a-f]{8}$/);
  assert.ok(logs.some((entry) => entry.event === "error_page.render_failed"));
});
