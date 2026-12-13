// WebPilot Health — Main Sidepanel Controller
// Coordinates Reception (Voice + Text), Patient Profile & Journey, Appointments, Settings,
// Live Hospital Backend Sync, and Browser Portal Automation.

import { store } from './storage.js';
import { PROVIDERS, providerOf, anyAIKey, activeModel, resetProviderCache } from './providers.js';
import { testAI } from './planner.js';
import { initVoiceAgent } from './voice.js';
import { createBrowserAgent } from './browser-agent.js';
import { HospitalEngine, JOURNEY_STAGES, STAGE_INDEX, createInitialHospitalState } from './hospital-core.js';
import { HOSPITAL_KB_DOCS } from './hospital-knowledge.js';
import { handleReceptionistTurn } from './receptionist-agent.js';
import { recordTelemetry, configureTelemetry, startTelemetryHeartbeat } from './telemetry.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let settings, askKeys;
let hospital;
let voiceUI = null;
let browserAgent = null;
let chatHistory = [];
let aptFilter = 'upcoming';
let busy = false;
let pendingApproval = null;
let syncTimer = null;
let serverEventSource = null;
let sseReconnectTimer = null;
let suppressSyncPush = false;
const seenRemoteMsgKeys = new Set();
const seenRemoteAudioIds = new Set();
const recentAudioBubbleAtByCall = new Map();

function addStaffVoiceBubble(payload) {
  const log = $('#log');
  if (!log || !payload?.audioDataUrl) return;
  const welcome = $('#welcome');
  if (welcome) welcome.remove();
  const el = document.createElement('div');
  el.className = 'msg staff voice-clip';
  const lbl = `${payload.staffName || 'Hospital Staff'} · Live Voice`;
  const durLabel = payload.durationSec ? ` (${Math.max(1, Math.round(payload.durationSec))}s)` : '';
  const caption = String(payload.transcript || '').trim();
  el.innerHTML = `
    <div class="voice-clip-lbl">${esc(lbl)}${esc(durLabel)}</div>
    ${caption ? `<div class="voice-clip-cap">${esc(caption)}</div>` : ''}
    <audio controls preload="auto" src="${esc(payload.audioDataUrl)}"></audio>`;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  const audioEl = el.querySelector('audio');
  if (audioEl) audioEl.play().catch(() => {});
}

// ======================================================================
// Initialization
// ======================================================================
async function init() {
  const [loadedSettings, loadedHospital, loadedAskKeys] = await Promise.all([
    store.get('settings'),
    store.get('hospitalState'),
    store.get('askKeys'),
  ]);
  settings = loadedSettings;
  askKeys = loadedAskKeys;

  hospital = new HospitalEngine(loadedHospital, {
    onChange() {
      persistHospital();
      renderPatientTab();
      renderAppointmentsTab();
      updateSupervisorBadge();
    },
  });

  // Wire tabs & header
  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('#openSettings')?.addEventListener('click', () => showTab('settings'));
  $('#closePanel')?.addEventListener('click', () => window.close());
  $('#newCallerBtn')?.addEventListener('click', startFreshCallerSession);
  $('#openSupervisor')?.addEventListener('click', openSupervisorDashboard);
  $('#openSupervisorSettings')?.addEventListener('click', openSupervisorDashboard);
  $('#openPortalBtn')?.addEventListener('click', openHospitalPortal);
  $('#openInsightsSettings')?.addEventListener('click', openInsightsDashboard);

  // Reception composer & bento cards
  const taskEl = $('#task');
  taskEl?.addEventListener('input', autoGrow);
  taskEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitReceptionInput();
    }
  });
  $('#run')?.addEventListener('click', submitReceptionInput);
  $('#stop')?.addEventListener('click', () => {
    browserAgent?.requestStop();
    if (pendingApproval) pendingApproval('stop');
    setBusy(false);
  });

  const welcomeHTML = $('#welcome')?.outerHTML || '';
  $('#log')?.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const prompt = chip.dataset.prompt || chip.textContent.trim();
    if (prompt) processReceptionMessage(prompt, { speakIfVoice: voiceUI?.isActive() });
  });

  $('#visitSummaryBtn')?.addEventListener('click', showVisitSummaryCard);
  $('#endSessionBtn')?.addEventListener('click', () => endCurrentSession(welcomeHTML));

  // Sub-tab composers & mics
  const wireSubtabInput = (inputSel, btnSel) => {
    const inp = $(inputSel);
    const go = () => {
      const txt = inp?.value.trim();
      if (!txt) return;
      inp.value = '';
      showTab('reception');
      processReceptionMessage(txt, { speakIfVoice: voiceUI?.isActive() });
    };
    inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    $(btnSel)?.addEventListener('click', go);
  };
  wireSubtabInput('#patientAskInput', '#patientAskSend');
  wireSubtabInput('#aptAskInput', '#aptAskSend');
  $$('.subtab-mic').forEach((btn) => btn.addEventListener('click', () => {
    showTab('reception');
    voiceUI?.start({ greet: !chatHistory.length });
  }));

  // Patient tab listeners
  $('#editPatientBtn')?.addEventListener('click', () => openPatientDrawer('edit'));
  $('#viewJourneyBtn')?.addEventListener('click', () => {
    $('#journeyCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $$('#patientServicesGrid .svc-tile').forEach((btn) => {
    btn.addEventListener('click', () => openPatientDrawer(btn.dataset.svc));
  });

  // Appointments tab listeners
  $$('[data-apt-act]').forEach((btn) => btn.addEventListener('click', () => openAptDrawer(btn.dataset.aptAct)));
  $$('[data-apt-util]').forEach((btn) => btn.addEventListener('click', () => openAptDrawer(btn.dataset.aptUtil)));
  $$('#aptFilterPills .apt-fpill').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('#aptFilterPills .apt-fpill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      aptFilter = btn.dataset.filter || 'upcoming';
      renderAppointmentsTab();
    });
  });

  // Settings listeners
  renderSettings();
  $('#saveSettings')?.addEventListener('click', saveSettings);
  $('#testKey')?.addEventListener('click', testKeysAction);
  $('#testBackendBtn')?.addEventListener('click', testBackendConnection);
  $('#resetHospitalBtn')?.addEventListener('click', resetDemoDatabase);
  $('#theme')?.addEventListener('change', () => applyTheme($('#theme').value));

  // Browser Portal Automation agent
  browserAgent = createBrowserAgent({
    getSettings: () => settings,
    getProfile: () => buildBrowserProfileFromPatient(),
    getAskKeys: () => askKeys,
    logEl,
    scrollLog,
    addMsg,
    setActivity,
    askApproval,
    askUser,
    onRunningChange: (on) => setBusy(on),
  });

  // Voice Receptionist
  voiceUI = initVoiceAgent({
    getSettings: () => settings,
    isRunning: () => busy,
    hasPendingApproval: () => !!pendingApproval,
    answerPendingApproval: (d) => pendingApproval?.(d),
    onVoiceTurn: (text, opts) => processReceptionMessage(text, { ...opts, speakIfVoice: false }),
    onStopTask: () => browserAgent?.requestStop(),
    onShowTab: (t) => showTab(t),
    onSetTheme: (t) => {
      settings.theme = t;
      store.set('settings', settings);
      applyTheme(t);
    },
    onEndSession: () => endCurrentSession(welcomeHTML),
  });

  // Telemetry & appearance
  applyTheme(settings.theme || 'system');
  configureTelemetry({ url: settings.dubBackendUrl, token: settings.dubBackendToken, surface: 'sidepanel' });
  startTelemetryHeartbeat('sidepanel');

  renderPatientTab();
  renderAppointmentsTab();
  updateSupervisorBadge();
  hydrateAndSubscribeBackend();
  setActivity('idle', 'Ready to assist');
}

// ======================================================================
// Persistence & Bidirectional Real-Time Backend Sync (SSE)
// ======================================================================
function persistHospital() {
  const snap = hospital.snapshot();
  store.set('hospitalState', snap);
  if (suppressSyncPush) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncToBackend(), 120);
}

function getBackendAuthConfig() {
  const base = String(settings?.dubBackendUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const token = String(settings?.dubBackendToken || '').trim();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { base, token, headers };
}

function recordSeenStaffMessages(calls = []) {
  for (const c of calls) {
    for (const m of c.transcript || []) {
      if ((m.role === 'staff' || m.role === 'system') && m.ts) {
        seenRemoteMsgKeys.add(`${c.callId}:${m.id || m.ts}`);
      }
    }
  }
}

function applyServerSummary(summary, reason = 'sse') {
  if (!summary || !Array.isArray(summary.patients)) return;
  const cur = hospital.snapshot();
  const serverRev = Number(summary.revision || 0);
  const localRev = Number(cur.revision || 0);

  if (reason !== 'hydrate' && reason !== 'fullReset' && serverRev <= localRev && summary.lastModifiedBy !== 'staff') {
    return;
  }

  if (reason === 'hydrate') {
    recordSeenStaffMessages(summary.calls || []);
  }

  suppressSyncPush = true;
  const nextActivePat = reason === 'fullReset'
    ? null
    : (cur.activePatientId && summary.patients.some((p) => p.id === cur.activePatientId)
      ? cur.activePatientId
      : (cur.activePatientId || summary.activePatient?.id || null));
  const nextActiveCall = reason === 'fullReset'
    ? null
    : (cur.activeCallId && (summary.calls || []).some((c) => c.callId === cur.activeCallId)
      ? cur.activeCallId
      : (cur.activeCallId || null));

  hospital.state = {
    ...cur,
    revision: Math.max(localRev, serverRev),
    updatedAt: summary.updatedAt || Date.now(),
    lastModifiedBy: summary.lastModifiedBy || cur.lastModifiedBy,
    activePatientId: nextActivePat,
    activeCallId: nextActiveCall,
    patients: summary.patients,
    doctors: summary.doctors || cur.doctors,
    slots: summary.slots || cur.slots,
    appointments: summary.appointments || cur.appointments,
    waitlist: summary.waitlist || [],
    opdQueue: summary.opdQueue || cur.opdQueue,
    calls: summary.calls || cur.calls,
    escalations: summary.escalations || cur.escalations,
    auditLog: summary.auditLog || cur.auditLog,
  };
  store.set('hospitalState', hospital.state);
  suppressSyncPush = false;

  renderPatientTab();
  renderAppointmentsTab();
  updateSupervisorBadge();

  // Check for live human staff takeover updates or new direct staff messages
  if (reason !== 'hydrate') {
    const activePatId = hospital.state.activePatientId;
    const matchCalls = (summary.calls || []).filter((c) =>
      (hospital.state.activeCallId && c.callId === hospital.state.activeCallId) ||
      (activePatId && c.patientId === activePatId && !c.endedAt)
    );
    for (const c of matchCalls) {
      for (const m of c.transcript || []) {
        if ((m.role !== 'staff' && m.role !== 'system') || !m.ts) continue;
        const key = `${c.callId}:${m.id || m.ts}`;
        if (seenRemoteMsgKeys.has(key)) continue;
        seenRemoteMsgKeys.add(key);
        if (m.role === 'staff') {
          const isMicEcho = String(m.text || '').startsWith('🎤 ');
          const lastAudioAt = recentAudioBubbleAtByCall.get(c.callId) || 0;
          if (!(isMicEcho && Date.now() - lastAudioAt < 4500)) {
            addMsg('staff', m.text, `${m.staffName || 'Hospital Staff'} · Staff`);
            chatHistory.push({ role: 'assistant', text: m.text });
            if (voiceUI?.isActive() && !isMicEcho) voiceUI.speak(m.text);
          }
        } else if (m.role === 'system' && summary.lastModifiedBy === 'staff') {
          addMsg('system', m.text);
        }
      }
      if (c.callId === hospital.state.activeCallId) {
        if (c.voiceCallActive) {
          setActivity('warn', `Live Voice Call: ${c.takenOverBy || 'Hospital Staff'}`);
        } else if (c.humanTakeover) {
          setActivity('warn', `Staff active: ${c.takenOverBy || 'Hospital Staff'}`);
        } else if (!busy && (reason === 'staff:takeoverChanged' || reason === 'staff:voiceCallChanged')) {
          setActivity('done', 'Returned to AI Receptionist');
        }
      }
    }
    if (reason === 'staff:appointmentBooked' || reason === 'staff:appointmentUpdated') {
      setActivity('done', 'Updated by Staff Desk');
    } else if (reason === 'staff:patientUpdated' || reason === 'staff:patientCreated') {
      setActivity('done', 'Patient synced from Staff Desk');
    }
  }
}

async function syncToBackend({ immediate = false } = {}) {
  const { base, headers } = getBackendAuthConfig();
  try {
    const r = await fetch(`${base}/api/hospital/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ state: hospital.snapshot(), immediate }),
    });
    if (r.ok) {
      const d = await r.json();
      if (d?.summary && Number(d.summary.revision) > Number(hospital.snapshot().revision || 0)) {
        applyServerSummary(d.summary, 'sync-ack');
      }
    }
  } catch { /* backend offline — local hospital engine still runs seamlessly */ }
}

async function hydrateAndSubscribeBackend() {
  const { base, token, headers } = getBackendAuthConfig();
  try {
    const r = await fetch(`${base}/api/hospital/state`, { headers });
    if (r.ok) {
      const sum = await r.json();
      const localRev = Number(hospital.snapshot().revision || 0);
      if (sum?.lastModifiedBy === 'staff' || Number(sum?.revision || 0) > localRev) {
        applyServerSummary(sum, 'hydrate');
      } else {
        recordSeenStaffMessages(sum?.calls || []);
        await syncToBackend({ immediate: true });
      }
    }
  } catch {
    setTimeout(() => syncToBackend({ immediate: true }), 800);
  }
  connectBackendSSE(base, token);
}

function connectBackendSSE(base, token) {
  if (serverEventSource) {
    try { serverEventSource.close(); } catch {}
    serverEventSource = null;
  }
  clearTimeout(sseReconnectTimer);
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  try {
    const es = new EventSource(`${base}/api/hospital/stream${qs}`);
    serverEventSource = es;
    es.addEventListener('hospital', (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (data?.summary) applyServerSummary(data.summary, data.reason || 'sse');
      } catch {}
    });
    es.addEventListener('hospital_audio', (ev) => {
      try {
        const payload = JSON.parse(ev.data || '{}');
        if (payload?.role !== 'staff' || !String(payload.audioDataUrl || '').startsWith('data:audio/')) return;
        if (payload.id && seenRemoteAudioIds.has(payload.id)) return;
        if (payload.id) seenRemoteAudioIds.add(payload.id);
        const curCallId = hospital.state.activeCallId;
        const activePatId = hospital.state.activePatientId;
        const matchesActive = (curCallId && payload.callId === curCallId) ||
          (activePatId && (hospital.state.calls || []).some((c) => c.callId === payload.callId && c.patientId === activePatId && !c.endedAt));
        if (!matchesActive) return;
        recentAudioBubbleAtByCall.set(payload.callId, Date.now());
        addStaffVoiceBubble(payload);
        if (payload.transcript) chatHistory.push({ role: 'assistant', text: payload.transcript });
        setActivity('warn', `Live Voice: ${payload.staffName || 'Hospital Staff'}`);
      } catch {}
    });
    es.onerror = () => {
      try { es.close(); } catch {}
      serverEventSource = null;
      sseReconnectTimer = setTimeout(() => {
        const cfg = getBackendAuthConfig();
        connectBackendSSE(cfg.base, cfg.token);
      }, 6000);
    };
  } catch { /* EventSource unsupported or offline */ }
}

function buildBrowserProfileFromPatient() {
  const p = hospital.getActivePatient();
  if (!p || p.fullName === 'Guest Caller') return {};
  const parts = String(p.fullName || '').trim().split(/\s+/);
  return {
    fullName: p.fullName,
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' '),
    email: p.email || '',
    phone: p.phone || '',
    gender: p.gender || '',
    age: p.age ? String(p.age) : '',
    custom: {
      patientId: p.id,
      chiefComplaint: p.preVisitIntake?.chiefComplaint || '',
      insurance: p.preVisitIntake?.insuranceProvider || '',
    },
  };
}

// ======================================================================
// UI Helpers & Navigation
// ======================================================================
function showTab(name) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
  if (name === 'patient') renderPatientTab();
  if (name === 'appointments') renderAppointmentsTab();
}

function applyTheme(t) {
  const theme = ['light', 'dark', 'system'].includes(t) ? t : 'system';
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('wp-theme', theme);
    localStorage.setItem('wp-theme-default-v2', '1');
  } catch {}
  const sel = $('#theme');
  if (sel && sel.value !== theme) sel.value = theme;
}

let actTimer = null;
function setActivity(kind, text) {
  const el = $('#activity');
  if (!el) return;
  clearTimeout(actTimer);
  el.dataset.kind = kind;
  $('#activityText').textContent = text;
  if (kind === 'done' || kind === 'warn') {
    actTimer = setTimeout(() => { if (!busy) setActivity('idle', 'Ready to assist'); }, 6000);
  }
}

function setBusy(on) {
  busy = on;
  const runBtn = $('#run');
  const stopBtn = $('#stop');
  if (runBtn) runBtn.hidden = on;
  if (stopBtn) stopBtn.hidden = !on;
  document.body.classList.toggle('running', on);
}

function autoGrow() {
  const t = $('#task');
  const ph = $('#taskPh');
  if (!t) return;
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 132) + 'px';
  if (ph) ph.classList.toggle('hidden', t.value.length > 0);
}

function logEl() {
  $('#welcome')?.remove();
  return $('#log');
}
function scrollLog() {
  const l = $('#log');
  if (l) l.scrollTop = l.scrollHeight;
}
function addMsg(role, text, badge = '') {
  const d = document.createElement('div');
  d.className = 'msg ' + role;
  d.innerHTML = esc(text) + (badge ? `<span class="lang-chip">${esc(badge)}</span>` : '');
  logEl().appendChild(d);
  scrollLog();
  return d;
}

function addHospitalToolCard(toolRun) {
  if (!toolRun?.result) return;
  const { name, result } = toolRun;
  if (name === 'escalate_to_staff' && result.ticket) {
    const t = result.ticket;
    const card = document.createElement('div');
    card.className = 'emergency-card';
    card.innerHTML = `
      <div class="em-ttl">${t.urgency === 'emergency' ? 'EMERGENCY RED-FLAG ESCALATION' : 'STAFF HANDOFF CREATED'} · ${esc(t.id)}</div>
      <div class="em-body">${esc(t.reason)}<br/>Assigned: <strong>${esc(t.assignedTo)}</strong></div>
      <div class="em-meta">Call 108 / 112 or proceed to Emergency Gate 1 · Synced to Staff Desk</div>`;
    logEl().appendChild(card);
    scrollLog();
    return;
  }
  const showTools = ['register_patient', 'lookup_patient', 'update_patient_details', 'save_previsit_intake', 'book_appointment', 'reschedule_appointment', 'cancel_appointment', 'check_in_appointment', 'pay_bill', 'schedule_reminder', 'log_post_visit_followup'];
  if (!showTools.includes(name)) return;
  const card = document.createElement('div');
  card.className = 'hospital-card';
  card.innerHTML = `
    <div class="hc-head"><span>Hospital Desk Action · ${esc(name.replace(/_/g, ' '))}</span><span>${result.ok === false ? 'Action Needed' : 'Synced'}</span></div>
    <div class="hc-body">${esc(result.summary || result.error || 'Updated')}</div>`;
  logEl().appendChild(card);
  scrollLog();
}

function updateSupervisorBadge() {
  const open = (hospital?.snapshot()?.escalations || []).filter((e) => e.status === 'Open').length;
  const dot = $('#supAlertDot');
  if (dot) dot.hidden = open === 0;
}

function openSupervisorDashboard() {
  const base = String(settings?.dubBackendUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  fetch(`${base}/api/health`).then((r) => {
    const url = r.ok ? `${base}/supervisor/` : chrome.runtime.getURL('sidepanel/supervisor.html');
    chrome.tabs?.create?.({ url });
  }).catch(() => {
    chrome.tabs?.create?.({ url: chrome.runtime.getURL('sidepanel/supervisor.html') });
  });
}

function openHospitalPortal() {
  const base = String(settings?.dubBackendUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  chrome.tabs?.create?.({ url: `${base}/portal/` });
}

function openInsightsDashboard() {
  chrome.tabs?.create?.({ url: chrome.runtime.getURL('sidepanel/insights.html') });
}

// ======================================================================
// Reception Conversation Flow
// ======================================================================
async function submitReceptionInput() {
  const taskEl = $('#task');
  const text = taskEl?.value.trim();
  if (!text || busy) return;
  taskEl.value = '';
  autoGrow();
  await processReceptionMessage(text, { speakIfVoice: voiceUI?.isActive() });
}

async function processReceptionMessage(userText, { interrupted = false, speakIfVoice = false } = {}) {
  const text = String(userText || '').trim();
  if (!text) return '';

  addMsg('user', text);
  chatHistory.push({ role: 'user', text });

  // If a human staff member has taken over this active call, route patient message directly to Staff Desk without AI interruption
  const liveCall = hospital.getActiveCall();
  if (liveCall?.humanTakeover) {
    hospital.recordTurn({ userText: text, assistantText: '', language: settings?.voiceLanguage || 'hinglish' });
    addMsg('system', `Delivered to ${liveCall.takenOverBy || 'Hospital Staff'} — waiting for staff reply`);
    setActivity('warn', `Staff active: ${liveCall.takenOverBy || 'Hospital Staff'}`);
    await syncToBackend({ immediate: true });
    return '';
  }

  setBusy(true);
  setActivity('busy', 'Checking hospital desk');
  const t0 = performance.now();

  try {
    const res = await handleReceptionistTurn({
      userText: text,
      engine: hospital,
      settings,
      history: chatHistory,
      interrupted,
      onNotice: (msg) => setActivity('busy', msg),
    });

    for (const tr of res.toolsRan || []) addHospitalToolCard(tr);
    chatHistory.push({ role: 'assistant', text: res.spokenReply });
    addMsg('assistant', res.spokenReply, res.language === 'hinglish' ? 'Hinglish' : res.language === 'hindi' ? 'Hindi' : '');

    // Push escalations / human handoffs immediately so Staff Desk alerts pop without waiting for TTS audio
    const didEscalate = res.intent === 'human_handoff' || res.intent === 'emergency_escalation'
      || (res.toolsRan || []).some((t) => t.name === 'escalate_to_staff');
    if (didEscalate) {
      syncToBackend({ immediate: true });
    }

    recordTelemetry({
      kind: 'task',
      feature: voiceUI?.isActive() ? 'voice' : 'agent',
      action: `reception.${res.intent || 'turn'}`,
      provider: anyAIKey(settings) ? providerOf(settings) : 'browser',
      model: anyAIKey(settings) ? activeModel(settings) : 'deterministic',
      status: res.safety?.emergency?.isEmergency ? 'blocked' : 'ok',
      latencyMs: performance.now() - t0,
      host: 'webpilot-hospital',
      meta: { language: res.language },
    });

    if (speakIfVoice && voiceUI?.isActive()) {
      await voiceUI.speak(res.spokenReply);
    }

    if (res.browserTask) {
      addMsg('system', `Automating hospital portal tab: "${res.browserTask}"`);
      await browserAgent.runTask(res.browserTask, settings.mode || 'full');
    }

    setActivity(res.safety?.emergency?.isEmergency ? 'warn' : 'done',
      res.safety?.emergency?.isEmergency ? 'Emergency escalated to Staff Desk' : 'Ready to assist');

    return res.spokenReply;
  } catch (e) {
    addMsg('error', `Reception error: ${e.message}`);
    setActivity('warn', 'Error handling request');
    return 'Maaf kijiye, ek technical error aaya hai. Kya aap dubara bol sakti hain?';
  } finally {
    setBusy(false);
    persistHospital();
  }
}

function showVisitSummaryCard() {
  const p = hospital.getActivePatient();
  const call = hospital.getActiveCall();
  const apts = p ? hospital.snapshot().appointments.filter((a) => a.patientId === p.id && a.status !== 'Cancelled') : [];
  const card = document.createElement('div');
  card.className = 'hospital-card';
  card.innerHTML = `
    <div class="hc-head"><span>Visit Summary</span><span>${esc(p?.id || 'New Session')}</span></div>
    <div class="hc-body">
      <strong>Patient:</strong> ${esc(p?.fullName || 'Guest Caller')}${p?.age ? ` (${p.age} yrs${p.gender ? ', ' + p.gender : ''})` : ''}<br/>
      <strong>Stage:</strong> ${esc(JOURNEY_STAGES.find((s) => s.key === p?.journeyStage)?.label || 'Registration')}<br/>
      <strong>Intake:</strong> ${esc(p?.preVisitIntake?.chiefComplaint || 'Not captured yet')}<br/>
      <strong>Upcoming Visit:</strong> ${apts[0] ? `${esc(apts[0].doctorName)} · ${esc(apts[0].date)} ${esc(apts[0].time)} (Token ${esc(apts[0].tokenNumber)})` : 'None booked yet'}<br/>
      <strong>Call Turns:</strong> ${call?.turnCount || 0} · <strong>Urgency:</strong> ${esc((call?.urgency || 'routine').toUpperCase())}
    </div>`;
  logEl().appendChild(card);
  scrollLog();
}

function endCurrentSession(welcomeHTML) {
  const call = hospital.endActiveCall('Session ended from Reception');
  if (voiceUI?.isActive()) voiceUI.stop();
  chatHistory = [];
  showTab('reception');
  const log = $('#log');
  if (log && welcomeHTML) {
    log.innerHTML = welcomeHTML;
  }
  setActivity('done', call ? `Session ${call.callId} saved` : 'Ready to assist');
}

function startFreshCallerSession() {
  hospital.startNewCall({ resetPatient: true });
  chatHistory = [];
  const log = $('#log');
  if (log) {
    // Reload clean welcome view by refreshing page state or clearing dynamic messages
    $$('#log > :not(#welcome)').forEach((el) => el.remove());
  }
  renderPatientTab();
  renderAppointmentsTab();
  setActivity('idle', 'New caller session ready');
  if (voiceUI?.isActive()) {
    voiceUI.speak('Namaste! Welcome to WebPilot Hospital, main aapki kya madad kar sakti hoon?');
  }
}

// ======================================================================
// Tab 2: Patient Dashboard & Services
// ======================================================================
function renderPatientTab() {
  const p = hospital.getActivePatient();
  const isGuest = !p || p.fullName === 'Guest Caller';

  $('#patName').textContent = p?.fullName || 'Guest Caller (Identify in Reception)';
  $('#patIdBadge').textContent = p?.id ? `Patient ID: ${p.id}` : 'Patient ID: Pending';
  const verEl = $('#patVerifyBadge');
  if (verEl) {
    verEl.textContent = p?.verified ? 'Verified' : 'Unverified';
    verEl.classList.toggle('unverified', !p?.verified);
  }
  $('#patAge').textContent = p?.age ? `${p.age} yrs` : '—';
  $('#patGender').textContent = p?.gender || '—';
  $('#patLang').textContent = p?.preferredLanguage || settings?.voiceLanguage || 'Hinglish';
  $('#patPhone').textContent = p?.phone || '—';

  // Render 7-stage My Hospital Journey stepper
  const stageKey = p?.journeyStage || 'registration';
  const activeIdx = STAGE_INDEX[stageKey] || 1;
  const callUrg = hospital.getActiveCall()?.urgency;
  const pill = $('#journeyStatusPill');
  if (pill) {
    pill.textContent = callUrg === 'emergency' ? 'Escalated' : isGuest ? 'Awaiting Details' : activeIdx >= 7 ? 'Completed' : 'In Progress';
    pill.className = `journey-pill ${callUrg === 'emergency' ? 'escalated' : activeIdx >= 7 ? 'done' : ''}`;
  }
  const track = $('#journeyStepper');
  if (track) {
    track.innerHTML = JOURNEY_STAGES.map((st) => {
      const cls = st.order < activeIdx ? 'done' : st.order === activeIdx ? 'current' : '';
      return `<div class="j-step ${cls}"><div class="j-node">${st.order < activeIdx ? '✓' : ''}</div><span class="j-lbl">${esc(st.label)}</span></div>`;
    }).join('');
  }
}

function openPatientDrawer(mode) {
  const drawer = $('#patientDrawer');
  if (!drawer) return;
  const p = hospital.getActivePatient();
  const closeBtn = '<button class="small" id="closePatDrawer" type="button">Close</button>';

  if (mode === 'edit' || mode === 'registration') {
    const patientsList = hospital.snapshot().patients;
    drawer.innerHTML = `
      <div class="drawer-head"><h4>${mode === 'edit' ? 'Edit or Switch Patient' : 'Patient Registration'}</h4>${closeBtn}</div>
      <label class="field"><span>Quick Load Existing Patient Record</span>
        <select id="switchPatSel">
          <option value="">— New / Guest Caller —</option>
          ${patientsList.map((x) => `<option value="${esc(x.id)}" ${p?.id === x.id ? 'selected' : ''}>${esc(x.id)} · ${esc(x.fullName)} (${x.age || '?'}y, ${x.phone || 'no phone'})</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>Full Name</span><input id="dPatName" type="text" value="${esc(p?.fullName === 'Guest Caller' ? '' : p?.fullName || '')}" placeholder="e.g. Hardik Sharma" /></label>
      <div class="row" style="margin-top:0">
        <label class="field" style="flex:1"><span>Age</span><input id="dPatAge" type="number" value="${esc(p?.age || '')}" placeholder="24" /></label>
        <label class="field" style="flex:1"><span>Gender</span>
          <select id="dPatGender">
            <option value="">Select</option>
            <option ${p?.gender === 'Male' ? 'selected' : ''}>Male</option>
            <option ${p?.gender === 'Female' ? 'selected' : ''}>Female</option>
            <option ${p?.gender === 'Other' ? 'selected' : ''}>Other</option>
          </select>
        </label>
      </div>
      <div class="row" style="margin-top:0">
        <label class="field" style="flex:1"><span>Phone</span><input id="dPatPhone" type="tel" value="${esc(p?.phone || '')}" placeholder="+91 98765 43210" /></label>
        <label class="field" style="flex:1"><span>Language</span>
          <select id="dPatLang">
            <option ${p?.preferredLanguage === 'Hinglish' ? 'selected' : ''}>Hinglish</option>
            <option ${p?.preferredLanguage === 'English' ? 'selected' : ''}>English</option>
            <option ${p?.preferredLanguage === 'Hindi' ? 'selected' : ''}>Hindi</option>
          </select>
        </label>
      </div>
      <div class="row">
        <button id="savePatBtn" class="primary" type="button">Save Patient</button>
        <button id="voiceRegBtn" class="ghost" type="button">Register by Voice</button>
      </div>`;
    drawer.hidden = false;
    $('#switchPatSel').onchange = (e) => {
      hospital.setActivePatient(e.target.value || null);
      openPatientDrawer('edit');
    };
    $('#savePatBtn').onclick = () => {
      hospital.executeTool(p ? 'update_patient_details' : 'register_patient', {
        fullName: $('#dPatName').value.trim(),
        age: $('#dPatAge').value ? Number($('#dPatAge').value) : undefined,
        gender: $('#dPatGender').value,
        phone: $('#dPatPhone').value.trim(),
        preferredLanguage: $('#dPatLang').value,
      });
      drawer.hidden = true;
    };
    $('#voiceRegBtn').onclick = () => { drawer.hidden = true; showTab('reception'); voiceUI?.start({ greet: true }); };
  } else if (mode === 'intake') {
    const iv = p?.preVisitIntake || {};
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Pre-Visit Intake</h4>${closeBtn}</div>
      <label class="field"><span>Chief Complaint / Reason for Visit</span><input id="dInComp" type="text" value="${esc(iv.chiefComplaint || '')}" placeholder="e.g. Fever since 2 days" /></label>
      <label class="field"><span>Duration</span><input id="dInDur" type="text" value="${esc(iv.symptomDuration || '')}" placeholder="e.g. 2 days" /></label>
      <label class="field"><span>Known Allergies</span><input id="dInAllergy" type="text" value="${esc(iv.allergies || '')}" placeholder="None / Penicillin..." /></label>
      <label class="field"><span>Current Medications</span><input id="dInMeds" type="text" value="${esc(iv.currentMedications || '')}" placeholder="None" /></label>
      <label class="field"><span>Insurance / TPA</span><input id="dInIns" type="text" value="${esc(iv.insuranceProvider || '')}" placeholder="Star Health / Self-pay" /></label>
      <div class="row"><button id="saveIntakeBtn" class="primary" type="button">Save Intake</button></div>`;
    drawer.hidden = false;
    $('#saveIntakeBtn').onclick = () => {
      hospital.executeTool('save_previsit_intake', {
        chiefComplaint: $('#dInComp').value.trim(),
        symptomDuration: $('#dInDur').value.trim(),
        allergies: $('#dInAllergy').value.trim(),
        currentMedications: $('#dInMeds').value.trim(),
        insuranceProvider: $('#dInIns').value.trim(),
      });
      drawer.hidden = true;
    };
  } else if (mode === 'reports') {
    const reps = p?.reports || [];
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Reports &amp; Lab Results</h4>${closeBtn}</div>
      ${reps.length ? reps.map((r) => `<div class="hospital-card" style="margin-bottom:7px"><div class="hc-head"><span>${esc(r.testName)}</span><span>${esc(r.status)}</span></div><div class="hc-body">${esc(r.orderedDate)} · ${esc(r.location)}<br/>${esc(r.summary || r.eta || '')}</div></div>`).join('') : '<p class="hint">No diagnostic reports on file yet for this caller.</p>'}
      <div class="row"><button id="askRepBtn" class="small" type="button">Ask Receptionist About Reports</button></div>`;
    drawer.hidden = false;
    $('#askRepBtn').onclick = () => { drawer.hidden = true; showTab('reception'); processReceptionMessage('Check my lab reports status'); };
  } else if (mode === 'billing') {
    const bills = p?.bills || [];
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Billing &amp; Payments</h4>${closeBtn}</div>
      ${bills.length ? bills.map((b) => `
        <div class="hospital-card" style="margin-bottom:7px">
          <div class="hc-head"><span>${esc(b.id)} · ₹${b.amountInr}</span><span>${esc(b.status)}</span></div>
          <div class="hc-body">${esc(b.description)}<br/>${esc(b.insuranceNote || b.paymentMethod || '')}</div>
          ${b.status === 'Pending' ? `<div class="row"><button class="small pay-btn" data-inv="${esc(b.id)}" type="button">Pay ₹${b.amountInr} via UPI</button></div>` : ''}
        </div>`).join('') : '<p class="hint">No pending bills on file yet.</p>'}`;
    drawer.hidden = false;
    drawer.querySelectorAll('.pay-btn').forEach((b) => {
      b.onclick = () => { hospital.executeTool('pay_bill', { invoiceId: b.dataset.inv, paymentMethod: 'UPI' }); openPatientDrawer('billing'); };
    });
  } else if (mode === 'records') {
    const recs = p?.records || [];
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Medical Records</h4>${closeBtn}</div>
      ${recs.length ? recs.map((r) => `<div class="hospital-card" style="margin-bottom:7px"><div class="hc-head"><span>${esc(r.title)}</span><span>${esc(r.date)}</span></div><div class="hc-body">${esc(r.doctor)}<br/>${esc(r.summary)}</div></div>`).join('') : '<p class="hint">No past visit records yet for this patient.</p>'}`;
    drawer.hidden = false;
  } else if (mode === 'followup') {
    const fus = p?.followUps || [];
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Post-Visit Follow-Up Care</h4>${closeBtn}</div>
      ${fus.length ? fus.map((f) => `<div class="hospital-card" style="margin-bottom:7px"><div class="hc-head"><span>${esc(f.doctorName)} (${esc(f.department)})</span><span>${esc(f.status)}</span></div><div class="hc-body">Due: ${esc(f.dueDate)} · ${esc(f.note)}</div></div>`).join('') : '<p class="hint">No follow-ups scheduled yet.</p>'}
      <div class="row"><button id="schedFuBtn" class="primary" type="button">Schedule 5-Day Follow-Up</button></div>`;
    drawer.hidden = false;
    $('#schedFuBtn').onclick = () => { hospital.executeTool('log_post_visit_followup', { dueDate: 'In 5 days', doctorName: 'Dr. Ananya Sharma', department: 'General Medicine' }); openPatientDrawer('followup'); };
  } else if (mode === 'insurance') {
    const kb = HOSPITAL_KB_DOCS.find((d) => d.id === 'kb_billing_insurance');
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Insurance &amp; Documents</h4>${closeBtn}</div>
      <p class="hint">${esc(kb?.content || '')}</p>
      <p class="hint"><strong>Active TPA on file:</strong> ${esc(p?.preVisitIntake?.insuranceProvider || 'None recorded yet')}</p>`;
    drawer.hidden = false;
  } else if (mode === 'guide') {
    const kb = HOSPITAL_KB_DOCS.find((d) => d.id === 'kb_overview_directions');
    drawer.innerHTML = `
      <div class="drawer-head"><h4>WebPilot Hospital Guide</h4>${closeBtn}</div>
      <p class="hint">${esc(kb?.content || '')}</p>`;
    drawer.hidden = false;
  }

  $('#closePatDrawer')?.addEventListener('click', () => { drawer.hidden = true; });
}

// ======================================================================
// Tab 3: Appointments Dashboard
// ======================================================================
function renderAppointmentsTab() {
  const listEl = $('#appointmentsList');
  if (!listEl) return;
  const p = hospital.getActivePatient();
  const state = hospital.snapshot();
  // Show active patient's appointments if identified, otherwise show active hospital schedule preview
  const baseApts = p ? state.appointments.filter((a) => a.patientId === p.id) : state.appointments;

  const filtered = baseApts.filter((a) => {
    if (aptFilter === 'cancelled') return a.status === 'Cancelled';
    if (aptFilter === 'past') return a.status === 'Completed';
    return a.status === 'Confirmed' || a.status === 'Checked-In' || a.status === 'Pending';
  });

  if (!filtered.length) {
    listEl.innerHTML = `<div class="glass-card"><p class="hint" style="text-align:center;margin:6px 0">No ${esc(aptFilter)} appointments${p ? ` for ${esc(p.fullName)}` : ''}. Tap <strong>Book Appointment</strong> or ask Reception by voice!</p></div>`;
    return;
  }

  listEl.innerHTML = filtered.map((a) => {
    const doc = state.doctors.find((d) => d.id === a.doctorId) || {};
    const badgeCls = a.status === 'Cancelled' ? 'cancelled' : a.status === 'Checked-In' ? 'checked-in' : '';
    return `
      <div class="apt-card" data-apt-id="${esc(a.id)}">
        <div class="apt-card-top">
          <div class="doc-avatar" style="background:${esc(doc.avatarBg || '#ede9fe')}">${esc(doc.initials || 'DR')}</div>
          <div class="apt-doc-info">
            <div class="apt-doc-name">${esc(a.doctorName)}</div>
            <div class="apt-doc-dept">${esc(a.department)} · ${esc(a.patientName)} (${esc(a.tokenNumber)})</div>
            <div class="apt-hosp">${esc(a.hospitalName)}</div>
          </div>
          <span class="apt-badge ${badgeCls}">${esc(a.status)}</span>
        </div>
        <div class="apt-meta-row">
          <div>${esc(a.date)}</div>
          <div>${esc(a.time)}</div>
          <div>${esc(a.location)}</div>
        </div>
        <div class="apt-card-btns">
          <button class="apt-btn-primary" data-act="details" data-id="${esc(a.id)}" type="button">View Details</button>
          <button data-act="reschedule" data-id="${esc(a.id)}" type="button" ${a.status === 'Cancelled' ? 'disabled' : ''}>Reschedule</button>
          <button class="apt-btn-cancel" data-act="cancel" data-id="${esc(a.id)}" type="button" ${a.status === 'Cancelled' ? 'disabled' : ''}>Cancel</button>
        </div>
      </div>`;
  }).join('');

  listEl.querySelectorAll('[data-act]').forEach((b) => {
    b.addEventListener('click', () => handleAptCardAction(b.dataset.act, b.dataset.id));
  });
}

function handleAptCardAction(act, aptId) {
  const apt = hospital.snapshot().appointments.find((a) => a.id === aptId);
  if (!apt) return;
  if (act === 'details') {
    openAptDrawer('details', apt);
  } else if (act === 'reschedule') {
    openAptDrawer('reschedule', apt);
  } else if (act === 'cancel') {
    hospital.executeTool('cancel_appointment', { appointmentId: apt.id, reason: 'Cancelled from Appointments tab' });
    renderAppointmentsTab();
  }
}

function openAptDrawer(mode, apt = null) {
  const drawer = $('#aptDrawer');
  if (!drawer) return;
  const state = hospital.snapshot();
  const closeBtn = '<button class="small" id="closeAptDrawer" type="button">Close</button>';

  if (mode === 'book') {
    const p = hospital.getActivePatient();
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Book Hospital Appointment</h4>${closeBtn}</div>
      ${!p || p.fullName === 'Guest Caller' ? '<label class="field"><span>Your Name</span><input id="bPatName" type="text" placeholder="e.g. Hardik" /></label><label class="field"><span>Mobile Number</span><input id="bPatPhone" type="tel" placeholder="+91 98765 43210" /></label>' : `<p class="hint">Booking for <strong>${esc(p.fullName)}</strong> (${esc(p.id)})</p>`}
      <label class="field"><span>Select Doctor</span>
        <select id="bDocSel">${state.doctors.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} — ${esc(d.department)} (₹${d.feeInr})</option>`).join('')}</select>
      </label>
      <label class="field"><span>Available Slot</span><select id="bSlotSel"></select></label>
      <div class="row"><button id="confirmBookBtn" class="primary" type="button">Confirm Booking</button></div>`;
    drawer.hidden = false;
    const fillSlots = () => {
      const docId = $('#bDocSel').value;
      const open = state.slots.filter((s) => s.doctorId === docId && s.available).slice(0, 12);
      $('#bSlotSel').innerHTML = open.map((s) => `<option value="${esc(s.id)}">${esc(s.dateLabel)} · ${esc(s.time)}</option>`).join('') || '<option value="">No open slots</option>';
    };
    fillSlots();
    $('#bDocSel').onchange = fillSlots;
    $('#confirmBookBtn').onclick = () => {
      if (!p || p.fullName === 'Guest Caller') {
        const name = $('#bPatName')?.value.trim();
        if (!name) return;
        hospital.executeTool('register_patient', { fullName: name, phone: $('#bPatPhone')?.value.trim() });
      }
      hospital.executeTool('book_appointment', { doctorId: $('#bDocSel').value, slotId: $('#bSlotSel').value });
      drawer.hidden = true;
    };
  } else if (mode === 'doctors') {
    drawer.innerHTML = `
      <div class="drawer-head"><h4>WebPilot Hospital Specialists</h4>${closeBtn}</div>
      ${state.doctors.map((d) => `<div class="hospital-card" style="margin-bottom:7px"><div class="hc-head"><span>${esc(d.name)}</span><span>₹${d.feeInr}</span></div><div class="hc-body">${esc(d.department)} · ${esc(d.location)}<br/>Languages: ${esc(d.languages.join(', '))}</div></div>`).join('')}`;
    drawer.hidden = false;
  } else if (mode === 'reschedule') {
    const target = apt || state.appointments.find((a) => a.status === 'Confirmed');
    if (!target) {
      drawer.innerHTML = `<div class="drawer-head"><h4>Reschedule</h4>${closeBtn}</div><p class="hint">No active confirmed appointment found to reschedule.</p>`;
      drawer.hidden = false;
    } else {
      const open = state.slots.filter((s) => s.doctorId === target.doctorId && s.available && s.id !== target.slotId).slice(0, 10);
      drawer.innerHTML = `
        <div class="drawer-head"><h4>Reschedule ${esc(target.doctorName)}</h4>${closeBtn}</div>
        <p class="hint">Current: ${esc(target.date)} at ${esc(target.time)}</p>
        <label class="field"><span>Select New Slot</span><select id="rSlotSel">${open.map((s) => `<option value="${esc(s.id)}">${esc(s.dateLabel)} · ${esc(s.time)}</option>`).join('')}</select></label>
        <div class="row"><button id="confirmReschedBtn" class="primary" type="button">Confirm Reschedule</button></div>`;
      drawer.hidden = false;
      $('#confirmReschedBtn').onclick = () => {
        hospital.executeTool('reschedule_appointment', { appointmentId: target.id, newSlotId: $('#rSlotSel').value });
        drawer.hidden = true;
      };
    }
  } else if (mode === 'cancel') {
    const target = state.appointments.find((a) => a.status === 'Confirmed');
    if (target) {
      hospital.executeTool('cancel_appointment', { appointmentId: target.id, reason: 'Cancelled via Quick Action' });
    }
    drawer.innerHTML = `<div class="drawer-head"><h4>Cancellation</h4>${closeBtn}</div><p class="hint">${target ? `Cancelled ${esc(target.id)} (${esc(target.doctorName)}). Slot released to waitlist.` : 'No confirmed appointments to cancel.'}</p>`;
    drawer.hidden = false;
  } else if (mode === 'details' && apt) {
    drawer.innerHTML = `
      <div class="drawer-head"><h4>${esc(apt.doctorName)} · ${esc(apt.id)}</h4>${closeBtn}</div>
      <div class="hc-body" style="font-size:12px;line-height:1.5">
        <strong>Patient:</strong> ${esc(apt.patientName)} (${esc(apt.patientId)})<br/>
        <strong>Slot:</strong> ${esc(apt.date)} at ${esc(apt.time)} · <strong>Token:</strong> ${esc(apt.tokenNumber)}<br/>
        <strong>Location:</strong> ${esc(apt.location)}<br/>
        <strong>Preparation:</strong><ul class="bullets" style="margin-top:4px">${(apt.prepChecklist || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="row">
        <button id="checkInAptBtn" class="primary" type="button" ${apt.status === 'Checked-In' ? 'disabled' : ''}>Check In Now</button>
        <button id="remAptBtn" class="ghost" type="button">Send Reminder</button>
      </div>`;
    drawer.hidden = false;
    $('#checkInAptBtn').onclick = () => { hospital.executeTool('check_in_appointment', { appointmentId: apt.id }); drawer.hidden = true; };
    $('#remAptBtn').onclick = () => { hospital.executeTool('schedule_reminder', { appointmentId: apt.id }); drawer.hidden = true; };
  } else if (mode === 'queue') {
    const q = state.opdQueue;
    drawer.innerHTML = `
      <div class="drawer-head"><h4>Live OPD Queue Status</h4>${closeBtn}</div>
      ${Object.entries(q).map(([dept, info]) => `<div class="hospital-card" style="margin-bottom:6px"><div class="hc-head"><span>${esc(dept)}</span><span>Token ${esc(info.currentToken)}</span></div><div class="hc-body">${esc(info.activeDoctor)} · ${esc(info.room)} · ~${info.avgWaitMin} min wait (${info.waitingCount} waiting)</div></div>`).join('')}`;
    drawer.hidden = false;
  } else if (mode === 'prep') {
    const kb = HOSPITAL_KB_DOCS.filter((d) => d.category === 'preparation');
    drawer.innerHTML = `<div class="drawer-head"><h4>Visit &amp; Test Preparation</h4>${closeBtn}</div>${kb.map((d) => `<p class="hint"><strong>${esc(d.title)}:</strong> ${esc(d.content)}</p>`).join('')}`;
    drawer.hidden = false;
  } else if (mode === 'directions') {
    const kb = HOSPITAL_KB_DOCS.find((d) => d.id === 'kb_overview_directions');
    drawer.innerHTML = `<div class="drawer-head"><h4>Hospital Directions &amp; Map</h4>${closeBtn}</div><p class="hint">${esc(kb?.content || '')}</p>`;
    drawer.hidden = false;
  } else if (mode === 'reminders') {
    const p = hospital.getActivePatient();
    if (p) hospital.executeTool('schedule_reminder', {});
    const rems = p?.reminders || [];
    drawer.innerHTML = `<div class="drawer-head"><h4>Appointment Reminders</h4>${closeBtn}</div>${rems.length ? rems.map((r) => `<p class="hint">• <strong>${esc(r.channel)}:</strong> ${esc(r.message)} (${esc(r.status)})</p>`).join('') : '<p class="hint">Identify a patient first to manage personalized reminders.</p>'}`;
    drawer.hidden = false;
  }

  $('#closeAptDrawer')?.addEventListener('click', () => { drawer.hidden = true; });
}

// ======================================================================
// Tab 4: Settings (4 API Key Boxes + Voice + Server + Theme)
// ======================================================================
function renderSettings() {
  if (!settings) return;
  const k = settings.keys || {};
  if ($('#keyElevenLabs')) $('#keyElevenLabs').value = k.elevenlabs || settings.elevenLabsKey || '';
  if ($('#keyGroq')) $('#keyGroq').value = k.groq || '';
  if ($('#keyGemini')) $('#keyGemini').value = k.gemini || '';
  if ($('#keyOpenRouter')) $('#keyOpenRouter').value = k.openrouter || '';

  if ($('#provider')) $('#provider').value = providerOf(settings);
  if ($('#model')) $('#model').value = settings.models?.[providerOf(settings)] || '';
  if ($('#voicePreset')) $('#voicePreset').value = settings.elevenLabsVoiceId || 'zELrJnEGQSGWhiTNcUKq';
  if ($('#voiceLanguage')) $('#voiceLanguage').value = settings.voiceLanguage || 'hinglish';
  if ($('#voiceBargeIn')) $('#voiceBargeIn').checked = settings.voiceBargeIn !== false;
  if ($('#voiceAutoSpeak')) $('#voiceAutoSpeak').checked = settings.voiceAutoSpeak !== false;
  if ($('#dubBackendUrl')) $('#dubBackendUrl').value = settings.dubBackendUrl || 'http://127.0.0.1:8787';
  if ($('#dubBackendToken')) $('#dubBackendToken').value = settings.dubBackendToken || '';
  if ($('#theme')) $('#theme').value = settings.theme || 'system';
  if ($('#defaultMode')) $('#defaultMode').value = settings.mode || 'full';
  if ($('#realInput')) $('#realInput').checked = settings.realInput !== false;
  if ($('#vision')) $('#vision').checked = settings.vision !== false;
}

function readSettingsForm() {
  const next = structuredClone(settings);
  next.keys = {
    elevenlabs: ($('#keyElevenLabs')?.value || '').trim(),
    groq: ($('#keyGroq')?.value || '').trim(),
    gemini: ($('#keyGemini')?.value || '').trim(),
    openrouter: ($('#keyOpenRouter')?.value || '').trim(),
  };
  next.elevenLabsKey = next.keys.elevenlabs;
  next.provider = $('#provider')?.value || 'groq';
  next.models = { ...(next.models || {}), [next.provider]: ($('#model')?.value || '').trim() };
  next.elevenLabsVoiceId = $('#voicePreset')?.value || 'zELrJnEGQSGWhiTNcUKq';
  next.voiceLanguage = $('#voiceLanguage')?.value || 'hinglish';
  next.voiceBargeIn = $('#voiceBargeIn')?.checked !== false;
  next.voiceAutoSpeak = $('#voiceAutoSpeak')?.checked !== false;
  next.dubBackendUrl = ($('#dubBackendUrl')?.value || '').trim() || 'http://127.0.0.1:8787';
  next.dubBackendToken = ($('#dubBackendToken')?.value || '').trim();
  next.theme = $('#theme')?.value || 'system';
  next.mode = $('#defaultMode')?.value || 'full';
  next.realInput = $('#realInput')?.checked !== false;
  next.vision = $('#vision')?.checked !== false;
  return next;
}

async function saveSettings() {
  settings = readSettingsForm();
  resetProviderCache();
  await store.set('settings', settings);
  applyTheme(settings.theme);
  configureTelemetry({ url: settings.dubBackendUrl, token: settings.dubBackendToken });
  hydrateAndSubscribeBackend();
  voiceUI?.onSettingsUpdated();
  const el = $('#settingsSaved');
  if (el) { el.textContent = 'Saved!'; setTimeout(() => { el.textContent = ''; }, 2200); }
}

async function testKeysAction() {
  const s = readSettingsForm();
  const out = $('#testResult');
  out.style.color = '';
  out.textContent = 'Testing entered API keys…';
  const notes = [];

  // 1. Test ElevenLabs key
  if (s.keys.elevenlabs) {
    try {
      const r = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': s.keys.elevenlabs } });
      if (r.ok) {
        const sub = await r.json();
        const rem = (sub.character_limit || 0) - (sub.character_count || 0);
        notes.push(`ElevenLabs OK (${rem.toLocaleString()} chars left)`);
      } else {
        notes.push(`ElevenLabs HTTP ${r.status}`);
      }
    } catch (e) {
      notes.push(`ElevenLabs network error`);
    }
  } else {
    notes.push('ElevenLabs key empty');
  }

  // 2. Test LLM key
  if (anyAIKey(s)) {
    try {
      const used = await testAI(s);
      notes.push(`LLM OK (${used})`);
      out.style.color = 'var(--ok)';
    } catch (e) {
      notes.push(`LLM failed (${e.message})`);
      out.style.color = 'var(--danger)';
    }
  } else {
    notes.push('LLM key empty (using deterministic Hinglish fallback)');
  }

  out.textContent = notes.join(' · ');
}

async function testBackendConnection() {
  const s = readSettingsForm();
  const out = $('#backendTestResult');
  const base = s.dubBackendUrl.replace(/\/+$/, '');
  out.style.color = '';
  out.textContent = 'Checking Hospital Backend…';
  try {
    const r = await fetch(`${base}/api/hospital/state`, {
      headers: s.dubBackendToken ? { Authorization: `Bearer ${s.dubBackendToken}` } : {},
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    out.style.color = 'var(--ok)';
    out.textContent = `Connected! ${d.counts?.patients || 0} patients · ${d.counts?.upcomingAppointments || 0} upcoming visits · Supervisor live.`;
  } catch (e) {
    out.style.color = 'var(--warn)';
    out.textContent = `Server offline (${e.message}). Start with: node server/index.mjs`;
  }
}

async function resetDemoDatabase() {
  hospital.state = createInitialHospitalState();
  await store.set('hospitalState', hospital.state);
  const base = String(settings?.dubBackendUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  await fetch(`${base}/api/hospital/session/new`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(settings?.dubBackendToken ? { Authorization: `Bearer ${settings.dubBackendToken}` } : {}) },
    body: JSON.stringify({ fullReset: true }),
  }).catch(() => {});
  renderPatientTab();
  renderAppointmentsTab();
  updateSupervisorBadge();
  const out = $('#backendTestResult');
  if (out) { out.style.color = 'var(--ok)'; out.textContent = 'Reset to clean demo state (awaiting new caller).'; }
}

// ======================================================================
// Browser Agent Approval Prompts (shared with browser-agent.js)
// ======================================================================
function askApproval({ action, el, value, risk, mode }) {
  return new Promise((resolve) => {
    const card = document.createElement('div');
    card.className = 'approval' + (risk.level === 'sensitive' ? ' sensitive' : '');
    const showVal = value != null && value !== '' && action.type !== 'click';
    card.innerHTML = `
      <div class="ttl">${risk.level === 'sensitive' ? 'Approval needed' : 'Review portal step'}</div>
      <div>${esc(action.description || action.type)}</div>
      ${showVal ? `<div style="margin-top:4px">Value: <span class="val">${esc(String(value).slice(0, 200))}</span></div>` : ''}
      <div class="meta">${esc(el?.label || '')}${risk.reason ? ' · ' + esc(risk.reason) : ''}</div>
      <div class="btns">
        <button class="ok" data-d="approve">Approve</button>
        <button class="small" data-d="skip">Skip</button>
        <button class="small" data-d="stop">Stop</button>
      </div>`;
    logEl().appendChild(card);
    scrollLog();
    const finish = (d) => {
      card.classList.add('answered');
      pendingApproval = null;
      resolve(d);
    };
    card.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => finish(b.dataset.d)));
    pendingApproval = finish;
  });
}

function askUser(question) {
  return new Promise((resolve) => {
    const card = document.createElement('div');
    card.className = 'approval ask';
    card.innerHTML = `
      <div class="ttl">Your turn</div>
      <div>${esc(question)}</div>
      <textarea rows="2" placeholder="Type answer or handle on page"></textarea>
      <div class="btns">
        <button class="ok" data-d="continue">Continue</button>
        <button class="small" data-d="stop">Stop</button>
      </div>`;
    logEl().appendChild(card);
    scrollLog();
    const ta = card.querySelector('textarea');
    const finish = (d) => {
      card.classList.add('answered');
      pendingApproval = null;
      resolve({ action: d, answer: ta.value.trim() });
    };
    card.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => finish(b.dataset.d)));
    pendingApproval = finish;
  });
}

init();
