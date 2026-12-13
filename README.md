# WebPilot Health

**An Autonomous Voice-First AI Hospital Receptionist for End-to-End Patient Journeys.**  
Built for **CODERED '26 · Cassette Labs Track 2 · PS 01**.

WebPilot Health transforms Chrome into a voice-first hospital operations coordinator powered by a **Soft Indian Girl Hinglish Voice** (ElevenLabs Flash v2.5 + Realtime Scribe v2), real-time barge-in interruption handling, multi-turn conversational slot filling, deterministic clinical-safety guardrails, a live **Staff Supervisor Desk**, and browser portal automation.

---

## Core Capabilities

- **4-Tab Glassmorphic Side Panel**:
  - **Reception**: Voice-first Hinglish/Hindi/English receptionist (`Nimmo` / `Yashoda M` / `Radhe` / `Naina` via ElevenLabs), live barge-in interruption, 3 quick-service cards (*Book Appointment*, *Find a Doctor*, *Reports & Billing*), visit summary, and live action/escalation cards.
  - **Patient**: Dynamically populated directly from live caller conversation (e.g., tell the agent *"Mera naam Hardik hai, age 24"* and the Patient Dashboard updates live!), 8 interactive *Patient Services* (*Registration, Pre-Visit Intake, Medical Records, Billing & Payments, Reports & Results, Follow-Up Care, Insurance & Documents, Hospital Guide*), and the 7-stage **My Hospital Journey** stepper.
  - **Appointments**: Book, find specialists, reschedule, cancel, check in, set reminders, view visit preparation, hospital directions, and live OPD queue tokens.
  - **Settings**: 4 dedicated API key inputs (**ElevenLabs, Groq, Google Gemini, OpenRouter** — zero hardcoded keys), voice persona & language selector, barge-in toggle, Light/System/Dark themes (Light Lavender Glass default), and links to **Supervisor Dashboard** & **Hospital Portal**.
- **Deterministic Clinical Safety & Grounding**:
  - **100% Deterministic Emergency Triage**: Chest pain, breathing distress, stroke signs, severe bleeding, overdose, self-harm, or pediatric/obstetric red flags trigger instant Priority-1 staff escalation (`ESC-xxx`), 108/112 + Gate 1 ER guidance, and a red alert on the Supervisor Desk.
  - **No-Diagnosis / No-Prescribing Guardrail**: Refuses medical diagnosis or medication advice and routes safely to OPD booking or a triage nurse.
  - **Grounded Knowledge Base**: Doctors, room numbers, consultation fees (`₹`), test fasting prep, turnaround times, billing/TPA partners, and directions are retrieved strictly from `extension/sidepanel/hospital-knowledge.js`.
- **Staff Supervisor Desk (`/supervisor/`) & Live Hospital Portal (`/portal/`)**:
  - Real-time SSE monitoring of active calls, extracted patient info, tool call traces, red-flag escalations with Acknowledge/Resolve controls, OPD queue bottlenecks, proactive no-show recovery reminders, and audit logs.
  - Live HTML Hospital HMS Portal (`/portal/`) synced via SSE and controllable by WebPilot's Chrome DevTools browser automation engine.

---

## Quick Start

### 1. Start the Hospital Operations Server (Node 20+)
```powershell
node server/index.mjs
```
- **Staff Supervisor Dashboard**: http://127.0.0.1:8787/supervisor/
- **Live Hospital HMS Portal**: http://127.0.0.1:8787/portal/
- **Telemetry Insights**: http://127.0.0.1:8787/insights/

### 2. Load the Chrome Extension
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Open **WebPilot Health** from the toolbar (or press `Alt+Shift+W`).
4. Go to the **Settings** tab and paste your **ElevenLabs API Key** + **Groq** / **Gemini** / **OpenRouter** API Key, then click **Save Keys & Settings**.

### 3. Run the 54-Scenario Evaluation Suite
```powershell
node evaluation/run-eval.mjs
```
Generates `evaluation/report.json`, which is also displayed inside the Staff Supervisor Dashboard.

---

## Architecture & Key Modules

- [extension/sidepanel/sidepanel.html](extension/sidepanel/sidepanel.html) · [sidepanel.js](extension/sidepanel/sidepanel.js) · [sidepanel.css](extension/sidepanel/sidepanel.css) — 4-tab WebPilot Health UI & controller
- [extension/sidepanel/voice.js](extension/sidepanel/voice.js) — ElevenLabs Scribe STT + Flash v2.5 Soft Hinglish TTS + adaptive VAD & live barge-in
- [extension/sidepanel/receptionist-agent.js](extension/sidepanel/receptionist-agent.js) — Multi-turn Hinglish receptionist orchestrator & deterministic fallback
- [extension/sidepanel/hospital-core.js](extension/sidepanel/hospital-core.js) — 7-stage patient journey state machine & 19 hospital tools
- [extension/sidepanel/hospital-knowledge.js](extension/sidepanel/hospital-knowledge.js) — Approved grounded hospital knowledge base & Hinglish retriever
- [extension/sidepanel/hospital-triage.js](extension/sidepanel/hospital-triage.js) — Deterministic red-flag triage, diagnosis/Rx boundary, & PII masking
- [extension/sidepanel/browser-agent.js](extension/sidepanel/browser-agent.js) — Chrome CDP & vision browser automation for hospital web portals
- [extension/sidepanel/supervisor.html](extension/sidepanel/supervisor.html) · [supervisor.js](extension/sidepanel/supervisor.js) — Live Staff Supervisor Dashboard
- [server/index.mjs](server/index.mjs) · [server/hospital-store.mjs](server/hospital-store.mjs) · [server/portal.html](server/portal.html) — Hospital REST/SSE server & live HMS portal
- [evaluation/run-eval.mjs](evaluation/run-eval.mjs) — 54-scenario evaluation suite
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Mermaid architecture diagram, latency budget, AI boundary disclosure & product brief

## Architecture & Modules (Auto-Indexed)

- **Manifests:** extension/manifest.json, server/package.json
- **Key Files:** `.github/workflows/webpilot-readme.yml`, `LICENSE`, `New logo.png`, `README.md`, `WebPilot AI Glassmorphism Assistant.png`, `asset/darkvoice.png`, `asset/gradientcircle.png`, `asset/lighgtvoice.png`, `demo/coding.html`, `demo/commission.html`, `demo/files/cde-1-2026-notification.pdf`, `demo/files/clip.wav`
