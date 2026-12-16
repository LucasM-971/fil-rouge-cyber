class RateLimiter {
  // Initialise le limiteur : nombre max de tentatives par fenêtre glissante, et purge périodique.
  constructor({ limit, windowMs }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
    setInterval(() => this.prune(), windowMs).unref();
  }

  // Renvoie les tentatives encore dans la fenêtre pour cette clé et oublie les plus anciennes.
  recent(key) {
    const since = Date.now() - this.windowMs;
    const hits = (this.hits.get(key) || []).filter((time) => time > since);
    if (hits.length) this.hits.set(key, hits);
    else this.hits.delete(key);
    return hits;
  }

  // Renvoie le nombre de secondes à attendre avant une nouvelle tentative (0 si autorisé).
  retryAfter(key) {
    const hits = this.recent(key);
    if (hits.length < this.limit) return 0;
    return Math.ceil((hits[hits.length - this.limit] + this.windowMs - Date.now()) / 1000);
  }

  // Enregistre une tentative pour cette clé (IP, compte…).
  hit(key) {
    const hits = this.recent(key);
    hits.push(Date.now());
    this.hits.set(key, hits);
  }

  // Efface l'historique de la clé, par exemple après une connexion réussie.
  reset(key) {
    this.hits.delete(key);
  }

  // Nettoie toutes les clés expirées pour éviter que la mémoire grossisse indéfiniment.
  prune() {
    for (const key of this.hits.keys()) this.recent(key);
  }
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

module.exports = {
  loginByAccount: new RateLimiter({ limit: 5, windowMs: FIFTEEN_MINUTES }),
  loginByIp: new RateLimiter({ limit: 20, windowMs: FIFTEEN_MINUTES }),
  registerByIp: new RateLimiter({ limit: 10, windowMs: FIFTEEN_MINUTES }),
  mfaByIp: new RateLimiter({ limit: 20, windowMs: FIFTEEN_MINUTES }),
  mfaByAccount: new RateLimiter({ limit: 5, windowMs: FIFTEEN_MINUTES }),
};
