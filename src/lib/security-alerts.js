// Alerte de sécurité : trop d'échecs de connexion en peu de temps, toutes IP confondues
// (une attaque répartie sur plusieurs IP passe sous la limite par IP mais pas sous celle-ci).
// Par défaut : 10 échecs en 60 s. L'alerte est écrite au niveau « alert » dans le journal et,
// si ALERT_WEBHOOK_URL est défini, envoyée à ce webhook (Slack, Discord, Mattermost…).
const { log } = require("./logger");

const THRESHOLD = Number(process.env.ALERT_LOGIN_FAILURES) || 10;
const WINDOW_MS = (Number(process.env.ALERT_WINDOW_SECONDS) || 60) * 1000;

class FailureAlarm {
  // threshold échecs dans windowMs déclenchent une alerte, puis silence pendant windowMs.
  constructor({ threshold = THRESHOLD, windowMs = WINDOW_MS, notify = sendWebhook, now = Date.now } = {}) {
    this.threshold = threshold;
    this.windowMs = windowMs;
    this.notify = notify;
    this.now = now;
    this.failures = [];
    this.lastAlert = -Infinity;
  }

  // Enregistre un échec ; renvoie l'entrée d'alerte si le seuil vient d'être atteint, sinon null.
  record({ ip = null, event = "auth.login_failed" } = {}) {
    const now = this.now();
    this.failures = this.failures.filter((failure) => failure.time > now - this.windowMs);
    this.failures.push({ time: now, ip, event });

    if (this.failures.length < this.threshold || now - this.lastAlert < this.windowMs) return null;
    this.lastAlert = now;

    const ips = new Set(this.failures.map((failure) => failure.ip));
    const byEvent = {};
    for (const failure of this.failures) byEvent[failure.event] = (byEvent[failure.event] || 0) + 1;
    const entry = log("alert", {
      event: "security.alert.login_failures",
      failures: this.failures.length,
      threshold: this.threshold,
      windowSeconds: this.windowMs / 1000,
      distinctIps: ips.size,
      ips: [...ips].slice(0, 10),
      byEvent,
    });
    Promise.resolve(this.notify(entry)).catch(() => {});
    return entry;
  }
}

// Envoie l'alerte au webhook configuré ; le message ne contient ni IP ni compte, seulement des compteurs.
async function sendWebhook(entry) {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  const text = `🚨 Rempart : ${entry.failures} échecs de connexion en ${entry.windowSeconds} s `
    + `(seuil ${entry.threshold}, ${entry.distinctIps} IP distincte(s)). Détail dans les journaux à ${entry.time}.`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, content: text }),
      signal: AbortSignal.timeout(3000),
    });
    log(response.ok ? "info" : "warn", { event: "security.alert.webhook", status: response.status });
  } catch (error) {
    log("warn", { event: "security.alert.webhook_failed", message: error.message });
  }
}

const loginFailures = new FailureAlarm();

module.exports = { FailureAlarm, loginFailures, sendWebhook };
