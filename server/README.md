# WebPilot Health — Hospital Operations Server

Zero-dependency Node.js 20+ HTTP & Server-Sent Events (SSE) backend serving the **Staff Desk Command Center** (`/supervisor/`), **Synced HMS Portal** (`/portal/`), **Telemetry Insights** (`/insights/`), live Chrome Extension synchronization, RBAC staff auth, and ephemeral two-way **Live Voice Call** audio streaming.

---

## Quick Start

1. **Create your local environment file** (never commit `server/.env`):
   ```powershell
   Copy-Item .env.example .env
   ```
2. **Add keys as needed** inside `server/.env`:
   ```env
   ELEVENLABS_API_KEY=
   GROQ_API_KEY=
   GEMINI_API_KEY=
   OPENROUTER_API_KEY=
   WEBPILOT_BACKEND_TOKEN=
   HOST=127.0.0.1
   PORT=8787
   ```
3. **Start the server** (from repo root or inside `server/`):
   ```powershell
   node server/index.mjs
   ```
   Defaults to **`http://127.0.0.1:8787`**.

---

## Served Web Surfaces

| URL | Description |
|---|---|
| `http://127.0.0.1:8787/supervisor/` | **Staff Desk Command Center** (Overview, Appointments, Patients, Live Calls + Audio, Settings) |
| `http://127.0.0.1:8787/portal/` | **Synced Hospital HMS Portal** (live OPD registration & booking form driven by patient extension/automation) |
| `http://127.0.0.1:8787/insights/` | **Telemetry Insights Dashboard** |

---

## Core API & Real-Time Sync Endpoints

- `GET /api/hospital/state` — Returns current merged hospital operational summary.
- `POST /api/hospital/sync` — Merges Chrome Extension session state into the shared store without overwriting peer patients or staff changes.
- `GET /api/hospital/stream` — SSE stream broadcasting `event: hospital` (live state updates) and `event: hospital_audio` (ephemeral live voice clips).
- `POST /api/staff/login` / `POST /api/staff/logout` — Token auth for `Admin`, `Triage Nurse`, `Receptionist`, and `Auditor`.
- `POST /api/hospital/staff/calls/:callId/takeover` — Pause or hand back AI handling (`calls:intervene` permission).
- `POST /api/hospital/staff/calls/:callId/message` — Deliver live text reply to the patient's Chrome extension (`calls:intervene`).
- `POST /api/hospital/staff/calls/:callId/voice-state` — Start/end live staff voice call mode (`calls:intervene`).
- `POST /api/hospital/staff/calls/:callId/audio` — Broadcast ephemeral staff voice clip to the extension via SSE `hospital_audio` without writing base64 blobs to disk (`calls:intervene`).
- `POST /api/hospital/patient/calls/:callId/audio` — Relay patient voice clip to Staff Desk.
- `POST /api/hospital/escalations/:id` — Resolve or annotate escalation tickets (`escalations:resolve`).
- `GET /api/hospital/eval-report` — Serves `evaluation/report.json` metrics to the Staff Desk.

---

## Persistence Note

Operational JSON state is persisted automatically to `%TEMP%/webpilot-hospital-db.json` (or `HOSPITAL_DB_PATH` if set) and starts cleanly with zero demo data (`version: 4`).
