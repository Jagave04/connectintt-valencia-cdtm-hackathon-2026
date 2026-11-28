# ConnectiNTT · AI Talent Matcher

[English](README.md) · **Español**

## La situación

**CDTM VLC Hacks 2026**, equipo T1, reto de **NTT DATA**: *AI Talent Matcher*.

Un responsable de proyecto tiene que formar un equipo con talento interno. La información existe,
repartida en los CV, pero cuesta saber quién encaja de verdad, por qué, y qué pierde el equipo si se
cambia a una persona por otra. Además, el CV cuenta poco de lo que alguien hizo en su último proyecto
o de lo que quiere hacer después.

## Equipo

- [Alejandro Amigó Cursá](https://www.linkedin.com/in/alejandroamigocursa/)
- [Javier Gañán Velasco](https://www.linkedin.com/in/javier-ganan-velasco/)
- [Ashot Ghazaryan Shahgeldyan](https://www.linkedin.com/in/ashotghazaryan/)
- [Alejandro Puig Porrino](https://www.linkedin.com/in/alejandro-puig-porrino-9936bb322/)
- [Leire Sánchez García](https://www.linkedin.com/in/leire-s%C3%A1nchez-garc%C3%ADa/)

## Nuestra solución

ConnectiNTT forma **equipos, no clasificaciones de individuos**. El responsable indica cuántas
personas necesita de cada rol y recibe un equipo propuesto donde cada afirmación remite a una
evidencia del CV, con las dudas pendientes a la vista. Antes de cambiar a alguien ve qué gana, conserva
y pierde el equipo completo. Al terminar el proyecto, el empleado cuenta a **Enrique**, un asistente de
voz, qué hizo y qué quiere hacer después. La decisión es siempre del responsable.

## Cómo funciona

1. **Encargo.** El responsable describe el proyecto con sus palabras. La app propone roles, número de
   personas, capacidades, ubicación y fechas, y él lo confirma.
2. **Elegibilidad.** Los filtros obligatorios (ciudad, rol, sector, disponibilidad) deciden quién
   puede considerarse. El responsable elige qué significa «experiencia en seguros»: solo como sector
   principal, o también un proyecto para una aseguradora.
3. **Evidencia.** Cada CV se divide en un elemento por habilidad, proyecto, certificación o
   metodología, conservando la ruta del campo original. Un modelo multilingüe de embeddings encuentra
   los más relevantes.
4. **Puntuación del equipo.** Se comparan todos los equipos posibles por cobertura ponderada de
   capacidades, después por profundidad de la evidencia y por último por similitud semántica. La
   búsqueda semántica ordena evidencias; nunca crea una capacidad.
5. **Propuesta.** Cada integrante llega con su responsabilidad, la evidencia, las dudas pendientes y
   una alternativa para su puesto.
6. **Probar un cambio.** Sustituir a alguien muestra el efecto en todo el equipo, sin guardar nada.
7. **Aprobación.** El responsable aprueba y se guardan el equipo y un resumen de arranque.
8. **Entrevista.** Al terminar, el empleado responde por voz o texto y lo revisa antes de guardarlo.
   Lo confirmado pasa a ser evidencia, separada de la del CV, y puede cambiar la siguiente propuesta.

```
profiles.parquet ──► prepare_data.py ──► DuckDB + FAISS ──► motor FastAPI ◄──► web ◄──► Enrique (ElevenLabs, opcional)
```

| Parte | Tecnologías | Código |
|---|---|---|
| Web | React 19, TypeScript, TanStack Start, Vite, Tailwind | [`frontend/`](frontend/src) |
| Motor de matching | Python, FastAPI, DuckDB, FAISS, sentence-transformers | [`backend/`](backend/README.md) |
| Voz | Agente conversacional de ElevenLabs con herramientas de cliente | [Guía](docs/voice-setup.md) |

## Cómo ejecutarlo

Los dos primeros niveles no necesitan cuentas ni claves. Los datos se quedan en tu ordenador.

### 1. Solo la web

Necesita Node.js 22.12 o posterior.

```bash
cd frontend
npm install
npm run dev
```

Abre la dirección que imprima Vite. Sin el motor, las propuestas usan un cálculo local más sencillo con
unos pocos empleados de ejemplo, y los proyectos se guardan en el navegador.

### 2. Con el motor de matching

Necesita Python 3.13. Desde la raíz del repositorio, en otra terminal (PowerShell en Windows):

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe backend/prepare_data.py
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --port 8000
```

En Linux o macOS usa `python3.13 -m venv .venv` y `.venv/bin/python`.

La primera vez se descarga el modelo de embeddings (unos 470 MB). Los datos del hackathon pertenecen al
reto y **no están incluidos**: `prepare_data.py` genera perfiles inventados. Para usar los tuyos, deja
un `profiles.parquet` con [las mismas columnas](backend/make_sample_data.py) en la raíz.

### 3. Con voz

Crea tu propio agente de ElevenLabs y pon su ID: [docs/voice-setup.md](docs/voice-setup.md).

### Pruebas

```bash
cd frontend && npm test
```

```powershell
.\.venv\Scripts\python.exe -m pytest backend/test_pipeline.py -q
```

## Límites

Es un prototipo de hackathon.

- **No hay autenticación y el motor acepta peticiones de cualquier origen.** Ejecútalo en local; no lo
  expongas a internet con datos reales.
- El motor conoce un único encargo precargado (analítica de seguros en Madrid) y dos roles, Data
  Engineer y Business Analyst. Otros roles usan el cálculo del navegador.
- Las fechas de disponibilidad y la dedicación son simuladas.
- El intérprete de entrevistas usa reglas, no un modelo de lenguaje.
- El catálogo de capacidades y sus pesos son una decisión de criterio; se editan en
  [`backend/project_brief.json`](backend/project_brief.json).
- Usarlo para decisiones reales exige cumplir la normativa de protección de datos y de IA.

## Licencia

[Apache License 2.0](LICENSE). Avisos de terceros en [NOTICE](NOTICE).

Hecho con ayuda de Lovable, ElevenLabs, Claude Code y Gemini.
