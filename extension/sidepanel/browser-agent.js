// WebPilot Health — Browser Automation Engine (extracted for modular clarity)
// Drives hospital portals and clinic web forms using real trusted CDP input, vision, and safety checks.

import { planWithAI, planHeuristic, fallbackPlan, makeTaskPlan, isPageChanging, GENERATED_PASSWORD_KEY } from './planner.js';
import { PROVIDERS, providerOf, anyAIKey, visionModelsFor } from './providers.js';
import { classify, needsApproval } from './safety.js';
import * as cdp from './input.js';
import { icon } from './icons.js';
import { detectOtpScreen, runEmailOtpFlow } from './otp.js';
import { recordTelemetry } from './telemetry.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const sameSite = (a, b) => { const x = hostOf(a), y = hostOf(b); return !!x && (x === y || x.endsWith('.' + y) || y.endsWith('.' + x)); };
const scriptable = (url) => /^(https?|file):/i.test(url || '');
const normVal = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const short = (t, n = 28) => { const v = String(t || ''); return v.length > n ? v.slice(0, n - 1) + '…' : v; };

const ICONS = {
  pending: '<span class="st"></span>',
  running: '<span class="spin"></span>',
  done: icon('check', 13),
  skipped: icon('skip', 13),
  failed: icon('x', 13),
  waiting: icon('pause', 13),
};

export function createBrowserAgent({
  getSettings,
  getProfile,
  getAskKeys,
  logEl,
  scrollLog,
  addMsg,
  setActivity,
  askApproval,
  askUser,
  onRunningChange,
}) {
  let running = false;
  let stopRequested = false;
  let realInputOn = false;
  let realInputWarned = false;
  let agentClipboard = '';
  const frameOf = new Map();
  const lastCursor = new Map();
  const SEND_TIMEOUT = { snapshot: 15000, execute: 20000, locate: 6000, options: 5000, value: 4000, marks: 4000, unmarks: 3000, href: 4000, frameOffset: 3000, stable: 6000, ping: 1500 };

  function withTimeout(promise, ms, message) {
    let t;
    return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(message)), ms); })]).finally(() => clearTimeout(t));
  }

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  async function inject(tabId) {
    try {
      await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content/content.js'] }), 8000, 'injecting timed out');
    } catch {
      try {
        await withTimeout(chrome.scripting.executeScript({ target: { tabId }, files: ['content/content.js'] }), 8000, 'the page is not responding');
      } catch (e) {
        const t = await chrome.tabs.get(tabId).catch(() => null);
        if (!t) throw new Error('The tab was closed.');
        throw new Error(`Cannot access this page (${e.message})`);
      }
    }
  }

  async function send(tabId, msg, frameId) {
    const target = msg.target || msg.action?.target || msg.near;
    const fid = frameId ?? (target && frameOf.get(target)) ?? 0;
    const once = () => withTimeout(chrome.tabs.sendMessage(tabId, msg, { frameId: fid }), SEND_TIMEOUT[msg.cmd] || 10000, `Page timeout (${msg.cmd})`);
    let r;
    try {
      r = await once();
    } catch (e) {
      if (!/receiving end|could not establish connection|no frame with id/i.test(e.message || '')) throw e;
      await inject(tabId);
      r = await once();
    }
    if (!r) throw new Error('The page did not respond.');
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }

  async function locateEl(tabId, id, text) {
    const loc = await send(tabId, { cmd: 'locate', target: id, text });
    loc.off = { x: 0, y: 0 };
    const fid = frameOf.get(id) || 0;
    if (fid) {
      const off = await send(tabId, { cmd: 'frameOffset' }, fid).catch(() => null);
      if (!off) loc.noReal = true;
      else { loc.off = off; loc.x += off.x; loc.y += off.y; }
    }
    if (loc.hidden) loc.noReal = true;
    return loc;
  }

  async function cursorMove(tabId, x, y, label) {
    try {
      await send(tabId, { cmd: 'cursor', op: 'move', x: Math.round(x), y: Math.round(y), label, from: lastCursor.get(tabId) }, 0);
      lastCursor.set(tabId, { x: Math.round(x), y: Math.round(y) });
    } catch {}
  }
  const cursorOp = (tabId, op, label) => send(tabId, { cmd: 'cursor', op, label }, 0).catch(() => {});

  async function writeWindowsClipboard(text, tabId) {
    const s = String(text ?? '');
    try { await navigator.clipboard.writeText(s); return true; } catch {}
    if (tabId) { try { return !!(await send(tabId, { cmd: 'clipboard_copy', text: s })); } catch {} }
    return false;
  }

  async function realPerform(a, value, tabId) {
    const settings = getSettings();
    try {
      if (!(await cdp.attach(tabId))) return null;
    } catch (e) {
      if (!realInputWarned) { realInputWarned = true; addMsg('system', `Real clicks unavailable (${e.message}) — using simulated input.`); }
      return null;
    }
    if (a.type === 'press' && !a.target) {
      cursorOp(tabId, 'tag', `Press ${a.key || 'Enter'}`);
      await cdp.press(tabId, a.key || 'Enter');
      return { detail: `pressed ${a.key || 'Enter'}` };
    }
    const verb = { click: 'Clicking', fill: 'Typing', paste: 'Pasting', check: 'Checking', uncheck: 'Unchecking', press: 'Pressing ' + (a.key || 'Enter') }[a.type];
    const loc = await locateEl(tabId, a.target, verb);
    if (loc.noReal || loc.covered) return null;

    switch (a.type) {
      case 'click':
        await cursorMove(tabId, loc.x, loc.y, `Click “${short(loc.label)}”`);
        cursorOp(tabId, 'click');
        await cdp.click(tabId, loc.x, loc.y);
        return { detail: `clicked “${loc.label}”` };
      case 'check':
      case 'uncheck': {
        const want = a.type === 'check';
        if (loc.checked === want) return { detail: `already ${want ? 'checked' : 'unchecked'}` };
        await cursorMove(tabId, loc.x, loc.y, want ? 'Check' : 'Uncheck');
        cursorOp(tabId, 'click');
        await cdp.click(tabId, loc.x, loc.y);
        return { detail: `${want ? 'checked' : 'unchecked'}` };
      }
      case 'paste':
      case 'fill': {
        if (loc.isSelect || !loc.editable || ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range', 'file'].includes(loc.type)) return null;
        if (loc.blocked) throw new Error('WebPilot Health never types card or sensitive ID numbers.');
        const valStr = String(value ?? '');
        await cursorMove(tabId, loc.x, loc.y, `Typing in “${short(loc.label)}”`);
        cursorOp(tabId, 'click');
        await cdp.click(tabId, loc.x, loc.y);
        if (loc.readOnly) return null;
        await sleep(50);
        await cdp.selectAll(tabId);
        await cdp.press(tabId, 'Backspace');
        if (valStr) await cdp.typeText(tabId, valStr);
        cursorOp(tabId, 'tag', '');
        await sleep(120);
        const now = await send(tabId, { cmd: 'value', target: a.target }).catch(() => null);
        if (now != null && !String(now).trim() && valStr) return null;
        return { detail: `typed into “${loc.label}”` };
      }
      case 'press':
        await cursorMove(tabId, loc.x, loc.y, `Press ${a.key || 'Enter'}`);
        if (!loc.focused) { cursorOp(tabId, 'click'); await cdp.click(tabId, loc.x, loc.y); }
        await cdp.press(tabId, a.key || 'Enter');
        return { detail: `pressed ${a.key || 'Enter'}` };
      default:
        return null;
    }
  }

  async function captureScreen(tabId, snap) {
    const tab = await chrome.tabs.get(tabId);
    const ids = snap.elements.filter((e) => !e.offscreen && e.kind !== 'code-editor').slice(0, 90).map((e) => e.id);
    const byFrame = new Map();
    for (const id of ids) { const f = frameOf.get(id) || 0; if (!byFrame.has(f)) byFrame.set(f, []); byFrame.get(f).push(id); }
    await Promise.all([...byFrame].map(([f, list]) => send(tabId, { cmd: 'marks', ids: list }, f).catch(() => {})));
    await sleep(50);
    let shot;
    try { shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 }); }
    finally { await Promise.all([...byFrame.keys()].map((f) => send(tabId, { cmd: 'unmarks' }, f).catch(() => {}))); }
    const bmp = await createImageBitmap(await (await fetch(shot)).blob());
    const scale = Math.min(1, 1280 / bmp.width);
    const canvas = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
  }

  async function snapshotTab(tabId) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) throw new Error('The tab was closed.');
    const blank = (text) => ({ url: t.url || '', title: t.title || '', headings: [], elements: [], errors: [], popupText: '', scroll: { atTop: true }, text });
    if (!scriptable(t.url)) return blank('(Browser system page — navigate to a hospital portal URL first.)');
    await inject(tabId);
    frameOf.clear();
    const snap = await send(tabId, { cmd: 'snapshot' }, 0);
    for (const e of snap.elements) frameOf.set(e.id, 0);
    return snap;
  }

  async function settle(tabId) {
    await sleep(200);
    for (let i = 0; i < 80; i++) {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (!t || t.status === 'complete') break;
      await sleep(100);
    }
    await sleep(160);
  }

  async function perform(a, value, tabId, runtime = {}) {
    const settings = getSettings();
    switch (a.type) {
      case 'navigate': await chrome.tabs.update(tabId, { url: a.url }); return { detail: 'opened page' };
      case 'back': await chrome.tabs.goBack(tabId); return { detail: 'went back' };
      case 'wait': await sleep((a.seconds || 2) * 1000); return { detail: `waited ${a.seconds || 2}s` };
      case 'open_tab': {
        const created = await chrome.tabs.create({ url: a.url || 'about:blank', active: true });
        return { detail: `opened tab`, newTabId: created.id };
      }
      case 'fetch_email_otp': {
        const res = await runEmailOtpFlow({
          tabId, instruction: runtime.instruction || '', profile: runtime.profile || {},
          steps: runtime.steps || [], originSnap: runtime.snap || null, inject, send, snapshotTab,
          perform: (act, val, tid) => perform(act, val, tid, runtime), addMsg, setActivity,
          setClipboard: (v) => { agentClipboard = String(v || ''); }, writeClipboard: writeWindowsClipboard,
          stopCheck: () => stopRequested,
        });
        if (!res.ok) throw new Error(res.reason || 'Could not retrieve email OTP.');
        return { detail: `OTP (${res.otp})`, newTabId: res.originTabId };
      }
      default: {
        await inject(tabId);
        if (realInputOn && ['click', 'fill', 'paste', 'check', 'uncheck', 'press'].includes(a.type)) {
          const r = await realPerform(a, value, tabId).catch(() => null);
          if (r) return r;
        }
        return await send(tabId, { cmd: 'execute', action: a, value, opts: { allowPassword: false, allowOtp: true } });
      }
    }
  }

  function addPlanCard(title, actions) {
    const card = document.createElement('div');
    card.className = 'plan';
    card.innerHTML = `<div class="plan-head"><span>${esc(title)}</span><span class="count">0/${actions.length}</span></div><ol></ol>`;
    const ol = card.querySelector('ol');
    const items = actions.map((a) => {
      const li = document.createElement('li');
      li.className = 'pending';
      li.innerHTML = `<span class="ic">${ICONS.pending}</span><div><div class="t">${esc(a.description)}</div><div class="d"></div></div>`;
      ol.appendChild(li);
      return li;
    });
    logEl().appendChild(card);
    scrollLog();
    let done = 0;
    return {
      set(i, status, detail) {
        const li = items[i];
        if (!li) return;
        if (status === 'done' && !li.classList.contains('done')) card.querySelector('.count').textContent = `${++done}/${actions.length}`;
        li.className = status;
        li.querySelector('.ic').innerHTML = ICONS[status] || '';
        li.querySelector('.d').textContent = detail || '';
      },
    };
  }

  async function runTask(instruction, mode = 'full') {
    const settings = getSettings();
    const prof = getProfile();
    const askKeys = getAskKeys();
    const tab = await getActiveTab();
    if (!tab) return { status: 'error', note: 'No active tab.' };

    const useAI = anyAIKey(settings);
    running = true;
    stopRequested = false;
    onRunningChange?.(true);
    realInputOn = settings.realInput !== false;
    realInputWarned = false;
    const useVision = useAI && settings.vision !== false;
    const ctx = { askKeys, goal: instruction, codeEditor: false, autoOtp: settings.autoOtp !== false, clipboard: '' };
    const steps = [];
    const counts = { done: 0, skipped: 0, failed: 0 };
    let tabId = tab.id;
    let status = 'completed';
    let note = '';
    const tried = new Set();

    try {
      for (let step = 1; step <= 18 && !stopRequested; step++) {
        const snap = await snapshotTab(tabId);
        const byId = Object.fromEntries(snap.elements.map((e) => [e.id, e]));
        let plan;
        if (useAI) {
          const image = useVision && scriptable(snap.url) ? await withTimeout(captureScreen(tabId, snap), 7000, 'timeout').catch(() => null) : null;
          plan = await planWithAI({ instruction, snapshot: snap, profile: prof, history: steps, step, settings, image });
        } else {
          plan = fallbackPlan({ instruction, snapshot: snap, tried }) || planHeuristic({ instruction, snapshot: snap, profile: prof });
        }
        if (plan.message) addMsg('assistant', plan.message);
        if (!plan.actions.length) {
          status = plan.status === 'blocked' ? 'blocked' : 'achieved';
          note = plan.evidence || plan.message || 'Portal actions completed.';
          break;
        }
        const card = addPlanCard(`Portal Step ${step}`, plan.actions);
        for (let i = 0; i < plan.actions.length && !stopRequested; i++) {
          const a = plan.actions[i];
          const el = byId[a.target];
          if (a.type === 'ask_user') {
            card.set(i, 'waiting', 'needs input');
            const r = await askUser(a.question);
            if (r.action === 'stop') { stopRequested = true; status = 'stopped'; break; }
            card.set(i, 'done', 'continued');
            steps.push(`user answered: "${r.answer || 'done'}"`);
            break;
          }
          const value = a.profileKey ? prof[a.profileKey] : a.value;
          const risk = classify(a, el, ctx);
          if (risk.level === 'blocked') { card.set(i, 'skipped', risk.reason); counts.skipped++; continue; }
          if (needsApproval(mode, risk.level)) {
            card.set(i, 'waiting', 'approval needed');
            const d = await askApproval({ action: a, el, value, risk, mode });
            if (d === 'stop') { stopRequested = true; status = 'stopped'; break; }
            if (d === 'skip') { card.set(i, 'skipped', 'skipped'); counts.skipped++; continue; }
          }
          card.set(i, 'running');
          setActivity('busy', `Portal: ${a.description || a.type}`);
          try {
            const res = await perform(a, value, tabId, { originTabId: tabId, instruction, profile: prof, steps, snap });
            card.set(i, 'done', res?.detail || 'ok');
            counts.done++;
            steps.push(`${a.description || a.type} -> ok`);
            if (isPageChanging(a)) { await settle(tabId); break; }
          } catch (e) {
            card.set(i, 'failed', e.message);
            counts.failed++;
            steps.push(`FAILED ${a.type}: ${e.message}`);
            break;
          }
        }
        if (!useAI && plan.done) break;
      }
    } finally {
      await cursorOp(tabId, 'hide');
      await cdp.detachAll().catch(() => {});
      running = false;
      onRunningChange?.(false);
    }
    recordTelemetry({ kind: 'task', feature: 'agent', action: 'portal.automate', provider: 'browser', status: 'ok', meta: { stepsDone: counts.done } });
    return { status, note, counts };
  }

  return {
    isRunning: () => running,
    requestStop: () => { stopRequested = true; },
    runTask,
  };
}
