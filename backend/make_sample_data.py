"""Invented demo profiles, so the engine runs without any private dataset.

    python backend/make_sample_data.py [--out backend/sample_profiles.parquet]

Deterministic. Every person, project and company here is fictional. The columns are the ones prepare_data.py
reads; to use your own people, produce a Parquet with the same schema.

Eligible pools for the default brief (Madrid, insurance):
    scenario A: 6 Business Analysts x 7 Data Engineers
    scenario B: 9 x 10   (adds people with insurance experience only through a project)
    scenario C: 11 x 12  (adds people rolling off within 3 months)
"""
import argparse
import json
import random
import tempfile
from pathlib import Path

import duckdb

BACKEND = Path(__file__).resolve().parent
SAMPLE = BACKEND / "sample_profiles.parquet"

ON_BENCH, ROLL_OFF, BUSY = "En banca", "Roll-off próximo (<3 meses)", "Asignado"
FIRST = ["Alba", "Bruno", "Clara", "Dario", "Elsa", "Fabio", "Gala", "Hugo", "Iris", "Joel", "Lara", "Mario",
         "Nadia", "Oriol", "Paula", "Rubén", "Sara", "Teo", "Uxía", "Vera"]
LAST = ["Aranda", "Bosch", "Cano", "Duarte", "Esteve", "Ferrer", "Gil", "Herrero", "Ibáñez", "Lozano",
        "Mora", "Nieto", "Ortega", "Prieto", "Quiroga", "Rey", "Sanz", "Tena", "Valls", "Zamora"]
ROLES = {
    "Data Engineer": {
        "skills": ["ETL/ELT", "SQL", "Spark", "Databricks", "Airflow", "Snowflake", "dbt", "Kafka", "Python"],
        "certifications": ["Databricks Certified Data Engineer Associate", "Microsoft DP-203"],
        "methodologies": ["DataOps", "CI/CD"],
    },
    "Business Analyst": {
        "skills": ["Análisis funcional", "Levantamiento de requisitos", "Historias de usuario", "UML/BPMN",
                   "Modelado de procesos", "Power BI", "Jira"],
        "certifications": ["CBAP", "IIBA-ECBA"],
        "methodologies": ["Scrum", "Kanban"],
    },
}
# role -> (insurance as main sector, on bench), (insurance only through a project), (main sector, rolling off)
POOLS = {"Business Analyst": (6, 3, 5), "Data Engineer": (7, 3, 5)}


def project(rng, sector, name=None):
    names = {"Seguros": ["Portal de siniestros", "Analítica de pólizas", "Scoring de suscripción"],
             "Banca": ["Reporting de riesgo", "Migración del core"], "Retail": ["Previsión de demanda"]}
    return {"nombre": name or rng.choice(names[sector]), "cliente_sector": sector, "anio": rng.randint(2021, 2025),
            "rol": "Equipo de proyecto", "tecnologias": rng.sample(["SQL", "Python", "Power BI", "Azure"], 2)}


def person(rng, n, role, sector, availability, *, star=0, city="Madrid"):
    """`star` 5 or 4 gives a profile with every CV capability of its role (used for two near-equal analysts)."""
    cat = ROLES.get(role, ROLES["Data Engineer"])
    if star:
        skills = [(s, star) for s in cat["skills"]]
        certs, methods = cat["certifications"][:1], cat["methodologies"][:1]
    else:
        skills = [(s, rng.randint(2, 4)) for s in rng.sample(cat["skills"], 4)]
        certs = cat["certifications"][:1] if role == "Data Engineer" and rng.random() < 0.3 else []
        methods = rng.sample(cat["methodologies"], 1)
    projects = [project(rng, sector, "Portal de siniestros" if star and sector == "Seguros" else None)]
    if sector != "Seguros":
        projects.append(project(rng, rng.choice(["Banca", "Retail"])))
    years = rng.randint(2, 12)
    return {
        "employee_id": f"SAMPLE-{n:04d}",
        "nombre_completo": f"{rng.choice(FIRST)} {rng.choice(LAST)}",
        "rol": role,
        "puesto_actual": f"{role} (perfil de ejemplo)",
        "ciudad": city,
        "sector_principal": sector,
        "nivel_seniority": "Senior" if years > 6 else "Mid",
        "anios_experiencia": years,
        "disponibilidad": availability,
        "resumen": f"Perfil inventado de {role} con {years} años de experiencia.",
        "skills": [{"skill": s, "nivel": level, "anios": rng.randint(1, years)} for s, level in skills],
        "certificaciones": [{"nombre": c, "anio": 2024} for c in certs],
        "metodologias": methods,
        "habilidades_blandas": ["Comunicación"],
        "proyectos": projects,
        "experiencia": [{"puesto": role, "empresa": "Consultora Ejemplo", "inicio": "2022-01", "fin": "2025-12",
                         "tecnologias": [s for s, _ in skills[:2]]}],
    }


def profiles():
    rng = random.Random(2026)
    out = []

    def add(*args, **kw):
        out.append(person(rng, len(out) + 1, *args, **kw))

    for role, (bench, by_project, roll_off) in POOLS.items():
        for i in range(bench):
            add(role, "Seguros", ON_BENCH, star={0: 5, 1: 4}.get(i, 0) if role == "Business Analyst" else 0)
        for _ in range(by_project):
            p = person(rng, len(out) + 1, role, "Banca", ON_BENCH)
            p["proyectos"].append(project(rng, "Seguros"))
            out.append(p)
        for _ in range(roll_off):
            add(role, "Seguros", ROLL_OFF)
        # filtered out by the default brief: busy, another city, another sector without insurance projects
        add(role, "Seguros", BUSY)
        add(role, "Seguros", ON_BENCH, city="Valencia")
        add(role, "Retail", ON_BENCH)
    add("Data Scientist", "Seguros", ON_BENCH)
    return out


SCHEMA = {
    **{c: "VARCHAR" for c in ["employee_id", "nombre_completo", "rol", "puesto_actual", "ciudad",
                              "sector_principal", "nivel_seniority", "disponibilidad", "resumen"]},
    "anios_experiencia": "INTEGER",
    "skills": "STRUCT(skill VARCHAR, nivel INTEGER, anios INTEGER)[]",
    "certificaciones": "STRUCT(nombre VARCHAR, anio INTEGER)[]",
    "metodologias": "VARCHAR[]",
    "habilidades_blandas": "VARCHAR[]",
    "proyectos": "STRUCT(nombre VARCHAR, cliente_sector VARCHAR, anio INTEGER, rol VARCHAR, tecnologias VARCHAR[])[]",
    "experiencia": "STRUCT(puesto VARCHAR, empresa VARCHAR, inicio VARCHAR, fin VARCHAR, tecnologias VARCHAR[])[]",
}


def build(out=SAMPLE):
    out = Path(out)
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "profiles.json"
        src.write_text(json.dumps(profiles(), ensure_ascii=False), encoding="utf-8")
        columns = ", ".join(f"{c}: '{t}'" for c, t in SCHEMA.items())
        duckdb.connect(":memory:").execute(
            f"COPY (SELECT * FROM read_json('{src.as_posix()}', format='array', columns={{{columns}}})) "
            f"TO '{out.resolve().as_posix()}' (FORMAT parquet)")
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(SAMPLE))
    print(f"Wrote {build(ap.parse_args().out)}")
