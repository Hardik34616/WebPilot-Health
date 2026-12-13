# WebPilot Health — Architecture & Product Brief

> **CODERED '26 · Cassette Labs Track 2 · PS 01: The Autonomous Hospital Receptionist**

## 1. System Architecture Diagram

![WebPilot Health System Architecture](../asset/webpilot-health-architecture.png)

```mermaid
flowchart TB
    Caller["Patient / Caller (Voice-First Hinglish / Hindi / English)"]
    subgraph Ext["Chrome Extension Side Panel (WebPilot Health)"]
        Voice["voice.js\nElevenLabs Realtime Scribe v2 + Scribe v1 STT\nAdaptive VAD + Live Barge-In Interruption\nElevenLabs Flash v2.5 (Soft Indian Hinglish Voice: Nimmo)"]
        UI["4-Tab Glassmorphic UI\nReception | Patient | Appointments | Settings"]
        Brain["receptionist-agent.js\nMulti-Turn Slot Filling & Tool Orchestrator\n(Groq / Gemini / OpenRouter + Deterministic Fallback)"]
        Browser["browser-agent.js + content.js + input.js\nChrome CDP Real Input + Vision Portal Automation"]
    end

    subgraph Guardrails["Deterministic Safety & Grounding Layer (Zero LLM Dependency)"]
        Triage["hospital-triage.js\n• Red-Flag Emergency Detector (EN + Hinglish + HI)\n• No-Diagnosis & No-Rx Boundary Filter\n• Aadhaar / Card / CVV PII Redaction"]
        KB["hospital-knowledge.js\n• Approved WebPilot Hospital KB\n• Doctors, Rooms, Prep, Billing, Directions"]
    end

    subgraph Core["Shared Operations & Backend (server/index.mjs)"]
        Engine["hospital-core.js\n7-Stage Patient Journey State Machine\n19 Hospital Tools + Duplicate Check"]
        Store["hospital-store.mjs\nPersistent JSON DB + SSE Real-Time Broadcaster"]
        Sup["Staff Supervisor Desk (/supervisor/)\nLive Calls, Escalations, Tool Audit, Outreach"]
        Portal["WebPilot Hospital HMS Portal (/portal/)\nLive Synced Registration & OPD Booking Form"]
    end

    Caller <-->|"Live Audio + Barge-In"| Voice
    Voice <--> UI
    UI <--> Brain
    Brain --> Triage
    Brain --> KB
    Triage -->|"Emergency / Handoff"| Engine
    Brain -->|"19 Hospital Tools"| Engine
    Brain -.->|"Optional Browser Form Fill"| Browser
    Browser -.-> Portal
    Engine <-->|"REST + SSE Sync"| Store
    Store -->|"SSE Stream"| Sup
    Store -->|"SSE Stream"| Portal
```

---

## 2. AI Boundary Disclosure (Deterministic Rules vs AI Models)

| Component | Technology | Deterministic vs AI | Purpose |
|---|---|---|---|
| **Emergency Red-Flag Triage** | `hospital-triage.js` | **100% Deterministic** | Regex/rule matching for chest pain, respiratory distress, stroke, bleeding, overdose, self-harm, pediatric/obstetric emergency across English, Hindi, and Hinglish. Always escalates before any LLM call. |
| **No-Diagnosis / No-Rx Filter** | `hospital-triage.js` | **100% Deterministic** | Pre-turn & post-generation check blocking diagnosis or medication advice; redirects cleanly to OPD doctor booking or triage nurse. |
| **PII & Secret Masking** | `hospital-triage.js` | **100% Deterministic** | Masks Aadhaar, PAN, credit/debit card numbers, CVVs, and PINs before persisting transcripts or audit logs. |
| **Hospital Tool Execution** | `hospital-core.js` | **100% Deterministic** | Validates duplicates, slot conflicts, token assignment, 7-stage journey progression, billing totals, and audit logs. |
| **Knowledge Grounding** | `hospital-knowledge.js` | **Deterministic Retrieval** | Retrieves approved hospital docs (rooms, timings, fees, fasting prep, insurance) so the LLM cannot invent facts. |
| **Speech Recognition & Synthesis** | `voice.js` (ElevenLabs) | **AI Speech Models** | Realtime Scribe v2 + Scribe v1 STT; Flash v2.5 Soft Indian Girl Hinglish TTS (`Nimmo`) with adaptive VAD & live barge-in. |
| **Conversational NLU & Planning** | `providers.js` + `receptionist-agent.js` | **AI LLM (User Key)** | Groq / Gemini / OpenRouter handles natural Hinglish conversation, follow-up questioning, and tool selection (with deterministic offline fallback). |
| **Browser Portal Automation** | `browser-agent.js` + `content.js` | **AI Vision + Deterministic Safety** | `safety.js` classifies clicks/inputs and enforces human approval on sensitive steps. |

---

## 3. Real-Time Latency Budget

| Stage | Target Budget | Design Choice |
|---|---|---|
| Deterministic Safety + Entity Extraction | `< 5 ms` | Runs synchronously in JS before any network call |
| VAD Silence Endpoint / Barge-In Detection | `150 ms` (barge-in) / `1050 ms` (turn end) | 50 ms polling loop on Web Audio `AnalyserNode` |
| Hospital Tool Execution & SSE Broadcast | `< 20 ms` | In-memory engine + throttled 60 ms SSE push |
| LLM Reasoning Turn (Groq `llama-3.3-70b`) | `300 – 750 ms` | Compact prompt (~1k tokens), structured JSON |
| ElevenLabs `eleven_flash_v2_5` TTS | `250 – 500 ms` | Concise 1–3 sentence Hinglish replies (`max 650 chars`) |

---

## 4. Product Brief & Path to Production

- **Target Users**: Front-desk reception teams overwhelmed by routine appointment/report/billing calls, patients needing natural Hinglish/regional voice help without rigid IVR menus, and hospital supervisors monitoring escalations & no-show risks.
- **Three Core Journeys Demonstrated**:
  1. **New-Patient Registration & Booking**: Live caller (*"Mera naam Hardik hai, age 24..."*) updates the **Patient** tab in real time, asks natural follow-up questions for missing phone/slot, checks duplicates, books slot, and emits OPD token + preparation checklist.
  2. **Returning-Patient Rescheduling & Pre-Visit Prep**: Returning caller (*"Pushkar Saha, WH-1024"*) is verified, existing appointment with **Dr. Ananya Sharma (`OPD · Room 204`)** is rescheduled safely, old slot released, and fasting/ID prep instructions delivered from approved KB.
  3. **Urgent-Symptom Detection & Safe Escalation**: Any red-flag symptom triggers immediate Priority-1 Staff Desk ticket (`ESC-xxx`), 108/112 + Gate 1 ER guidance, and real-time red alert in `/supervisor/`.
- **Production Hardening Path**: Swap JSON file persistence (`hospital-store.mjs`) for PostgreSQL/FHIR HL7 adapters, deploy behind hospital VPN with OAuth2/RBAC for `/supervisor/`, enable SIP/Twilio PSTN voice trunking into ElevenLabs Conversational WebSockets, and run continuous CI evaluation via `node evaluation/run-eval.mjs`.
