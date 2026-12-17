#!/usr/bin/env python3
"""Lit le rapport JSON de ZAP et échoue (code 1) s'il contient au moins une alerte de niveau haut.

Usage : python3 zap-gate.py zap/report.json
Les alertes Medium, Low et Informational sont affichées mais ne bloquent pas ;
leur traitement est justifié dans le README (section « Scan dynamique ZAP »).
"""
import json
import sys

RISKS = {"3": "High", "2": "Medium", "1": "Low", "0": "Informational"}
BLOCKING = "3"


def main(path):
    with open(path, encoding="utf-8") as handle:
        report = json.load(handle)

    alerts = [alert for site in report.get("site", []) for alert in site.get("alerts", [])]
    alerts.sort(key=lambda alert: alert["riskcode"], reverse=True)
    for alert in alerts:
        print(f"{RISKS[alert['riskcode']]:<13} {alert['pluginid']:>6}  {alert['alert']}  (x{alert['count']})")

    high = [alert for alert in alerts if alert["riskcode"] == BLOCKING]
    counts = {name: sum(1 for alert in alerts if alert["riskcode"] == code) for code, name in RISKS.items()}
    print("\n" + ", ".join(f"{name}: {count}" for name, count in counts.items()))
    if high:
        print(f"\nÉCHEC : {len(high)} alerte(s) de niveau haut.")
        for alert in high:
            urls = sorted({instance["uri"] for instance in alert.get("instances", [])})
            print(f"  - {alert['alert']} [{alert['pluginid']}] sur {', '.join(urls[:5])}")
        return 1
    print("\nOK : aucune alerte de niveau haut.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "zap/report.json"))
