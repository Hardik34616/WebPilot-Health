// WebPilot Health — Shared Hospital Database, Staff RBAC Auth & Real-Time SSE Sync Store
// Connects the Patient Chrome Extension, Mock Portal, and Staff Desk Dashboard via single source of truth.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { HospitalEngine, createInitialHospitalState, localDateIso } from '../extension/sidepanel/hospital-core.js';

export const STAFF_ROLES = {
  admin: {
    label: 'Admin',
    subtitle: 'Hospital Operations',
    permissions: [
      'overview', 'appointments:read', 'appointments:write',
      'patients:read', 'patients:write', 'calls:read', 'calls:intervene',
      'escalations:resolve', 'settings:read', 'settings:write',
      'staff:manage', 'audit:read',
    ],
  },
  triage_nurse: {
    label: 'Triage Nurse',
    subtitle: 'Emergency & Escalations',
    permissions: [
      'overview', 'appointments:read', 'appointments:write',
      'patients:read', 'patients:write', 'calls:read', 'calls:intervene',
      'escalations:resolve', 'settings:read', 'audit:read',
    ],
  },
  receptionist: {
    label: 'Receptionist',
    subtitle: 'Front-Desk Operations',
    permissions: [
      'overview', 'appointments:read', 'appointments:write',
      'patients:read', 'patients:write', 'calls:read', 'calls:intervene',
      'escalations:resolve', 'settings:read', 'audit:read',
    ],
  },
  auditor: {
    label: 'Auditor',
    subtitle: 'Compliance View-Only',
    permissions: [
      'overview', 'appointments:read', 'patients:read',
      'calls:read', 'settings:read', 'audit:read',
    ],
  },
};

function hashSecret(password, salt) {
  return crypto.scryptSync(String(password), String(salt), 32).toString('hex');
}

function buildDefaultStaffUsers() {
  const mk = (id, name, email, role, demoPass, department) => {
    const salt = `wh_salt_${id}`;
    return {
      id,
      name,
      email,
      role,
      department,
      active: true,
      salt,
      passwordHash: hashSecret(demoPass, salt),
      createdAt: Date.now(),
    };
  };
  return [
    mk('STF-101', 'Dr. Kavya Rao', 'admin@webpilot.health', 'admin', process.env.WEBPILOT_ADMIN_PASS || 'Admin@2026', 'Hospital Operations'),
    mk('STF-102', 'Meenakshi Iyer', 'nurse@webpilot.health', 'triage_nurse', process.env.WEBPILOT_NURSE_PASS || 'Nurse@2026', 'Emergency Triage'),
    mk('STF-103', 'Riya Sharma', 'desk@webpilot.health', 'receptionist', process.env.WEBPILOT_DESK_PASS || 'Desk@2026', 'OPD Front Desk'),
    mk('STF-104', 'Raghav Menon', 'audit@webpilot.health', 'auditor', process.env.WEBPILOT_AUDIT_PASS || 'Audit@2026', 'Quality & Compliance'),
  ];
}

function sanitizeUser(u) {
  if (!u) return null;
  const roleMeta = STAFF_ROLES[u.role] || STAFF_ROLES.receptionist;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    roleLabel: roleMeta.label,
    subtitle: u.department || roleMeta.subtitle,
    active: u.active !== false,
    permissions: roleMeta.permissions,
    createdAt: u.createdAt,
  };
}

function mergeByKey(primaryList = [], secondaryList = [], keyField, timeFn) {
  const map = new Map();
  for (const item of secondaryList) {
    if (item?.[keyField]) map.set(item[keyField], item);
  }
  for (const item of primaryList) {
    if (!item?.[keyField]) continue;
    const prev = map.get(item[keyField]);
    if (!prev || timeFn(item) >= timeFn(prev)) {
      map.set(item[keyField], item);
    }
  }
  return [...map.values()];
}

export function createHospitalStore(opts = {}) {
  const persistPath = opts.persistPath === undefined
    ? path.join(os.tmpdir(), 'webpilot-hospital-db.json')
    : opts.persistPath;

  let loadedState = null;
  let staffUsers = buildDefaultStaffUsers();
  const sessions = new Map();

  try {
    if (persistPath && fs.existsSync(persistPath)) {
      const parsed = JSON.parse(fs.readFileSync(persistPath, 'utf8'));
      const hs = parsed?.hospitalState || parsed;
      if (hs && Array.isArray(hs.patients) && Number(hs.version || 0) >= 4) {
        loadedState = hs;
      }
      if (Array.isArray(parsed?.staffUsers) && parsed.staffUsers.length) {
        staffUsers = parsed.staffUsers;
      }
      if (Array.isArray(parsed?.staffSessions)) {
        const now = Date.now();
        for (const s of parsed.staffSessions) {
          if (s?.token && s.expiresAt > now) sessions.set(s.token, s);
        }
      }
    }
  } catch { /* fallback cleanly to initial state */ }

  const clients = new Set();
  let saveTimer = null;

  function persistNow() {
    if (!persistPath) return;
    try {
      const now = Date.now();
      const activeSessions = [...sessions.values()].filter((s) => s.expiresAt > now).slice(-40);
      fs.writeFileSync(
        persistPath,
        JSON.stringify({
          hospitalState: engine.snapshot(),
          staffUsers,
          staffSessions: activeSessions,
        }),
        'utf8'
      );
    } catch { /* ignore disk write error in read-only env */ }
  }

  function scheduleSave() {
    if (!persistPath) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 150);
  }

  function broadcastSummary(reason = 'update') {
    const payload = `event: hospital\ndata: ${JSON.stringify({ reason, summary: engine.getSupervisorSummary() })}\n\n`;
    for (const res of clients) {
      try {
        res.write(payload);
      } catch {
        clients.delete(res);
      }
    }
  }

  const engine = new HospitalEngine(loadedState, {
    onChange(state, reason) {
      scheduleSave();
      broadcastSummary(reason);
    },
  });

  function authenticateStaffToken(token) {
    if (!token) return null;
    const sess = sessions.get(String(token).trim());
    if (!sess) return null;
    if (sess.expiresAt <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    const user = staffUsers.find((u) => u.id === sess.userId && u.active !== false);
    if (!user) return null;
    return sanitizeUser(user);
  }

  function loginStaff({ email, password, quickRole } = {}) {
    let user = null;
    if (quickRole) {
      user = staffUsers.find((u) => u.role === quickRole && u.active !== false);
    } else {
      const cleanEmail = String(email || '').trim().toLowerCase();
      user = staffUsers.find((u) => u.email.toLowerCase() === cleanEmail && u.active !== false);
      if (!user) return { ok: false, error: 'Invalid staff email or account inactive.' };
      const checkHash = hashSecret(password || '', user.salt);
      if (checkHash !== user.passwordHash) {
        return { ok: false, error: 'Incorrect password.' };
      }
    }
    if (!user) return { ok: false, error: 'Matching staff account not found.' };
    const token = crypto.randomBytes(24).toString('hex');
    const sess = {
      token,
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };
    sessions.set(token, sess);
    engine.addAudit({
      type: 'auth',
      actor: `staff:${user.name}`,
      action: 'staff.login',
      details: `${user.name} (${STAFF_ROLES[user.role]?.label || user.role}) signed in to Staff Desk`,
    });
    persistNow();
    return { ok: true, token, user: sanitizeUser(user) };
  }

  function logoutStaff(token) {
    if (token && sessions.has(token)) {
      const s = sessions.get(token);
      const u = staffUsers.find((x) => x.id === s?.userId);
      sessions.delete(token);
      if (u) {
        engine.addAudit({
          type: 'auth',
          actor: `staff:${u.name}`,
          action: 'staff.logout',
          details: `${u.name} signed out of Staff Desk`,
        });
      }
      persistNow();
    }
    return { ok: true };
  }

  function hasPermission(user, perm) {
    if (!user || !Array.isArray(user.permissions)) return false;
    return user.permissions.includes(perm);
  }

  function listStaffUsers() {
    return staffUsers.map(sanitizeUser);
  }

  function createStaffUser({ name, email, role = 'receptionist', password, department } = {}, actorName = 'Admin') {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanName || !cleanEmail) return { ok: false, error: 'Name and email are required.' };
    if (!STAFF_ROLES[role]) return { ok: false, error: 'Invalid staff role.' };
    if (staffUsers.some((u) => u.email.toLowerCase() === cleanEmail)) {
      return { ok: false, error: 'Staff email already exists.' };
    }
    const id = `STF-${101 + staffUsers.length + Math.floor(Math.random() * 90)}`;
    const salt = `wh_salt_${id}_${Date.now()}`;
    const user = {
      id,
      name: cleanName,
      email: cleanEmail,
      role,
      department: String(department || STAFF_ROLES[role].subtitle),
      active: true,
      salt,
      passwordHash: hashSecret(password || 'Staff@2026', salt),
      createdAt: Date.now(),
    };
    staffUsers.push(user);
    engine.addAudit({
      type: 'staff_admin',
      actor: `staff:${actorName}`,
      action: 'staff.user_created',
      details: `${actorName} added ${user.name} (${STAFF_ROLES[role].label})`,
    });
    persistNow();
    return { ok: true, user: sanitizeUser(user) };
  }

  function updateStaffUser(userId, patch = {}, actorName = 'Admin') {
    const u = staffUsers.find((x) => x.id === userId);
    if (!u) return { ok: false, error: 'Staff user not found.' };
    if (patch.role && STAFF_ROLES[patch.role]) u.role = patch.role;
    if (typeof patch.active === 'boolean') u.active = patch.active;
    if (patch.department) u.department = String(patch.department);
    if (patch.name) u.name = String(patch.name).trim();
    engine.addAudit({
      type: 'staff_admin',
      actor: `staff:${actorName}`,
      action: 'staff.user_updated',
      details: `${actorName} updated ${u.name} (${u.role}, active=${u.active})`,
    });
    persistNow();
    return { ok: true, user: sanitizeUser(u) };
  }

  /** Smart bidirectional merge from Chrome Extension sync */
  function replaceState(incomingState, { forceReplace = false } = {}) {
    if (!incomingState || !Array.isArray(incomingState.patients)) return engine.getSupervisorSummary();
    if (!forceReplace && Number(incomingState.version || 0) < 4) return engine.getSupervisorSummary();
    const cur = engine.snapshot();
    const curRev = Number(cur.revision) || 0;
    const incRev = Number(incomingState.revision) || 0;
    const curTime = Number(cur.updatedAt) || 0;
    const incTime = Number(incomingState.updatedAt) || 0;

    if (forceReplace) {
      engine.state = incomingState;
      engine.state.revision = Math.max(curRev, incRev) + 1;
      engine.state.updatedAt = Date.now();
      scheduleSave();
      broadcastSummary('sync:force');
      return engine.getSupervisorSummary();
    }

    // If server has newer staff mutations, merge entity collections cleanly instead of overwriting staff work!
    if (cur.lastModifiedBy === 'staff' && (incRev < curRev || incTime <= curTime)) {
      const mergedPatients = mergeByKey(cur.patients, incomingState.patients, 'id', (x) => Number(x.updatedAt || x.createdAt || 0));
      const mergedAppointments = mergeByKey(cur.appointments, incomingState.appointments, 'id', (x) => Number(x.updatedAt || x.createdAt || 0));
      const mergedEscalations = mergeByKey(cur.escalations, incomingState.escalations, 'id', (x) => Number(x.resolvedAt || x.createdAt || 0));

      // Calls merge: preserve staff takeover flags & staff transcript messages
      const callMap = new Map();
      for (const c of incomingState.calls || []) callMap.set(c.callId, c);
      for (const sc of cur.calls || []) {
        const ic = callMap.get(sc.callId);
        if (!ic) {
          callMap.set(sc.callId, sc);
        } else if (Number(sc.updatedAt || 0) >= Number(ic.updatedAt || 0) || sc.humanTakeover !== ic.humanTakeover) {
          callMap.set(sc.callId, sc);
        }
      }
      const mergedCalls = [...callMap.values()].sort((a, b) => (b.updatedAt || b.startedAt || 0) - (a.updatedAt || a.startedAt || 0)).slice(0, 60);

      // Recompute slot availability from merged appointments
      const todayIso = localDateIso(0);
      const occupiedSlotIds = new Set(
        mergedAppointments
          .filter((a) => a.status !== 'Cancelled' && (a.dateIso >= todayIso || a.dateIso >= '2026-12-14'))
          .map((a) => a.slotId)
      );
      const nextSlots = (cur.slots || []).map((s) => ({ ...s, available: !occupiedSlotIds.has(s.id) }));

      const auditMerged = mergeByKey(cur.auditLog, incomingState.auditLog, 'id', (x) => Number(x.ts || 0))
        .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        .slice(0, 250);

      engine.state = {
        ...cur,
        nextPatientNum: Math.max(cur.nextPatientNum || 1001, incomingState.nextPatientNum || 1001),
        nextAppointmentNum: Math.max(cur.nextAppointmentNum || 4001, incomingState.nextAppointmentNum || 4001),
        nextTicketNum: Math.max(cur.nextTicketNum || 201, incomingState.nextTicketNum || 201),
        activePatientId: incomingState.activePatientId || cur.activePatientId,
        activeCallId: incomingState.activeCallId || cur.activeCallId,
        patients: mergedPatients,
        appointments: mergedAppointments,
        escalations: mergedEscalations,
        calls: mergedCalls,
        slots: nextSlots,
        auditLog: auditMerged,
        revision: curRev,
      };
      scheduleSave();
      return engine.getSupervisorSummary();
    }

    // Otherwise incoming extension state is newer — still retain any staff-created appointments/patients added concurrently
    const mergedPatients = mergeByKey(incomingState.patients, cur.patients, 'id', (x) => Number(x.updatedAt || x.createdAt || 0));
    const mergedAppointments = mergeByKey(incomingState.appointments, cur.appointments, 'id', (x) => Number(x.updatedAt || x.createdAt || 0));
    const mergedCalls = mergeByKey(incomingState.calls, cur.calls, 'callId', (x) => Number(x.updatedAt || x.startedAt || 0))
      .sort((a, b) => (b.updatedAt || b.startedAt || 0) - (a.updatedAt || a.startedAt || 0))
      .slice(0, 60);
    const mergedEsc = mergeByKey(incomingState.escalations, cur.escalations, 'id', (x) => Number(x.resolvedAt || x.createdAt || 0));
    const auditMerged = mergeByKey(incomingState.auditLog, cur.auditLog, 'id', (x) => Number(x.ts || 0))
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
      .slice(0, 250);

    // Keep server staffTakeover properties on active calls if incoming lacked them
    for (const c of mergedCalls) {
      const prevCall = (cur.calls || []).find((x) => x.callId === c.callId);
      if (prevCall?.humanTakeover && c.humanTakeover === undefined) {
        c.humanTakeover = prevCall.humanTakeover;
        c.takenOverBy = prevCall.takenOverBy;
        c.takenOverRole = prevCall.takenOverRole;
      }
    }

    engine.state = {
      ...incomingState,
      patients: mergedPatients,
      appointments: mergedAppointments,
      calls: mergedCalls,
      escalations: mergedEsc,
      auditLog: auditMerged,
      revision: Math.max(curRev, incRev) + 1,
      updatedAt: Date.now(),
      lastModifiedBy: 'extension',
    };
    scheduleSave();
    broadcastSummary('sync');
    return engine.getSupervisorSummary();
  }

  function resetSession(fullReset = false) {
    if (fullReset) {
      engine.state = createInitialHospitalState();
    } else {
      engine.startNewCall({ resetPatient: true });
    }
    engine.state.lastModifiedBy = 'system';
    engine.emitChange(fullReset ? 'fullReset' : 'newCaller');
    return engine.getSupervisorSummary();
  }

  function updateEscalation(ticketId, { status = 'Resolved', assignedTo, staffNote, resolvedBy } = {}) {
    const t = engine.state.escalations.find((e) => e.id === ticketId);
    if (!t) return null;
    if (status) t.status = status;
    if (assignedTo) t.assignedTo = assignedTo;
    if (staffNote) t.staffNote = staffNote;
    if (status === 'Resolved') t.resolvedAt = Date.now();
    if (resolvedBy) t.resolvedBy = resolvedBy;

    const call = engine.state.calls.find((c) => c.callId === t.callId);
    if (call && status === 'Resolved') call.state = 'completed';

    engine.addAudit({
      type: 'supervisor',
      actor: resolvedBy ? `staff:${resolvedBy}` : 'supervisor',
      action: `escalation.${status.toLowerCase()}`,
      callId: t.callId,
      patientId: t.patientId,
      details: `${ticketId} -> ${status}${staffNote ? ` (${staffNote})` : ''}`,
    });
    engine.emitChange(`escalation:${ticketId}`, 'staff');
    return t;
  }

  function triggerProactiveReminder(appointmentId, actorName = 'Supervisor') {
    const apt = engine.state.appointments.find((a) => a.id === appointmentId) || engine.state.appointments[0];
    if (!apt) return null;
    const p = engine.state.patients.find((x) => x.id === apt.patientId);
    const rem = {
      id: `REM-${Date.now().toString(36)}`,
      appointmentId: apt.id,
      channel: 'Outbound Voice + WhatsApp',
      message: `Hello ${apt.patientName}, gentle reminder for ${apt.doctorName} (${apt.department}) on ${apt.date} at ${apt.time}. Token ${apt.tokenNumber}.`,
      scheduledFor: 'Dispatched now',
      status: 'Sent',
    };
    if (p) p.reminders.unshift(rem);
    apt.remindersEnabled = true;
    apt.confirmedByPatient = true;
    apt.noShowRisk = 'Low';
    apt.updatedAt = Date.now();
    engine.addAudit({
      type: 'outreach',
      actor: `staff:${actorName}`,
      action: 'reminder.dispatched',
      patientId: apt.patientId,
      details: `Sent reminder to ${apt.patientName} for ${apt.id} (${apt.time})`,
    });
    engine.emitChange('reminderSent', 'staff');
    return rem;
  }

  function addSseClient(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': req.headers.origin || '*',
    });
    res.write(': connected\n\n');
    res.write(`event: hospital\ndata: ${JSON.stringify({ reason: 'hello', summary: engine.getSupervisorSummary() })}\n\n`);
    clients.add(res);
    const keepAlive = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { clearInterval(keepAlive); clients.delete(res); }
    }, 20_000);
    req.on('close', () => {
      clearInterval(keepAlive);
      clients.delete(res);
    });
  }

  function broadcastAudio(payload = {}) {
    const data = `event: hospital_audio\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) {
      try {
        res.write(data);
      } catch {
        clients.delete(res);
      }
    }
  }

  return {
    engine,
    getSummary: () => engine.getSupervisorSummary(),
    replaceState,
    resetSession,
    updateEscalation,
    triggerProactiveReminder,
    addSseClient,
    broadcastSummary,
    broadcastAudio,
    // Staff auth & RBAC
    authenticateStaffToken,
    loginStaff,
    logoutStaff,
    hasPermission,
    listStaffUsers,
    createStaffUser,
    updateStaffUser,
  };
}
