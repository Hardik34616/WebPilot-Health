<div align="center">
  <img src="asset/New%20logo.png" alt="WebPilot Health Logo" width="84" />
  <h1>WebPilot Health</h1>
  <p><strong>Autonomous Voice-First AI Hospital Receptionist &amp; Real-Time Staff Command Center</strong></p>
  <p>Built for <strong>CODERED '26 · Cassette Labs Track 2 · PS 01</strong></p>
</div>

WebPilot Health transforms a Chrome Extension into a voice-first hospital receptionist powered by a **Soft Indian Hinglish Voice** (ElevenLabs Flash v2.5 TTS + Realtime Scribe STT), adaptive Web Audio VAD with live **barge-in interruption**, multi-turn conversational slot filling, **100% deterministic clinical-safety guardrails**, bidirectional **Live Voice Calls & Text Takeover**, and a responsive **Staff Desk Command Center** synced in real time over Server-Sent Events (SSE).

---

## Visual Tour

### Chrome Extension — Glassmorphic Patient Assistant
> Voice-first **Reception**, live-extracted **Patient** profile & 7-stage journey, **Appointments** & OPD queue, and local **Settings** (with **System** theme default and zero hardcoded API keys).

<div align="center">
  <img src="asset/WebPilot%20AI%20Glassmorphism%20Assistant.png" alt="WebPilot Health Chrome Extension Interface" width="420" />
</div>

### Staff Desk Command Center (`/supervisor/`)
> Real-time desktop & mobile command center starting cleanly with empty operational state until live extension activity or staff actions arrive. Features Overview metrics, live queue & trends chart, Appointments, Patients, **Live Calls with real-time audio call + human takeover**, and RBAC Settings.

<div align="center">
  <img src="asset/Hi.png" alt="WebPilot Health Staff Desk Command Center" width="900" />
</div>

### End-to-End System Architecture

<div align="center">
  <img src="asset/webpilot-health-architecture.png" alt="WebPilot Health End-to-End System Architecture" width="940" />
</div>

---

## What's Inside & Key Features

### 1. Patient Chrome Extension (`extension/`)
- **Natural Multilingual Voice (`extension/sidepanel/voice.js`)**:
  - Soft Indian Hinglish voice personas via ElevenLabs `eleven_flash_v2_5` (`Nimmo`, `Yashoda M`, `Radhe`, `Naina`) + continuous ElevenLabs Scribe STT.
  - Web Audio `AnalyserNode` Voice Activity Detection (VAD) with **~150 ms live barge-in interruption** so patients can interrupt naturally mid-sentence.
- **4-Tab Glassmorphic Interface (`extension/sidepanel/sidepanel.html`)**:
  - **Reception**: Welcome stage with quick action bento cards (*Book Appointment*, *Find a Doctor*, *Reports & Billing*), live Hinglish voice/text transcript, visit summary drawer, and **End Session / New Call** controls.
  - **Patient**: Updates dynamically from conversation (say *"Mera naam Hardik hai, age 24, phone 98..."* and your profile populates live without manual form entry), 8 interactive Patient Services, and the **7-Stage Hospital Journey** tracker.
  - **Appointments**: Live booked slots, doctor search, rescheduling, cancellation, check-in tokens, lab fasting prep, billing/TPA lookup, and OPD queue wait estimates.
  - **Settings**: 4 dedicated local API key fields (**ElevenLabs, Groq, Google Gemini, OpenRouter**), voice & language selector, barge-in toggle, **System / Light / Dark** theme switcher (defaults to `System`), and one-click launchers for **Staff Desk** and **Hospital Portal**.
- **Two-Way Staff Voice Playback**: Automatically plays incoming live voice clips (`hospital_audio` SSE stream) from human staff inside Reception with inline `<audio controls>` message bubbles.
- **Browser CDP Portal Automation (`extension/sidepanel/browser-agent.js`)**: Navigates and fills live hospital web portals using Chrome Debugger input events with human confirmation gates (`safety.js`).

### 2. Staff Desk Command Center (`http://127.0.0.1:8787/supervisor/`)
- **Clean Responsive Layout**: Adapts cleanly across 4K monitors, laptops, tablets, and mobile screens (`390px` fixed bottom nav bar) in **System**, **Light**, or **Dark** clinical mint-teal theme.
- **5 Navigation Pages**: **Overview**, **Appointments**, **Patients**, **Live Calls**, and **Settings**.
- **Real-Time Live Voice Call & Human Takeover**:
  - **Start Live Call / End Voice Call** directly inside any active caller thread, complete with ticking `mm:ss` timer, animated Web Audio `AnalyserNode` mic waveform, live browser `SpeechRecognition` captions, **Mute / Unmute**, and **Send Voice**.
  - **Quick Mic Button** right beside the text reply composer for instant one-tap voice notes.
  - Toggle **Take Over Conversation** / **Hand Back to AI** anytime to pause/resume autonomous AI handling.
- **Floating Human Interaction Alert Dock (`#humanAlertDock`)**:
  - Whenever a caller asks for a human (in English or Hinglish, e.g., *"asli insaan se baat karao"*) or triggers an urgent clinical escalation, an audible chime and floating alert popup appear with the patient's name and a one-click **Take Over Now** action.
- **Role-Based Access Control (RBAC) & Audit Trail**: Enforces granular permissions (`Admin`, `Triage Nurse`, `Receptionist`, `Auditor`) on both UI actions and backend API endpoints, plus a searchable per-patient/per-call audit log.

### 3. Deterministic Clinical Safety & Grounding (`hospital-triage.js` & `hospital-knowledge.js`)
- **100% Deterministic Emergency Triage**: Chest pain, respiratory distress, stroke signs, severe bleeding, overdose, self-harm, or pediatric/obstetric red flags across English, Hindi, and Hinglish immediately trigger Priority-1 staff escalation (`ESC-xxx`), 108/112 + Gate 1 ER guidance, and a critical Staff Desk alert before any LLM call runs.
- **Strict No-Diagnosis / No-Prescribing Boundary**: Refuses diagnosis or medication advice and safely routes callers to specialist OPD booking or a triage nurse.
- **PII & Secret Masking**: Redacts Aadhaar numbers, PANs, card numbers, CVVs, and PINs prior to persistence or audit logging.
- **Zero-Hallucination Knowledge Base**: Doctors, room locations, fees (`₹`), test fasting instructions, billing/TPA partners, and gate directions come strictly from grounded local knowledge (`extension/sidepanel/hospital-knowledge.js`).

### 4. Backend Operations Server (`server/index.mjs` & `server/hospital-store.mjs`)
- Zero-dependency Node.js 20+ HTTP + SSE server connecting the extension, Staff Desk (`/supervisor/`), Mock HMS Portal (`/portal/`), and Telemetry Insights (`/insights/`).
- Merges multiple patient records, appointments, calls, and escalations cleanly without overwriting peer records (`mergeByKey`).

---

## Complete Setup & Running Guide

### Prerequisites
- **Node.js 20+** (`node --version`)
- **Google Chrome** or **Microsoft Edge** (Manifest V3 Extension support + Microphone permission)

### Step 1 — Configure Server Environment Variables
API keys are **never hardcoded** in tracked source files.

1. Copy the example environment file:
   ```powershell
   Copy-Item server/.env.example server/.env
   ```
2. Open `server/.env` (git-ignored) and set any server-side credentials you need:
   ```env
   ELEVENLABS_API_KEY=your_elevenlabs_key_here
   GROQ_API_KEY=your_groq_key_here
   GEMINI_API_KEY=your_gemini_key_here
   OPENROUTER_API_KEY=your_openrouter_key_here
   WEBPILOT_BACKEND_TOKEN=
   HOST=127.0.0.1
   PORT=8787
   ```
   > `WEBPILOT_BACKEND_TOKEN` is optional for local testing; if set, enter the matching token in Extension **Settings -> Backend Sync**.

### Step 2 — Start the Hospital Operations Backend
From the repository root:
```powershell
node server/index.mjs
```
Once running, open:
- **Staff Desk Command Center**: http://127.0.0.1:8787/supervisor/
- **Synced Hospital HMS Portal**: http://127.0.0.1:8787/portal/
- **Telemetry Insights**: http://127.0.0.1:8787/insights/

### Step 3 — Load the Chrome Extension
1. Open Chrome and navigate to `chrome://extensions`.
2. Toggle **Developer mode** ON (top-right).
3. Click **Load unpacked** and select the **`extension/`** directory inside this repository.
4. Pin **WebPilot Health** to your toolbar and click it (or press **`Alt+Shift+W`**) to open the side panel.

### Step 4 — Enter Your API Keys in Extension Settings
1. Inside WebPilot Health, open the **Settings** tab.
2. Paste your keys into the 4 dedicated inputs:
   - **ElevenLabs API Key** *(required for Soft Indian Hinglish Voice STT/TTS & barge-in)*
   - **Groq API Key** *(recommended fast default LLM: Llama 3.3 70B)*
   - **Google Gemini API Key** *(optional multimodal/reasoning provider)*
   - **OpenRouter API Key** *(optional multi-model fallback provider)*
3. Click **Save Keys & Settings**. All keys remain stored locally in `chrome.storage.local` and are never pushed to Git.
4. Click the microphone button on **Reception** (grant mic permission if prompted) and start speaking in Hinglish, Hindi, or English!

### Step 5 — Sign In to the Staff Desk (`http://127.0.0.1:8787/supervisor/`)
Built-in demo staff accounts (passwords can also be overridden via `WEBPILOT_ADMIN_PASS`, `WEBPILOT_NURSE_PASS`, `WEBPILOT_DESK_PASS`, `WEBPILOT_AUDIT_PASS`):

| Role | Name | Email | Default Password | Permissions |
|---|---|---|---|---|
| **Admin** | Dr. Kavya Rao | `admin@webpilot.health` | `Admin@2026` | Full access, RBAC user management, workspace reset |
| **Triage Nurse** | Meenakshi Iyer | `nurse@webpilot.health` | `Nurse@2026` | Live calls, voice/text intervention, escalations, appointments |
| **Receptionist** | Riya Sharma | `desk@webpilot.health` | `Desk@2026` | Front-desk bookings, patient registration, live calls |
| **Auditor** | Raghav Menon | `audit@webpilot.health` | `Audit@2026` | View-only audit & compliance monitoring |

### Step 6 — Run the Automated Evaluation Suite
Run the 54-scenario deterministic safety, slot-filling, and tool-execution benchmark:
```powershell
node evaluation/run-eval.mjs
```
Verifies `54/54` scenarios (`100%` pass rate, `100%` emergency red-flag recall, `100%` no-diagnosis/no-Rx safety accuracy) and writes results to `evaluation/report.json`.

---

## Repository Structure

```text
WebHealth/
├── asset/                                   # Logos, UI showcases, and architecture diagram
│   ├── Hi.png                               # Staff Desk Command Center showcase
│   ├── WebPilot AI Glassmorphism Assistant.png  # Extension interface showcase
│   ├── webpilot-health-architecture.png     # End-to-end architecture illustration
│   ├── New logo.png / logo.png              # Brand artwork & voice state assets
│   └── ...
├── docs/
│   └── ARCHITECTURE.md                      # Mermaid diagram, AI boundary matrix & latency budget
├── evaluation/
│   ├── run-eval.mjs                         # 54-scenario clinical safety & tool suite
│   └── report.json                          # Latest evaluation output
├── extension/                               # Chrome Manifest V3 Extension (load unpacked)
│   ├── manifest.json
│   ├── background.js
│   ├── content/                             # Page DOM/CDP content & overlay helpers
│   └── sidepanel/
│       ├── sidepanel.html / .js / .css      # 4-Tab Patient Extension UI & SSE voice audio receiver
│       ├── voice.js                         # ElevenLabs Scribe STT + Flash v2.5 Hinglish TTS + VAD barge-in
│       ├── receptionist-agent.js            # Multi-turn Hinglish orchestrator & slot extractor
│       ├── hospital-core.js                 # 7-stage journey state machine & 19 hospital tools
│       ├── hospital-triage.js               # Deterministic red-flag triage, No-Rx filter & PII masking
│       ├── hospital-knowledge.js            # Grounded hospital directory, fees, prep & TPA KB
│       ├── supervisor.html / .js / .css     # Staff Desk Command Center & Live Voice Call UI
│       ├── browser-agent.js / safety.js     # Chrome CDP automation & confirmation safety layer
│       ├── providers.js / planner.js        # Groq / Gemini / OpenRouter multi-provider adapters
│       └── storage.js / theme-init.js       # Local-only API key persistence & System theme defaults
└── server/                                  # Zero-dependency Node.js 20+ Hospital Operations Server
    ├── index.mjs                            # HTTP API, SSE streams (hospital + hospital_audio) & static UI
    ├── hospital-store.mjs                   # Persistent state merger, RBAC auth & audit trail
    ├── insights-store.mjs                   # Telemetry aggregator
    ├── portal.html                          # Live synced Hospital HMS portal for browser automation
    ├── .env.example                         # Safe environment template (copy to server/.env)
    └── README.md                            # Server-specific setup & API overview
```

---

## Documentation & Deep Dive
- See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the Mermaid sequence/component breakdown, deterministic-vs-AI boundary table, real-time latency targets, and production hardening roadmap.
- See [server/README.md](server/README.md) for backend routes, environment variables, and RBAC details.
