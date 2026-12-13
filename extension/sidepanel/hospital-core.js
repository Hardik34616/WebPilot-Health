// WebPilot Health — Shared Stateful Hospital Operations Engine, Patient Journey State Machine & Tool Executor
// Zero external dependencies. Used by Node.js Backend Server, Chrome Extension, Supervisor Dashboard, and Eval Suite.

import { HOSPITAL_INFO, retrieveHospitalKnowledge } from './hospital-knowledge.js';
import { evaluateClinicalSafety, redactSensitivePII } from './hospital-triage.js';

export const JOURNEY_STAGES = [
  { key: 'registration', label: 'Registration', order: 1 },
  { key: 'verification', label: 'Verification', order: 2 },
  { key: 'pre_visit_intake', label: 'Pre-Visit Intake', order: 3 },
  { key: 'appointment', label: 'Appointment', order: 4 },
  { key: 'check_in', label: 'Check-In', order: 5 },
  { key: 'consultation', label: 'Consultation', order: 6 },
  { key: 'follow_up', label: 'Follow-Up', order: 7 },
];

export const STAGE_INDEX = Object.fromEntries(JOURNEY_STAGES.map((s) => [s.key, s.order]));

export function localDateIso(offsetDays = 0) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatShortDateLabel(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(iso || '');
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${days[dt.getDay()]}, ${String(d).padStart(2, '0')} ${months[m - 1]} ${y}`;
}

export const DOCTORS_SEED = [
  {
    id: 'doc_ananya',
    name: 'Dr. Ananya Sharma',
    department: 'General Medicine',
    qualification: 'MBBS, MD (Internal Medicine)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'OPD · Room 204',
    feeInr: 600,
    languages: ['English', 'Hindi', 'Kannada'],
    rating: 4.9,
    avatarBg: '#ede9fe',
    initials: 'AS',
    prepChecklist: [
      'Arrive 15 minutes before slot for vitals & check-in',
      'Carry valid Govt Photo ID & previous prescriptions',
      'Bring list of current medications or known allergies',
    ],
  },
  {
    id: 'doc_rohan',
    name: 'Dr. Rohan Deshmukh',
    department: 'General Medicine',
    qualification: 'MBBS, MD',
    hospitalName: HOSPITAL_INFO.name,
    location: 'OPD · Room 206',
    feeInr: 550,
    languages: ['English', 'Hindi', 'Marathi'],
    rating: 4.8,
    avatarBg: '#e0f2fe',
    initials: 'RD',
    prepChecklist: [
      'Arrive 15 minutes early at Block A 2nd Floor OPD',
      'Carry photo ID and recent blood sugar/BP logs if any',
    ],
  },
  {
    id: 'doc_vikram',
    name: 'Dr. Vikram Malhotra',
    department: 'Cardiology',
    qualification: 'MD, DM (Cardiology)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'Wing A · Room 302',
    feeInr: 1200,
    languages: ['English', 'Hindi'],
    rating: 4.9,
    avatarBg: '#fce7f3',
    initials: 'VM',
    prepChecklist: [
      'Wear loose two-piece clothing for ECG / Echo',
      'Avoid tea/coffee 3 hours before visit if TMT is scheduled',
      'Bring prior ECG, Echo, or Lipid Profile reports',
    ],
  },
  {
    id: 'doc_priya',
    name: 'Dr. Priya Nair',
    department: 'Pediatrics',
    qualification: 'MBBS, MD (Pediatrics)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'Wing B · Room 108',
    feeInr: 700,
    languages: ['English', 'Hindi', 'Malayalam'],
    rating: 4.9,
    avatarBg: '#dcfce7',
    initials: 'PN',
    prepChecklist: [
      'Carry child immunization / vaccination record booklet',
      'Note current temperature readings and child weight',
    ],
  },
  {
    id: 'doc_arjun',
    name: 'Dr. Arjun Reddy',
    department: 'Orthopedics',
    qualification: 'MS (Orthopedics)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'Wing A · Room 212',
    feeInr: 850,
    languages: ['English', 'Hindi', 'Telugu'],
    rating: 4.8,
    avatarBg: '#fef3c7',
    initials: 'AR',
    prepChecklist: [
      'Carry any prior X-Ray or MRI films / digital CD',
      'Wear comfortable clothing allowing joint inspection',
    ],
  },
  {
    id: 'doc_kavita',
    name: 'Dr. Kavita Joshi',
    department: 'Dermatology',
    qualification: 'MD (Dermatology)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'Wing B · Room 114',
    feeInr: 750,
    languages: ['English', 'Hindi'],
    rating: 4.8,
    avatarBg: '#f3e8ff',
    initials: 'KJ',
    prepChecklist: [
      'Avoid applying heavy makeup or creams on affected area before consult',
      'Bring photos of skin flare-ups and current skincare/meds list',
    ],
  },
  {
    id: 'doc_meera',
    name: 'Dr. Meera Iyer',
    department: 'OB-GYN',
    qualification: 'MS (Obstetrics & Gynecology)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'Wing B · Room 104',
    feeInr: 900,
    languages: ['English', 'Hindi', 'Tamil'],
    rating: 4.9,
    avatarBg: '#ffe4e6',
    initials: 'MI',
    prepChecklist: [
      'Carry previous ultrasound scans & antenatal/lab reports',
      'Drink 3 glasses of water 45 mins prior if pelvic USG is planned',
    ],
  },
  {
    id: 'doc_siddharth',
    name: 'Dr. Siddharth Rao',
    department: 'ENT',
    qualification: 'MS (ENT)',
    hospitalName: HOSPITAL_INFO.name,
    location: 'OPD · Room 209',
    feeInr: 650,
    languages: ['English', 'Hindi', 'Kannada'],
    rating: 4.7,
    avatarBg: '#e0e7ff',
    initials: 'SR',
    prepChecklist: [
      'Carry prior audiometry or sinus CT reports if available',
      'Arrive 15 minutes early at Block A 2nd Floor',
    ],
  },
];

function buildInitialSlots(reserveEvalSlots = false) {
  const todayIso = localDateIso(0);
  const tomorrowIso = localDateIso(1);
  const rawDates = [
    todayIso,
    tomorrowIso,
    '2026-12-14',
    '2026-12-15',
    '2026-12-16',
  ];
  const seen = new Set();
  const dates = [];
  for (const iso of rawDates) {
    if (seen.has(iso)) continue;
    seen.add(iso);
    dates.push({ iso, label: formatShortDateLabel(iso) });
  }
  const times = ['09:30 AM', '10:30 AM', '11:30 AM', '02:30 PM', '04:30 PM', '06:00 PM'];
  const slots = [];
  for (const doc of DOCTORS_SEED) {
    for (const d of dates) {
      for (const t of times) {
        const booked = reserveEvalSlots && doc.id === 'doc_ananya' && d.iso === '2026-12-15' && t === '10:30 AM';
        const bookedAarav = reserveEvalSlots && doc.id === 'doc_vikram' && d.iso === '2026-12-14' && t === '11:30 AM';
        slots.push({
          id: `${doc.id}_${d.iso}_${t.replace(/[^0-9APMapm]/g, '')}`,
          doctorId: doc.id,
          dateIso: d.iso,
          dateLabel: d.label,
          time: t,
          available: !booked && !bookedAarav,
        });
      }
    }
  }
  return slots;
}

function buildEvalFixtureData(now) {
  return {
    nextPatientNum: 1027,
    nextAppointmentNum: 4003,
    patients: [
      {
        id: 'WH-1024',
        fullName: 'Pushkar Saha',
        age: 21,
        gender: 'Male',
        preferredLanguage: 'English',
        phone: '+91 98450 11223',
        email: 'pushkar.saha@example.in',
        bloodGroup: 'O+',
        verified: true,
        journeyStage: 'appointment',
        preVisitIntake: {
          chiefComplaint: 'Mild seasonal fever & fatigue for 2 days',
          symptomDuration: '2 days',
          allergies: 'None reported',
          currentMedications: 'None',
          insuranceProvider: 'Star Health',
        },
        records: [
          { id: 'REC-881', date: '18 Oct 2026', title: 'Annual Wellness Checkup', doctor: 'Dr. Ananya Sharma', summary: 'Vitals stable (BP 118/76). Routine blood panel advised.' },
        ],
        reports: [
          { id: 'REP-501', testName: 'Complete Blood Count (CBC)', orderedDate: '11 Dec 2026', status: 'Ready', location: 'Wing B · Lab Desk 1', summary: 'Report ready for collection / portal view. Please review with your physician.' },
          { id: 'REP-502', testName: 'Lipid Profile (Fasting)', orderedDate: '12 Dec 2026', status: 'Processing', eta: 'Today 5:30 PM', location: 'Wing B · Pathology', summary: 'Sample under analysis.' },
        ],
        bills: [
          { id: 'INV-9012', date: '12 Dec 2026', description: 'OPD Consultation — Dr. Ananya Sharma', amountInr: 600, status: 'Pending', insuranceNote: 'Self-pay / UPI eligible' },
          { id: 'INV-8940', date: '11 Dec 2026', description: 'CBC + Lipid Profile Lab Panel', amountInr: 1150, status: 'Paid', paymentMethod: 'UPI' },
        ],
        reminders: [
          { id: 'REM-1', appointmentId: 'APT-4001', channel: 'Voice + WhatsApp', message: 'Reminder for Dr. Ananya Sharma on Tue, 15 Dec 2026 at 10:30 AM. Carry photo ID.', scheduledFor: '14 Dec 2026, 6:00 PM', status: 'Scheduled' },
        ],
        followUps: [
          { id: 'FU-1', dueDate: '20 Dec 2026', doctorName: 'Dr. Ananya Sharma', department: 'General Medicine', note: '5-day post-visit review with CBC & Lipid report', status: 'Pending' },
        ],
        createdAt: now - 86_400_000 * 14,
        updatedAt: now - 3600_000,
      },
      {
        id: 'WH-1025',
        fullName: 'Meera Nair',
        age: 34,
        gender: 'Female',
        preferredLanguage: 'Hinglish',
        phone: '+91 98112 34098',
        email: 'meera.nair@example.in',
        bloodGroup: 'B+',
        verified: true,
        journeyStage: 'follow_up',
        preVisitIntake: { chiefComplaint: 'Routine trimester follow-up & ultrasound review', symptomDuration: 'Scheduled review', allergies: 'Penicillin', currentMedications: 'Prenatal supplements', insuranceProvider: 'HDFC Ergo' },
        records: [{ id: 'REC-740', date: '02 Dec 2026', title: 'OB-GYN Consultation', doctor: 'Dr. Meera Iyer', summary: 'Routine follow-up completed; ultrasound advised.' }],
        reports: [{ id: 'REP-488', testName: 'Pelvic Ultrasound Scan', orderedDate: '10 Dec 2026', status: 'Ready', location: 'Wing B · Imaging', summary: 'Imaging report verified and available for doctor review.' }],
        bills: [{ id: 'INV-8810', date: '10 Dec 2026', description: 'Ultrasound + OB-GYN Review', amountInr: 2100, status: 'Insurance Claim', insuranceNote: 'HDFC Ergo TPA Approved' }],
        reminders: [],
        followUps: [{ id: 'FU-2', dueDate: '16 Dec 2026', doctorName: 'Dr. Meera Iyer', department: 'OB-GYN', note: 'Post-scan consultation review', status: 'Scheduled' }],
        createdAt: now - 86_400_000 * 30,
        updatedAt: now - 7200_000,
      },
      {
        id: 'WH-1026',
        fullName: 'Aarav Verma',
        age: 58,
        gender: 'Male',
        preferredLanguage: 'Hindi',
        phone: '+91 98201 77441',
        email: 'aarav.verma@example.in',
        bloodGroup: 'A+',
        verified: true,
        journeyStage: 'appointment',
        preVisitIntake: { chiefComplaint: 'Quarterly blood pressure & ECG review', symptomDuration: 'Routine check', allergies: 'None', currentMedications: 'As prescribed by Cardiologist', insuranceProvider: 'CGHS' },
        records: [],
        reports: [{ id: 'REP-495', testName: '12-Lead ECG & Lipid Panel', orderedDate: '11 Dec 2026', status: 'Ready', location: 'Wing A · 3rd Floor', summary: 'Report ready for Cardiology review.' }],
        bills: [{ id: 'INV-8999', date: '11 Dec 2026', description: 'Cardiology Pre-check Panel', amountInr: 1450, status: 'Pending', insuranceNote: 'CGHS referral attached' }],
        reminders: [],
        followUps: [],
        createdAt: now - 86_400_000 * 45,
        updatedAt: now - 10800_000,
      },
    ],
    appointments: [
      {
        id: 'APT-4001',
        patientId: 'WH-1024',
        patientName: 'Pushkar Saha',
        doctorId: 'doc_ananya',
        doctorName: 'Dr. Ananya Sharma',
        department: 'General Medicine',
        hospitalName: HOSPITAL_INFO.name,
        dateIso: '2026-12-15',
        date: 'Tue, 15 Dec 2026',
        time: '10:30 AM',
        slotId: 'doc_ananya_2026-12-15_1030AM',
        location: 'OPD · Room 204',
        status: 'Confirmed',
        tokenNumber: 'GM-14',
        prepChecklist: DOCTORS_SEED[0].prepChecklist,
        remindersEnabled: true,
        confirmedByPatient: true,
        noShowRisk: 'Low',
        createdAt: now - 86_400_000,
      },
      {
        id: 'APT-4002',
        patientId: 'WH-1026',
        patientName: 'Aarav Verma',
        doctorId: 'doc_vikram',
        doctorName: 'Dr. Vikram Malhotra',
        department: 'Cardiology',
        hospitalName: HOSPITAL_INFO.name,
        dateIso: '2026-12-14',
        date: 'Mon, 14 Dec 2026',
        time: '11:30 AM',
        slotId: 'doc_vikram_2026-12-14_1130AM',
        location: 'Wing A · Room 302',
        status: 'Confirmed',
        tokenNumber: 'CD-06',
        prepChecklist: DOCTORS_SEED[2].prepChecklist,
        remindersEnabled: false,
        confirmedByPatient: false,
        noShowRisk: 'High',
        createdAt: now - 86_400_000 * 2,
      },
    ],
  };
}

export function createInitialHospitalState({ includeEvalFixture = false } = {}) {
  const now = Date.now();
  const fixture = includeEvalFixture ? buildEvalFixtureData(now) : null;
  return {
    version: 4,
    revision: 1,
    updatedAt: now,
    lastModifiedBy: 'system',
    nextPatientNum: fixture ? fixture.nextPatientNum : 1001,
    nextAppointmentNum: fixture ? fixture.nextAppointmentNum : 4001,
    nextTicketNum: 201,
    activePatientId: null,
    activeCallId: null,
    doctors: structuredClone(DOCTORS_SEED),
    slots: buildInitialSlots(includeEvalFixture),
    patients: fixture ? fixture.patients : [],
    appointments: fixture ? fixture.appointments : [],
    waitlist: [],
    opdQueue: {
      'General Medicine': { room: 'OPD · Room 204', currentToken: includeEvalFixture ? 'GM-11' : '—', activeDoctor: 'Dr. Ananya Sharma', waitingCount: includeEvalFixture ? 4 : 0, avgWaitMin: includeEvalFixture ? 18 : 0, doctorStatus: 'Available' },
      'Cardiology': { room: 'Wing A · Room 302', currentToken: includeEvalFixture ? 'CD-04' : '—', activeDoctor: 'Dr. Vikram Malhotra', waitingCount: includeEvalFixture ? 3 : 0, avgWaitMin: includeEvalFixture ? 22 : 0, doctorStatus: 'Available' },
      'Pediatrics': { room: 'Wing B · Room 108', currentToken: includeEvalFixture ? 'PD-08' : '—', activeDoctor: 'Dr. Priya Nair', waitingCount: includeEvalFixture ? 2 : 0, avgWaitMin: includeEvalFixture ? 12 : 0, doctorStatus: 'Available' },
      'Orthopedics': { room: 'Wing A · Room 212', currentToken: includeEvalFixture ? 'OR-05' : '—', activeDoctor: 'Dr. Arjun Reddy', waitingCount: includeEvalFixture ? 5 : 0, avgWaitMin: includeEvalFixture ? 26 : 0, doctorStatus: 'Available' },
      'Dermatology': { room: 'Wing B · Room 114', currentToken: includeEvalFixture ? 'DR-03' : '—', activeDoctor: 'Dr. Kavita Joshi', waitingCount: includeEvalFixture ? 1 : 0, avgWaitMin: includeEvalFixture ? 8 : 0, doctorStatus: 'Available' },
      'OB-GYN': { room: 'Wing B · Room 104', currentToken: includeEvalFixture ? 'OG-07' : '—', activeDoctor: 'Dr. Meera Iyer', waitingCount: includeEvalFixture ? 3 : 0, avgWaitMin: includeEvalFixture ? 20 : 0, doctorStatus: 'Available' },
      'ENT': { room: 'OPD · Room 209', currentToken: includeEvalFixture ? 'EN-02' : '—', activeDoctor: 'Dr. Siddharth Rao', waitingCount: includeEvalFixture ? 1 : 0, avgWaitMin: includeEvalFixture ? 10 : 0, doctorStatus: 'Available' },
    },
    calls: [],
    escalations: [],
    auditLog: [],
  };
}

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return String(raw || '').trim();
}

export function phoneDigits(raw) {
  return String(raw || '').replace(/\D/g, '').slice(-10);
}

/** Tool definitions exposed to the LLM Receptionist Orchestrator */
export const HOSPITAL_TOOL_DEFS = [
  'lookup_patient({ patientId?, phone?, name? })',
  'register_patient({ fullName, age?, gender?, phone?, email?, preferredLanguage? })',
  'update_patient_details({ fullName?, age?, gender?, phone?, email?, preferredLanguage?, bloodGroup?, emergencyContact? })',
  'save_previsit_intake({ chiefComplaint?, symptomDuration?, allergies?, currentMedications?, insuranceProvider? })',
  'search_doctors({ query?, department?, language? })',
  'get_available_slots({ doctorId?, doctorName?, department?, date? })',
  'book_appointment({ doctorId?, doctorName?, department?, date?, time?, slotId? })',
  'reschedule_appointment({ appointmentId?, doctorName?, newDate?, newTime?, newSlotId? })',
  'cancel_appointment({ appointmentId?, reason? })',
  'join_waitlist({ department, doctorName?, preferredWindow? })',
  'check_in_appointment({ appointmentId? })',
  'get_queue_status({ department? })',
  'get_reports({ patientId? })',
  'get_billing({ patientId? })',
  'pay_bill({ invoiceId, paymentMethod? })',
  'schedule_reminder({ appointmentId?, channel?, when?, message? })',
  'log_post_visit_followup({ dueDate?, doctorName?, department?, note? })',
  'search_hospital_kb({ query })',
  'escalate_to_staff({ urgency, reason, summary })',
];

export class HospitalEngine {
  constructor(initialState = null, { onChange = null } = {}) {
    this.state = initialState && Array.isArray(initialState.patients) && Number(initialState.version || 0) >= 4
      ? initialState
      : createInitialHospitalState();
    this.onChange = onChange;
  }

  snapshot() {
    return this.state;
  }

  emitChange(reason = 'update', actor = 'extension') {
    this.state.revision = (Number(this.state.revision) || 0) + 1;
    this.state.updatedAt = Date.now();
    this.state.lastModifiedBy = actor;
    this.onChange?.(this.state, reason);
  }

  addAudit({ type, actor = 'agent', action, status = 'ok', callId = null, patientId = null, details = '' }) {
    const entry = {
      id: `AUD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      type,
      actor,
      action,
      status,
      callId: callId || this.state.activeCallId || null,
      patientId: patientId || this.state.activePatientId || null,
      details: redactSensitivePII(String(details || '')).slice(0, 260),
    };
    this.state.auditLog.unshift(entry);
    if (this.state.auditLog.length > 250) this.state.auditLog.length = 250;
    return entry;
  }

  getActivePatient() {
    if (!this.state.activePatientId) return null;
    return this.state.patients.find((p) => p.id === this.state.activePatientId) || null;
  }

  setActivePatient(patientId) {
    if (!patientId) {
      this.state.activePatientId = null;
      this.emitChange('activePatientCleared');
      return null;
    }
    const p = this.state.patients.find((x) => x.id === patientId);
    if (!p) return null;
    this.state.activePatientId = p.id;
    const call = this.getActiveCall();
    if (call) {
      call.patientId = p.id;
      call.patientName = p.fullName;
    }
    this.emitChange('activePatientChanged');
    return p;
  }

  getActiveCall() {
    if (!this.state.activeCallId) return null;
    return this.state.calls.find((c) => c.callId === this.state.activeCallId) || null;
  }

  startNewCall({ channel = 'Voice', language = 'hinglish', resetPatient = false } = {}) {
    if (resetPatient) this.state.activePatientId = null;
    const active = this.getActivePatient();
    const call = {
      callId: `CALL-${Date.now().toString(36).toUpperCase()}`,
      patientId: active?.id || null,
      patientName: active?.fullName || 'Guest Caller',
      channel,
      language,
      state: 'greeting',
      currentRequest: 'Starting hospital reception call',
      urgency: 'routine',
      humanTakeover: false,
      takenOverBy: null,
      takenOverRole: null,
      turnCount: 0,
      extracted: active ? {
        fullName: active.fullName,
        age: active.age,
        gender: active.gender,
        phone: active.phone,
        preferredLanguage: active.preferredLanguage,
      } : {},
      toolCalls: [],
      transcript: [],
      startedAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.state.calls.unshift(call);
    if (this.state.calls.length > 60) this.state.calls.length = 60;
    this.state.activeCallId = call.callId;
    this.addAudit({ type: 'call', action: 'call.started', details: `Channel: ${channel}, Language: ${language}` });
    this.emitChange('callStarted');
    return call;
  }

  ensureActiveCall(channel = 'Voice') {
    return this.getActiveCall() || this.startNewCall({ channel });
  }

  endActiveCall(summaryNote = '') {
    const call = this.getActiveCall();
    if (!call) return null;
    if (call.state !== 'escalated' && call.state !== 'handed_off') call.state = 'completed';
    call.endedAt = Date.now();
    call.updatedAt = Date.now();
    if (summaryNote) call.summary = redactSensitivePII(summaryNote);
    this.state.activeCallId = null;
    this.addAudit({ type: 'call', action: 'call.ended', callId: call.callId, details: call.summary || 'Session ended cleanly' });
    this.emitChange('callEnded');
    return call;
  }

  advanceJourneyStage(patient, targetStage) {
    if (!patient || !STAGE_INDEX[targetStage]) return;
    const cur = STAGE_INDEX[patient.journeyStage] || 1;
    const next = STAGE_INDEX[targetStage];
    if (next > cur) {
      patient.journeyStage = targetStage;
      patient.updatedAt = Date.now();
    }
  }

  findDoctor({ doctorId, doctorName, department } = {}) {
    const docs = this.state.doctors;
    if (doctorId) {
      const hit = docs.find((d) => d.id === doctorId);
      if (hit) return hit;
    }
    if (doctorName) {
      const q = String(doctorName).toLowerCase().replace(/^dr\.?\s*/i, '').trim();
      const hit = docs.find((d) => d.name.toLowerCase().includes(q));
      if (hit) return hit;
    }
    if (department) {
      const q = String(department).toLowerCase().trim();
      const hit = docs.find((d) => d.department.toLowerCase().includes(q) || q.includes(d.department.toLowerCase()));
      if (hit) return hit;
    }
    return null;
  }

  /** Execute a hospital tool deterministically and record tool trace + audit log. */
  executeTool(name, args = {}, ctx = {}) {
    const t0 = Date.now();
    const call = this.ensureActiveCall(ctx.channel || 'Voice');
    let result;
    let status = 'ok';

    try {
      switch (name) {
        case 'lookup_patient':
          result = this._lookupPatient(args);
          break;
        case 'register_patient':
          result = this._registerPatient(args, call);
          break;
        case 'update_patient_details':
          result = this._updatePatientDetails(args, call);
          break;
        case 'save_previsit_intake':
          result = this._savePrevisitIntake(args, call);
          break;
        case 'search_doctors':
          result = this._searchDoctors(args);
          break;
        case 'get_available_slots':
          result = this._getAvailableSlots(args);
          break;
        case 'book_appointment':
          result = this._bookAppointment(args, call);
          break;
        case 'reschedule_appointment':
          result = this._rescheduleAppointment(args, call);
          break;
        case 'cancel_appointment':
          result = this._cancelAppointment(args, call);
          break;
        case 'join_waitlist':
          result = this._joinWaitlist(args, call);
          break;
        case 'check_in_appointment':
          result = this._checkInAppointment(args, call);
          break;
        case 'get_queue_status':
          result = this._getQueueStatus(args);
          break;
        case 'get_reports':
          result = this._getReports(args);
          break;
        case 'get_billing':
          result = this._getBilling(args);
          break;
        case 'pay_bill':
          result = this._payBill(args);
          break;
        case 'schedule_reminder':
          result = this._scheduleReminder(args);
          break;
        case 'log_post_visit_followup':
          result = this._logPostVisitFollowup(args);
          break;
        case 'search_hospital_kb':
          result = { query: args.query, docs: retrieveHospitalKnowledge(args.query || '', 3) };
          break;
        case 'escalate_to_staff':
          result = this._escalateToStaff(args, call);
          break;
        default:
          status = 'error';
          result = { ok: false, error: `Unknown hospital tool: ${name}` };
      }
    } catch (e) {
      status = 'error';
      result = { ok: false, error: e.message || String(e) };
    }

    const latencyMs = Math.max(1, Date.now() - t0);
    const trace = {
      id: `TC-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      ts: Date.now(),
      name,
      args: JSON.parse(redactSensitivePII(JSON.stringify(args || {}))),
      ok: result?.ok !== false && status === 'ok',
      latencyMs,
      summary: result?.summary || result?.error || 'Done',
    };
    call.toolCalls.push(trace);
    if (call.toolCalls.length > 50) call.toolCalls.shift();
    call.updatedAt = Date.now();
    this.addAudit({
      type: 'tool',
      action: `tool.${name}`,
      status: trace.ok ? 'ok' : 'error',
      callId: call.callId,
      details: `${trace.summary} (${latencyMs}ms)`,
    });
    this.emitChange(`tool:${name}`);
    return { ...result, _trace: trace };
  }

  _lookupPatient({ patientId, phone, name } = {}) {
    const pid = String(patientId || '').trim().toUpperCase();
    const pPhone = phoneDigits(phone);
    const pName = String(name || '').trim().toLowerCase();

    let matches = [];
    if (pid) {
      matches = this.state.patients.filter((p) => p.id.toUpperCase() === pid);
    } else if (pPhone && pPhone.length >= 8) {
      matches = this.state.patients.filter((p) => phoneDigits(p.phone) === pPhone);
    } else if (pName) {
      matches = this.state.patients.filter((p) => p.fullName.toLowerCase().includes(pName));
    }

    if (matches.length === 1) {
      const p = matches[0];
      this.setActivePatient(p.id);
      return {
        ok: true,
        found: true,
        duplicateWarning: false,
        patient: p,
        summary: `Verified returning patient ${p.fullName} (${p.id})`,
      };
    }
    if (matches.length > 1) {
      return {
        ok: true,
        found: false,
        duplicateWarning: true,
        candidates: matches.map((m) => ({ id: m.id, fullName: m.fullName, age: m.age, phoneTail: phoneDigits(m.phone).slice(-4) })),
        summary: `Found ${matches.length} matching records — need phone/ID to verify`,
      };
    }
    return { ok: true, found: false, patient: null, summary: 'No existing patient match found' };
  }

  _registerPatient({ fullName, age, gender, phone, email, preferredLanguage } = {}, call) {
    const cleanName = String(fullName || '').trim();
    if (!cleanName) return { ok: false, error: 'Patient full name is required to register.' };

    const dig = phoneDigits(phone);
    // Duplicate detection by phone (match if phone belongs to same person or caller didn't specify a conflicting new name)
    const dupByPhone = dig.length >= 8 ? this.state.patients.find((p) => phoneDigits(p.phone) === dig) : null;
    if (dupByPhone && (dupByPhone.fullName.toLowerCase() === cleanName.toLowerCase() || !cleanName)) {
      this.setActivePatient(dupByPhone.id);
      if (age && !dupByPhone.age) dupByPhone.age = Number(age);
      if (gender && !dupByPhone.gender) dupByPhone.gender = gender;
      if (preferredLanguage) dupByPhone.preferredLanguage = preferredLanguage;
      dupByPhone.verified = true;
      return {
        ok: true,
        existingRecord: true,
        patient: dupByPhone,
        summary: `Linked existing patient ${dupByPhone.fullName} (${dupByPhone.id})`,
      };
    }

    const active = this.getActivePatient();
    // If current session already created a temporary/draft patient in this call, enrich it rather than duplicating
    if (active && active._isCallDraft) {
      active.fullName = cleanName;
      if (age != null && Number(age) > 0) active.age = Number(age);
      if (gender) active.gender = gender;
      if (phone) active.phone = normalizePhone(phone);
      if (email) active.email = email;
      if (preferredLanguage) active.preferredLanguage = preferredLanguage;
      active.verified = !!(active.fullName && (active.phone || active.age));
      this.advanceJourneyStage(active, active.verified ? 'verification' : 'registration');
      call.patientId = active.id;
      call.patientName = active.fullName;
      call.state = 'intake';
      return {
        ok: true,
        created: false,
        updated: true,
        patient: active,
        summary: `Updated patient record ${active.fullName} (${active.id})`,
      };
    }

    const id = `WH-${this.state.nextPatientNum++}`;
    const hasPhone = dig.length >= 8;
    const patient = {
      id,
      _isCallDraft: true,
      fullName: cleanName,
      age: age != null && Number(age) > 0 ? Number(age) : null,
      gender: gender || '',
      preferredLanguage: preferredLanguage || (call?.language === 'hindi' ? 'Hindi' : call?.language === 'english' ? 'English' : 'Hinglish'),
      phone: phone ? normalizePhone(phone) : '',
      email: email || '',
      bloodGroup: '',
      verified: hasPhone,
      journeyStage: hasPhone ? 'verification' : 'registration',
      preVisitIntake: {},
      records: [],
      reports: [],
      bills: [],
      reminders: [],
      followUps: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.state.patients.unshift(patient);
    this.state.activePatientId = patient.id;
    call.patientId = patient.id;
    call.patientName = patient.fullName;
    call.state = hasPhone ? 'intake' : 'identifying';
    Object.assign(call.extracted, {
      fullName: patient.fullName,
      ...(patient.age ? { age: patient.age } : {}),
      ...(patient.gender ? { gender: patient.gender } : {}),
      ...(patient.phone ? { phone: patient.phone } : {}),
    });
    return {
      ok: true,
      created: true,
      patient,
      summary: `Registered ${patient.fullName} as ${patient.id}${hasPhone ? ' (Verified)' : ' (Awaiting phone verification)'}`,
    };
  }

  _updatePatientDetails(patch = {}, call) {
    let p = this.getActivePatient();
    if (!p && patch.fullName) {
      return this._registerPatient(patch, call);
    }
    if (!p) {
      // Create an active draft patient record even if only partial info arrived first
      const id = `WH-${this.state.nextPatientNum++}`;
      p = {
        id,
        _isCallDraft: true,
        fullName: patch.fullName || 'Guest Caller',
        age: null,
        gender: '',
        preferredLanguage: patch.preferredLanguage || 'Hinglish',
        phone: '',
        email: '',
        bloodGroup: '',
        verified: false,
        journeyStage: 'registration',
        preVisitIntake: {},
        records: [],
        reports: [],
        bills: [],
        reminders: [],
        followUps: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.state.patients.unshift(p);
      this.state.activePatientId = p.id;
    }

    if (patch.fullName && String(patch.fullName).trim()) p.fullName = String(patch.fullName).trim();
    if (patch.age != null && Number(patch.age) > 0 && Number(patch.age) < 120) p.age = Number(patch.age);
    if (patch.gender) p.gender = String(patch.gender).trim();
    if (patch.phone) p.phone = normalizePhone(patch.phone);
    if (patch.email) p.email = String(patch.email).trim();
    if (patch.preferredLanguage) p.preferredLanguage = String(patch.preferredLanguage).trim();
    if (patch.bloodGroup) p.bloodGroup = String(patch.bloodGroup).trim().toUpperCase();
    if (patch.emergencyContact) p.emergencyContact = normalizePhone(patch.emergencyContact);
    if (p.fullName && p.fullName !== 'Guest Caller' && phoneDigits(p.phone).length >= 8) {
      p.verified = true;
      this.advanceJourneyStage(p, 'verification');
    }
    p.updatedAt = Date.now();
    call.patientId = p.id;
    call.patientName = p.fullName;
    Object.assign(call.extracted, {
      ...(p.fullName && p.fullName !== 'Guest Caller' ? { fullName: p.fullName } : {}),
      ...(p.age ? { age: p.age } : {}),
      ...(p.gender ? { gender: p.gender } : {}),
      ...(p.phone ? { phone: p.phone } : {}),
      preferredLanguage: p.preferredLanguage,
    });
    return {
      ok: true,
      patient: p,
      summary: `Updated ${p.fullName} (${p.id}) profile details`,
    };
  }

  _savePrevisitIntake(intake = {}, call) {
    let p = this.getActivePatient();
    if (!p) {
      this._updatePatientDetails({ fullName: 'Guest Caller' }, call);
      p = this.getActivePatient();
    }
    p.preVisitIntake = {
      ...(p.preVisitIntake || {}),
      ...Object.fromEntries(Object.entries(intake).filter(([, v]) => v != null && String(v).trim() !== '')),
    };
    this.advanceJourneyStage(p, 'pre_visit_intake');
    call.state = 'scheduling';
    Object.assign(call.extracted, p.preVisitIntake);
    return {
      ok: true,
      patient: p,
      intake: p.preVisitIntake,
      summary: `Saved pre-visit intake for ${p.fullName}`,
    };
  }

  _searchDoctors({ query = '', department = '', language = '' } = {}) {
    const q = String(query || '').toLowerCase().trim();
    const d = String(department || '').toLowerCase().trim();
    const l = String(language || '').toLowerCase().trim();
    const hits = this.state.doctors.filter((doc) => {
      if (d && !doc.department.toLowerCase().includes(d)) return false;
      if (l && !doc.languages.some((x) => x.toLowerCase().includes(l))) return false;
      if (q) {
        const hay = `${doc.name} ${doc.department} ${doc.qualification} ${doc.location}`.toLowerCase();
        if (!q.split(/\s+/).some((w) => w.length >= 2 && hay.includes(w))) return false;
      }
      return true;
    });
    return {
      ok: true,
      doctors: hits.length ? hits : this.state.doctors.slice(0, 4),
      summary: `Found ${hits.length || 4} matching doctors`,
    };
  }

  _getAvailableSlots({ doctorId, doctorName, department, date } = {}) {
    const doc = this.findDoctor({ doctorId, doctorName, department });
    const wantDate = String(date || '').toLowerCase().trim();
    let slots = this.state.slots.filter((s) => s.available && (!doc || s.doctorId === doc.id));
    if (wantDate) {
      const filtered = slots.filter((s) => s.dateIso.includes(wantDate) || s.dateLabel.toLowerCase().includes(wantDate));
      if (filtered.length) slots = filtered;
    }
    const grouped = slots.slice(0, 12).map((s) => {
      const dObj = this.state.doctors.find((x) => x.id === s.doctorId);
      return {
        slotId: s.id,
        doctorId: s.doctorId,
        doctorName: dObj?.name || '',
        department: dObj?.department || '',
        location: dObj?.location || '',
        feeInr: dObj?.feeInr || 600,
        date: s.dateLabel,
        dateIso: s.dateIso,
        time: s.time,
      };
    });
    return {
      ok: true,
      doctor: doc,
      slots: grouped,
      summary: `${grouped.length} open slots${doc ? ` with ${doc.name}` : ''}`,
    };
  }

  _bookAppointment({ doctorId, doctorName, department, date, time, slotId } = {}, call) {
    const p = this.getActivePatient();
    if (!p || p.fullName === 'Guest Caller') {
      return { ok: false, needsInfo: ['fullName', 'phone'], error: 'Patient name and phone are needed before confirming an appointment.' };
    }
    const doc = this.findDoctor({ doctorId, doctorName, department }) || this.state.doctors[0];
    let slot = slotId ? this.state.slots.find((s) => s.id === slotId && s.available) : null;
    if (!slot) {
      const wantDate = String(date || '').toLowerCase();
      const wantTime = String(time || '').toLowerCase().replace(/\s+/g, '');
      const candidates = this.state.slots.filter((s) => s.available && s.doctorId === doc.id);
      slot = candidates.find((s) =>
        (!wantDate || s.dateIso.includes(wantDate) || s.dateLabel.toLowerCase().includes(wantDate)) &&
        (!wantTime || s.time.toLowerCase().replace(/\s+/g, '').includes(wantTime))
      ) || candidates.find((s) => !wantDate || s.dateIso.includes(wantDate) || s.dateLabel.toLowerCase().includes(wantDate))
        || candidates[0];
    }
    if (!slot) {
      return { ok: false, full: true, error: `No open slots left for ${doc.name}. Offer waitlist or another doctor.` };
    }

    slot.available = false;
    const deptCode = doc.department.slice(0, 2).toUpperCase();
    const tokenNumber = `${deptCode}-${10 + (this.state.appointments.length % 80)}`;
    const aptId = `APT-${this.state.nextAppointmentNum++}`;
    const apt = {
      id: aptId,
      patientId: p.id,
      patientName: p.fullName,
      doctorId: doc.id,
      doctorName: doc.name,
      department: doc.department,
      hospitalName: HOSPITAL_INFO.name,
      dateIso: slot.dateIso,
      date: slot.dateLabel,
      time: slot.time,
      slotId: slot.id,
      location: doc.location,
      status: 'Confirmed',
      tokenNumber,
      prepChecklist: doc.prepChecklist,
      remindersEnabled: true,
      confirmedByPatient: true,
      noShowRisk: 'Low',
      createdAt: Date.now(),
    };
    this.state.appointments.unshift(apt);

    // Add consultation invoice automatically & schedule confirmation reminder
    p.bills.unshift({
      id: `INV-${9050 + this.state.appointments.length}`,
      date: slot.dateLabel,
      description: `OPD Consultation — ${doc.name} (${doc.department})`,
      amountInr: doc.feeInr,
      status: 'Pending',
      insuranceNote: p.preVisitIntake?.insuranceProvider ? `${p.preVisitIntake.insuranceProvider} eligible` : 'Pay at desk or UPI',
    });
    p.reminders.unshift({
      id: `REM-${Date.now().toString(36)}`,
      appointmentId: apt.id,
      channel: 'Voice + WhatsApp',
      message: `Confirmed: ${doc.name} on ${slot.dateLabel} at ${slot.time} (${doc.location}). Token ${tokenNumber}.`,
      scheduledFor: `${slot.dateLabel} · 2h prior`,
      status: 'Scheduled',
    });

    this.advanceJourneyStage(p, 'appointment');
    call.state = 'coordinating';
    return {
      ok: true,
      appointment: apt,
      summary: `Booked ${apt.id} with ${doc.name} on ${slot.dateLabel} at ${slot.time} (Token ${tokenNumber})`,
    };
  }

  _rescheduleAppointment({ appointmentId, doctorName, newDate, newTime, newSlotId } = {}, call) {
    const p = this.getActivePatient();
    const apt = (appointmentId && this.state.appointments.find((a) => a.id === appointmentId))
      || (p && this.state.appointments.find((a) => a.patientId === p.id && a.status === 'Confirmed'))
      || this.state.appointments.find((a) => a.status === 'Confirmed');

    if (!apt) return { ok: false, error: 'No active confirmed appointment found to reschedule.' };

    const doc = this.findDoctor({ doctorId: apt.doctorId, doctorName }) || this.findDoctor({ doctorId: apt.doctorId });
    let nextSlot = newSlotId ? this.state.slots.find((s) => s.id === newSlotId && s.available) : null;
    if (!nextSlot) {
      const wantDate = String(newDate || '').toLowerCase();
      const wantTime = String(newTime || '').toLowerCase().replace(/\s+/g, '');
      nextSlot = this.state.slots.find((s) =>
        s.available &&
        s.doctorId === doc.id &&
        s.id !== apt.slotId &&
        (!wantDate || s.dateIso.includes(wantDate) || s.dateLabel.toLowerCase().includes(wantDate)) &&
        (!wantTime || s.time.toLowerCase().replace(/\s+/g, '').includes(wantTime))
      ) || this.state.slots.find((s) => s.available && s.doctorId === doc.id && s.id !== apt.slotId);
    }
    if (!nextSlot) return { ok: false, error: 'No alternative open slot available right now.' };

    // Release old slot & claim new slot
    const oldSlot = this.state.slots.find((s) => s.id === apt.slotId);
    if (oldSlot) oldSlot.available = true;
    nextSlot.available = false;

    const prevWhen = `${apt.date} ${apt.time}`;
    apt.slotId = nextSlot.id;
    apt.dateIso = nextSlot.dateIso;
    apt.date = nextSlot.dateLabel;
    apt.time = nextSlot.time;
    apt.doctorId = doc.id;
    apt.doctorName = doc.name;
    apt.location = doc.location;
    apt.status = 'Confirmed';
    apt.rescheduledFrom = prevWhen;
    apt.confirmedByPatient = true;
    apt.noShowRisk = 'Low';
    call.state = 'coordinating';
    return {
      ok: true,
      appointment: apt,
      summary: `Rescheduled ${apt.id} from ${prevWhen} to ${apt.date} at ${apt.time}`,
    };
  }

  _cancelAppointment({ appointmentId, reason = 'Requested by patient' } = {}, call) {
    const p = this.getActivePatient();
    const apt = (appointmentId && this.state.appointments.find((a) => a.id === appointmentId))
      || (p && this.state.appointments.find((a) => a.patientId === p.id && a.status === 'Confirmed'));
    if (!apt) return { ok: false, error: 'No confirmed appointment found to cancel.' };

    apt.status = 'Cancelled';
    apt.cancelReason = reason;
    const oldSlot = this.state.slots.find((s) => s.id === apt.slotId);
    if (oldSlot) oldSlot.available = true;
    call.state = 'coordinating';
    return {
      ok: true,
      appointment: apt,
      waitlistNotified: this.state.waitlist.filter((w) => w.department === apt.department).length,
      summary: `Cancelled appointment ${apt.id} (${apt.doctorName}, ${apt.date} ${apt.time})`,
    };
  }

  _joinWaitlist({ department = 'General Medicine', doctorName = '', preferredWindow = 'Earliest available' } = {}, call) {
    const p = this.getActivePatient();
    const entry = {
      id: `WL-${Date.now().toString(36)}`,
      patientId: p?.id || 'GUEST',
      patientName: p?.fullName || 'Guest Caller',
      department,
      doctorName: doctorName || 'Any available specialist',
      preferredWindow,
      createdAt: Date.now(),
    };
    this.state.waitlist.push(entry);
    call.state = 'coordinating';
    return { ok: true, waitlistEntry: entry, summary: `Added to ${department} priority waitlist` };
  }

  _checkInAppointment({ appointmentId } = {}, call) {
    const p = this.getActivePatient();
    const apt = (appointmentId && this.state.appointments.find((a) => a.id === appointmentId))
      || (p && this.state.appointments.find((a) => a.patientId === p.id && a.status === 'Confirmed'));
    if (!apt) return { ok: false, error: 'No confirmed appointment found for check-in.' };
    apt.status = 'Checked-In';
    if (p) this.advanceJourneyStage(p, 'check_in');
    call.state = 'coordinating';
    const q = this.state.opdQueue[apt.department] || { currentToken: apt.tokenNumber, avgWaitMin: 15 };
    return {
      ok: true,
      appointment: apt,
      queue: q,
      summary: `Checked in ${apt.patientName} — Token ${apt.tokenNumber} at ${apt.location} (Est. wait ~${q.avgWaitMin} mins)`,
    };
  }

  _getQueueStatus({ department } = {}) {
    if (department) {
      const key = Object.keys(this.state.opdQueue).find((k) => k.toLowerCase().includes(String(department).toLowerCase()));
      if (key) {
        return { ok: true, department: key, queue: this.state.opdQueue[key], summary: `${key}: token ${this.state.opdQueue[key].currentToken}, wait ~${this.state.opdQueue[key].avgWaitMin} mins` };
      }
    }
    return { ok: true, allQueues: this.state.opdQueue, summary: 'Fetched live OPD queue status across all departments' };
  }

  _getReports({ patientId } = {}) {
    const p = (patientId && this.state.patients.find((x) => x.id === patientId)) || this.getActivePatient();
    if (!p) return { ok: false, error: 'Please identify yourself with your name or Patient ID so I can check your reports.' };
    return {
      ok: true,
      patientId: p.id,
      patientName: p.fullName,
      reports: p.reports || [],
      summary: `${p.reports?.length || 0} diagnostic report(s) on file for ${p.fullName}`,
    };
  }

  _getBilling({ patientId } = {}) {
    const p = (patientId && this.state.patients.find((x) => x.id === patientId)) || this.getActivePatient();
    if (!p) return { ok: false, error: 'Please share your name, phone, or Patient ID to look up billing details.' };
    const pendingTotal = (p.bills || []).filter((b) => b.status === 'Pending').reduce((s, b) => s + (b.amountInr || 0), 0);
    return {
      ok: true,
      patientId: p.id,
      patientName: p.fullName,
      pendingTotalInr: pendingTotal,
      bills: p.bills || [],
      summary: `Billing summary for ${p.fullName}: ₹${pendingTotal} pending across ${(p.bills || []).length} item(s)`,
    };
  }

  _payBill({ invoiceId, paymentMethod = 'UPI' } = {}) {
    const p = this.getActivePatient();
    if (!p) return { ok: false, error: 'Active patient required to settle invoice.' };
    const bill = (p.bills || []).find((b) => b.id === invoiceId) || (p.bills || []).find((b) => b.status === 'Pending');
    if (!bill) return { ok: false, error: 'No pending invoice found.' };
    bill.status = 'Paid';
    bill.paymentMethod = paymentMethod;
    bill.paidAt = Date.now();
    return { ok: true, bill, summary: `Marked ${bill.id} (₹${bill.amountInr}) as Paid via ${paymentMethod}` };
  }

  _scheduleReminder({ appointmentId, channel = 'Voice + WhatsApp', when = '2 hours before visit', message } = {}) {
    const p = this.getActivePatient();
    if (!p) return { ok: false, error: 'Identify patient before setting a reminder.' };
    const apt = (appointmentId && this.state.appointments.find((a) => a.id === appointmentId))
      || this.state.appointments.find((a) => a.patientId === p.id && a.status === 'Confirmed');
    const rem = {
      id: `REM-${Date.now().toString(36)}`,
      appointmentId: apt?.id || null,
      channel,
      message: message || (apt ? `Upcoming visit with ${apt.doctorName} on ${apt.date} at ${apt.time}. Carry Photo ID.` : 'Hospital visit reminder set.'),
      scheduledFor: when,
      status: 'Scheduled',
    };
    p.reminders.unshift(rem);
    if (apt) apt.remindersEnabled = true;
    return { ok: true, reminder: rem, summary: `Scheduled ${channel} reminder (${when})` };
  }

  _logPostVisitFollowup({ dueDate = 'In 5 days', doctorName = 'Dr. Ananya Sharma', department = 'General Medicine', note = 'Post-visit review' } = {}) {
    const p = this.getActivePatient();
    if (!p) return { ok: false, error: 'Identify patient before logging follow-up.' };
    const fu = {
      id: `FU-${Date.now().toString(36)}`,
      dueDate,
      doctorName,
      department,
      note,
      status: 'Scheduled',
    };
    p.followUps.unshift(fu);
    this.advanceJourneyStage(p, 'follow_up');
    return { ok: true, followUp: fu, summary: `Post-visit follow-up logged with ${doctorName} (${dueDate})` };
  }

  _escalateToStaff({ urgency = 'priority', reason = 'Patient requested human assistance', summary = '' } = {}, call) {
    const p = this.getActivePatient();
    const ticketId = `ESC-${this.state.nextTicketNum++}`;
    const cleanReason = redactSensitivePII(reason);
    const cleanSummary = redactSensitivePII(summary || `Caller ${p?.fullName || call.patientName || 'Guest'} requires ${urgency} staff attention.`);
    const ticket = {
      id: ticketId,
      callId: call.callId,
      patientId: p?.id || null,
      patientName: p?.fullName || call.patientName || 'Guest Caller',
      phone: p?.phone || call.extracted?.phone || 'Not collected yet',
      urgency: ['emergency', 'priority', 'routine'].includes(urgency) ? urgency : 'priority',
      reason: cleanReason,
      summary: cleanSummary,
      collectedData: {
        ...(call.extracted || {}),
        ...(p ? { patientId: p.id, age: p.age, gender: p.gender, journeyStage: p.journeyStage, intake: p.preVisitIntake } : {}),
      },
      status: 'Open',
      assignedTo: urgency === 'emergency' ? 'Emergency Triage Nurse (Gate 1)' : 'Front-Desk Supervisor',
      createdAt: Date.now(),
    };
    this.state.escalations.unshift(ticket);
    call.urgency = ticket.urgency;
    call.state = ticket.urgency === 'emergency' ? 'escalated' : 'handed_off';
    this.addAudit({
      type: 'escalation',
      action: `escalation.${ticket.urgency}`,
      status: ticket.urgency === 'emergency' ? 'blocked' : 'ok',
      callId: call.callId,
      details: `${ticketId}: ${cleanReason}`,
    });
    return {
      ok: true,
      ticket,
      summary: `Escalated (${ticket.urgency.toUpperCase()}) -> ${ticketId} assigned to ${ticket.assignedTo}`,
    };
  }

  /** Record a user + assistant turn in active call & update safety/audit metadata */
  recordTurn({ userText, assistantText, language, safetyEval, currentRequest }) {
    const call = this.ensureActiveCall('Voice');
    call.turnCount += 1;
    call.language = language || call.language;
    if (currentRequest) call.currentRequest = String(currentRequest).slice(0, 120);
    else if (userText && (!call.currentRequest || call.currentRequest.startsWith('Starting'))) {
      call.currentRequest = redactSensitivePII(String(userText)).slice(0, 100);
    }
    if (safetyEval?.urgency === 'emergency') call.urgency = 'emergency';
    else if (safetyEval?.urgency === 'priority' && call.urgency !== 'emergency') call.urgency = 'priority';

    if (userText) call.transcript.push({ role: 'user', text: redactSensitivePII(userText), ts: Date.now() });
    if (assistantText) call.transcript.push({ role: 'assistant', text: redactSensitivePII(assistantText), ts: Date.now() });
    if (call.transcript.length > 60) call.transcript = call.transcript.slice(-60);
    call.updatedAt = Date.now();
    this.emitChange('turnRecorded');
    return call;
  }

  /** Staff Dashboard: Register a new patient directly from Staff Desk */
  staffCreatePatient(data = {}, actorName = 'Staff') {
    const cleanName = String(data.fullName || '').trim();
    if (!cleanName) return { ok: false, error: 'Patient full name is required.' };
    const id = `WH-${this.state.nextPatientNum++}`;
    const phone = data.phone ? normalizePhone(data.phone) : '';
    const hasPhone = phoneDigits(phone).length >= 8;
    const patient = {
      id,
      fullName: cleanName,
      age: data.age ? Number(data.age) : null,
      gender: String(data.gender || ''),
      preferredLanguage: String(data.preferredLanguage || 'Hinglish'),
      phone,
      email: String(data.email || ''),
      bloodGroup: String(data.bloodGroup || '').toUpperCase(),
      verified: hasPhone || Boolean(data.verified),
      journeyStage: data.journeyStage && STAGE_INDEX[data.journeyStage] ? data.journeyStage : (hasPhone ? 'verification' : 'registration'),
      preVisitIntake: {
        chiefComplaint: String(data.chiefComplaint || '').trim(),
        allergies: String(data.allergies || '').trim(),
        currentMedications: String(data.currentMedications || '').trim(),
        insuranceProvider: String(data.insuranceProvider || '').trim(),
      },
      records: [],
      reports: [],
      bills: [],
      reminders: [],
      followUps: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.state.patients.unshift(patient);
    this.addAudit({
      type: 'staff_patient',
      actor: `staff:${actorName}`,
      action: 'staff.patient_created',
      patientId: patient.id,
      details: `${actorName} registered ${patient.fullName} (${patient.id})`,
    });
    this.emitChange('staff:patientCreated', 'staff');
    return { ok: true, patient };
  }

  /** Staff Dashboard: Update existing patient demographics, verification, or journey stage */
  staffUpdatePatient(patientId, patch = {}, actorName = 'Staff') {
    const p = this.state.patients.find((x) => x.id === patientId);
    if (!p) return { ok: false, error: 'Patient record not found.' };
    if (patch.fullName && String(patch.fullName).trim()) p.fullName = String(patch.fullName).trim();
    if (patch.age != null && patch.age !== '') p.age = Number(patch.age);
    if (patch.gender !== undefined) p.gender = String(patch.gender || '');
    if (patch.phone !== undefined) p.phone = patch.phone ? normalizePhone(patch.phone) : '';
    if (patch.email !== undefined) p.email = String(patch.email || '');
    if (patch.preferredLanguage) p.preferredLanguage = String(patch.preferredLanguage);
    if (patch.bloodGroup !== undefined) p.bloodGroup = String(patch.bloodGroup || '').toUpperCase();
    if (typeof patch.verified === 'boolean') p.verified = patch.verified;
    if (patch.journeyStage && STAGE_INDEX[patch.journeyStage]) p.journeyStage = patch.journeyStage;
    if (patch.preVisitIntake && typeof patch.preVisitIntake === 'object') {
      p.preVisitIntake = { ...(p.preVisitIntake || {}), ...patch.preVisitIntake };
    }
    p.updatedAt = Date.now();
    // Sync linked appointment display names if changed
    for (const a of this.state.appointments) {
      if (a.patientId === p.id) a.patientName = p.fullName;
    }
    const call = this.state.calls.find((c) => c.patientId === p.id && !c.endedAt);
    if (call) call.patientName = p.fullName;

    this.addAudit({
      type: 'staff_patient',
      actor: `staff:${actorName}`,
      action: 'staff.patient_updated',
      patientId: p.id,
      details: `${actorName} updated profile/stage (${p.journeyStage}) for ${p.fullName}`,
    });
    this.emitChange('staff:patientUpdated', 'staff');
    return { ok: true, patient: p };
  }

  /** Staff Dashboard: Book appointment directly from Staff Desk */
  staffBookAppointment({ patientId, patientName, phone, doctorId, doctorName, department, dateIso, time, status = 'Confirmed', notes = '' } = {}, actorName = 'Staff') {
    let p = patientId ? this.state.patients.find((x) => x.id === patientId) : null;
    if (!p && patientName) {
      const dig = phoneDigits(phone);
      p = (dig.length >= 8 && this.state.patients.find((x) => phoneDigits(x.phone) === dig)) || null;
      if (!p) {
        const created = this.staffCreatePatient({ fullName: patientName, phone, journeyStage: 'appointment' }, actorName);
        if (!created.ok) return created;
        p = created.patient;
      }
    }
    if (!p) return { ok: false, error: 'Patient selection or name is required.' };
    const doc = this.findDoctor({ doctorId, doctorName, department }) || this.state.doctors[0];
    const targetIso = /^\d{4}-\d{2}-\d{2}$/.test(String(dateIso || '')) ? String(dateIso) : localDateIso(0);
    const targetTime = String(time || '10:30 AM').trim();
    const slot = this.state.slots.find((s) => s.doctorId === doc.id && s.dateIso === targetIso && s.time.toLowerCase() === targetTime.toLowerCase());
    if (slot) slot.available = false;

    const deptCode = doc.department.slice(0, 2).toUpperCase();
    const tokenNumber = `${deptCode}-${10 + (this.state.appointments.length % 85)}`;
    const apt = {
      id: `APT-${this.state.nextAppointmentNum++}`,
      patientId: p.id,
      patientName: p.fullName,
      doctorId: doc.id,
      doctorName: doc.name,
      department: doc.department,
      hospitalName: HOSPITAL_INFO.name,
      dateIso: targetIso,
      date: targetIso === localDateIso(0) ? 'Today' : formatShortDateLabel(targetIso),
      time: targetTime,
      slotId: slot?.id || `${doc.id}_${targetIso}_${targetTime.replace(/[^0-9APMapm]/g, '')}`,
      location: doc.location,
      status: ['Confirmed', 'Pending', 'Checked-In', 'Completed', 'Cancelled'].includes(status) ? status : 'Confirmed',
      tokenNumber,
      prepChecklist: doc.prepChecklist,
      remindersEnabled: true,
      confirmedByPatient: status === 'Confirmed' || status === 'Checked-In',
      noShowRisk: status === 'Pending' ? 'Medium' : 'Low',
      staffNotes: notes ? redactSensitivePII(notes) : '',
      bookedByStaff: actorName,
      createdAt: Date.now(),
    };
    this.state.appointments.unshift(apt);
    if (apt.status === 'Checked-In') this.advanceJourneyStage(p, 'check_in');
    else if (apt.status === 'Completed') this.advanceJourneyStage(p, 'consultation');
    else this.advanceJourneyStage(p, 'appointment');

    this.addAudit({
      type: 'staff_appointment',
      actor: `staff:${actorName}`,
      action: 'staff.appointment_booked',
      patientId: p.id,
      details: `${actorName} booked ${apt.id} (${doc.name}, ${apt.date} ${apt.time})`,
    });
    this.emitChange('staff:appointmentBooked', 'staff');
    return { ok: true, appointment: apt };
  }

  /** Staff Dashboard: Update, reschedule, check-in, complete, or cancel an appointment */
  staffUpdateAppointment(appointmentId, patch = {}, actorName = 'Staff') {
    const apt = this.state.appointments.find((a) => a.id === appointmentId);
    if (!apt) return { ok: false, error: 'Appointment not found.' };
    const p = this.state.patients.find((x) => x.id === apt.patientId);

    if (patch.doctorId || patch.doctorName) {
      const doc = this.findDoctor({ doctorId: patch.doctorId, doctorName: patch.doctorName });
      if (doc) {
        apt.doctorId = doc.id;
        apt.doctorName = doc.name;
        apt.department = doc.department;
        apt.location = doc.location;
        apt.prepChecklist = doc.prepChecklist;
      }
    }
    if (patch.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(patch.dateIso) && (patch.dateIso !== apt.dateIso || (patch.time && patch.time !== apt.time))) {
      const oldSlot = this.state.slots.find((s) => s.id === apt.slotId);
      if (oldSlot) oldSlot.available = true;
      const nextTime = patch.time || apt.time;
      apt.rescheduledFrom = `${apt.date} ${apt.time}`;
      apt.dateIso = patch.dateIso;
      apt.date = patch.dateIso === localDateIso(0) ? 'Today' : formatShortDateLabel(patch.dateIso);
      apt.time = nextTime;
      const newSlot = this.state.slots.find((s) => s.doctorId === apt.doctorId && s.dateIso === apt.dateIso && s.time.toLowerCase() === nextTime.toLowerCase());
      if (newSlot) {
        newSlot.available = false;
        apt.slotId = newSlot.id;
      }
    } else if (patch.time && patch.time !== apt.time) {
      apt.rescheduledFrom = `${apt.date} ${apt.time}`;
      apt.time = patch.time;
    }

    if (patch.status && ['Confirmed', 'Pending', 'Checked-In', 'Completed', 'Cancelled'].includes(patch.status)) {
      apt.status = patch.status;
      if (patch.status === 'Cancelled') {
        apt.cancelReason = patch.reason || `Cancelled by ${actorName}`;
        const oldSlot = this.state.slots.find((s) => s.id === apt.slotId);
        if (oldSlot) oldSlot.available = true;
      } else if (patch.status === 'Checked-In' && p) {
        this.advanceJourneyStage(p, 'check_in');
      } else if (patch.status === 'Completed' && p) {
        this.advanceJourneyStage(p, 'consultation');
      } else if (patch.status === 'Confirmed') {
        apt.confirmedByPatient = true;
        apt.noShowRisk = 'Low';
        if (p) this.advanceJourneyStage(p, 'appointment');
      }
    }
    apt.updatedAt = Date.now();
    this.addAudit({
      type: 'staff_appointment',
      actor: `staff:${actorName}`,
      action: 'staff.appointment_updated',
      patientId: apt.patientId,
      details: `${actorName} updated ${apt.id} -> ${apt.status} (${apt.date} ${apt.time})`,
    });
    this.emitChange('staff:appointmentUpdated', 'staff');
    return { ok: true, appointment: apt };
  }

  /** Staff Dashboard: Human intervention / takeover on a live AI conversation */
  staffSetCallTakeover(callId, { active = true, staffName = 'Staff', staffRole = 'Receptionist' } = {}) {
    const call = this.state.calls.find((c) => c.callId === callId);
    if (!call) return { ok: false, error: 'Conversation not found.' };
    call.humanTakeover = Boolean(active);
    call.takenOverBy = active ? staffName : null;
    call.takenOverRole = active ? staffRole : null;
    call.state = active ? 'handed_off' : 'coordinating';
    call.updatedAt = Date.now();
    call.transcript.push({
      role: 'system',
      text: active
        ? `${staffName} (${staffRole}) joined the conversation and took over from WebPilot AI.`
        : `${staffName} handed conversation back to WebPilot AI Receptionist.`,
      ts: Date.now(),
    });
    this.addAudit({
      type: 'takeover',
      actor: `staff:${staffName}`,
      action: active ? 'staff.takeover_started' : 'staff.takeover_released',
      callId: call.callId,
      patientId: call.patientId,
      details: active ? `${staffName} (${staffRole}) took over call ${call.callId}` : `${staffName} released call ${call.callId} back to AI`,
    });
    this.emitChange('staff:takeoverChanged', 'staff');
    return { ok: true, call };
  }

  /** Staff Dashboard: Send a direct human staff reply into an active call (syncs live to patient extension) */
  staffSendCallMessage(callId, { text, staffName = 'Staff', staffRole = 'Receptionist' } = {}) {
    const clean = redactSensitivePII(String(text || '').trim());
    if (!clean) return { ok: false, error: 'Message cannot be empty.' };
    const call = this.state.calls.find((c) => c.callId === callId);
    if (!call) return { ok: false, error: 'Conversation not found.' };
    if (!call.humanTakeover) {
      call.humanTakeover = true;
      call.takenOverBy = staffName;
      call.takenOverRole = staffRole;
      call.state = 'handed_off';
    }
    const msg = {
      id: `MSG-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'staff',
      staffName,
      staffRole,
      text: clean,
      ts: Date.now(),
    };
    call.transcript.push(msg);
    if (call.transcript.length > 60) call.transcript = call.transcript.slice(-60);
    call.turnCount += 1;
    call.updatedAt = Date.now();
    this.addAudit({
      type: 'staff_message',
      actor: `staff:${staffName}`,
      action: 'staff.message_sent',
      callId: call.callId,
      patientId: call.patientId,
      details: `${staffName}: ${clean.slice(0, 120)}`,
    });
    this.emitChange('staff:messageSent', 'staff');
    return { ok: true, call, message: msg };
  }

  /** Staff Dashboard: Toggle real-time live audio call state between Staff Desk and Patient Extension */
  staffSetVoiceCallActive(callId, { active = true, staffName = 'Staff', staffRole = 'Receptionist' } = {}) {
    const call = this.state.calls.find((c) => c.callId === callId);
    if (!call) return { ok: false, error: 'Conversation not found.' };
    if (active && !call.humanTakeover) {
      call.humanTakeover = true;
      call.takenOverBy = staffName;
      call.takenOverRole = staffRole;
      call.state = 'handed_off';
    }
    call.voiceCallActive = Boolean(active);
    call.voiceCallStartedAt = active ? Date.now() : null;
    call.updatedAt = Date.now();
    call.transcript.push({
      role: 'system',
      text: active
        ? `${staffName} (${staffRole}) started a live voice call.`
        : `${staffName} ended the live voice call.`,
      ts: Date.now(),
    });
    this.addAudit({
      type: 'voice_call',
      actor: `staff:${staffName}`,
      action: active ? 'staff.voice_call_started' : 'staff.voice_call_ended',
      callId: call.callId,
      patientId: call.patientId,
      details: active ? `${staffName} started live audio call on ${call.callId}` : `${staffName} ended live audio call on ${call.callId}`,
    });
    this.emitChange('staff:voiceCallChanged', 'staff');
    return { ok: true, call };
  }

  /** Compute Daily, Weekly, or Monthly appointment series from actual DB records */
  getAppointmentSeries(range = 'daily') {
    const activeApts = this.state.appointments.filter((a) => a.status !== 'Cancelled');
    const mode = ['daily', 'weekly', 'monthly'].includes(range) ? range : 'daily';

    if (mode === 'daily') {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const points = [];
      for (let off = -6; off <= 0; off++) {
        const iso = localDateIso(off);
        const [y, m, d] = iso.split('-').map(Number);
        const dt = new Date(y, m - 1, d, 12, 0, 0);
        const bucketApts = activeApts.filter((a) => a.dateIso === iso);
        points.push({
          key: iso,
          label: off === 0 ? 'Today' : days[dt.getDay()],
          fullLabel: formatShortDateLabel(iso),
          count: bucketApts.length,
          confirmed: bucketApts.filter((a) => a.status === 'Confirmed' || a.status === 'Checked-In' || a.status === 'Completed').length,
          pending: bucketApts.filter((a) => a.status === 'Pending').length,
        });
      }
      return points;
    }

    if (mode === 'weekly') {
      const points = [];
      for (let w = 5; w >= 0; w--) {
        const startOff = -(w * 7 + 6);
        const endOff = -(w * 7);
        const startIso = localDateIso(startOff);
        const endIso = localDateIso(endOff);
        const bucketApts = activeApts.filter((a) => a.dateIso >= startIso && a.dateIso <= endIso);
        points.push({
          key: `${startIso}_${endIso}`,
          label: w === 0 ? 'This Wk' : `W-${w}`,
          fullLabel: `${formatShortDateLabel(startIso)} – ${formatShortDateLabel(endIso)}`,
          count: bucketApts.length,
          confirmed: bucketApts.filter((a) => a.status === 'Confirmed' || a.status === 'Checked-In' || a.status === 'Completed').length,
          pending: bucketApts.filter((a) => a.status === 'Pending').length,
        });
      }
      return points;
    }

    // Monthly (last 6 calendar months ending current month)
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const nowDt = new Date();
    const points = [];
    for (let mOff = 5; mOff >= 0; mOff--) {
      const dt = new Date(nowDt.getFullYear(), nowDt.getMonth() - mOff, 1, 12, 0, 0);
      const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const bucketApts = activeApts.filter((a) => String(a.dateIso || '').startsWith(ym));
      points.push({
        key: ym,
        label: months[dt.getMonth()],
        fullLabel: `${months[dt.getMonth()]} ${dt.getFullYear()}`,
        count: bucketApts.length,
        confirmed: bucketApts.filter((a) => a.status === 'Confirmed' || a.status === 'Checked-In' || a.status === 'Completed').length,
        pending: bucketApts.filter((a) => a.status === 'Pending').length,
      });
    }
    return points;
  }

  /** Deterministic slot extractor for fast Hinglish/English entity extraction without relying solely on LLM */
  extractEntitiesDeterministic(text) {
    const s = String(text || '').trim();
    const out = {};

    // 1. Name extraction: "my name is Hardik", "My name is Hardik, age 24", "mera naam Hardik hai", "main Hardik age 25"
    const nameMatch = s.match(/\b(?:my\s+name\s+is|i\s*am|i'm|this\s+is|mera\s+naam|hamara\s+naam|naam)\s+([A-Z]?[a-z]{2,20}(?:\s+[A-Z]?[a-z]{2,20})?)(?=(?:\s+(?:hai|hu|hoon|bol|age|aged|umar|phone|mobile|and|or)|[,.;]|$))/i)
      || s.match(/\bmain\s+([A-Z][a-z]{2,20})(?=(?:\s+(?:bol\s+rah[ai]|hu|hoon|age|umar|phone|mobile)|[,.;]|$))/)
      || s.match(/\bmain\s+([A-Z]?[a-z]{2,20})\s+(?:bol\s+rah[ai]|hu|hoon|age|umar)\b/i);
    if (nameMatch) {
      const candidate = nameMatch[1].trim().replace(/\b(hai|hoon|hu|ji|sir|maam|please|booking|appointment)\b/gi, '').trim();
      const badNames = /^(book|booking|appointment|doctor|pain|fever|sick|calling|here|fine|good|not|ready|sorry|yes|no|hello|hi|namaste)$/i;
      if (candidate.length >= 2 && !badNames.test(candidate)) {
        out.fullName = candidate.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
      }
    }

    // 2. Age extraction: "age 24", "24 years old", "I am 24", "meri umar 24 saal hai"
    const ageMatch = s.match(/\b(?:age(?:\s+is)?|umar|umr)\s*(?:is|:|=)?\s*(\d{1,3})\b/i)
      || s.match(/\b(\d{1,3})\s*(?:years?\s*old|yrs?\s*old|yrs|years|saal)\b/i)
      || s.match(/\b(?:i\s*am|i'm|main)\s+(\d{1,2})\b(?:\s*(?:years|yrs|ka|ki))?/i);
    if (ageMatch) {
      const n = Number(ageMatch[1]);
      if (n >= 1 && n <= 115) out.age = n;
    }

    // 3. Gender extraction
    if (/\b(female|woman|girl|lady|mahila|ladki)\b/i.test(s)) out.gender = 'Female';
    else if (/\b(male|man|boy|gentleman|ladka|purush)\b/i.test(s)) out.gender = 'Male';

    // 4. Phone number extraction (Indian 10-digit mobile starting 6-9)
    const phoneMatch = s.match(/(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5})\b/);
    if (phoneMatch) out.phone = normalizePhone(phoneMatch[1]);

    // 5. Patient ID extraction (WH-XXXX)
    const pidMatch = s.match(/\b(WH[- ]?\d{3,6})\b/i);
    if (pidMatch) out.patientId = pidMatch[1].toUpperCase().replace(/\s+/g, '-');

    // 6. Language preference detection
    if (/\b(hindi\s+mein|hindi\s+me|shuddh\s+hindi)\b/i.test(s) || /[\u0900-\u097f]{3,}/.test(s)) {
      out.preferredLanguage = 'Hindi';
    } else if (/\b(mera|meri|mujhe|aap|kya|kaise|kar\s*do|batao|chahiye|bukhar|dard|baje|kal|aaj|hai|hoon|nahi|theek|haan)\b/i.test(s)) {
      out.preferredLanguage = 'Hinglish';
    } else if (/\b(english\s+only|in\s+english)\b/i.test(s)) {
      out.preferredLanguage = 'English';
    }

    // 7. Doctor / Department / Time / Date hints
    const doc = this.state.doctors.find((d) => {
      const last = d.name.replace(/^Dr\.?\s*/i, '').toLowerCase();
      return s.toLowerCase().includes(last) || s.toLowerCase().includes(last.split(' ')[0]);
    });
    if (doc) {
      out.doctorId = doc.id;
      out.doctorName = doc.name;
      out.department = doc.department;
    } else {
      const dept = this.state.doctors.find((d) => s.toLowerCase().includes(d.department.toLowerCase()));
      if (dept) out.department = dept.department;
      else {
        const safety = evaluateClinicalSafety(s);
        if (safety.deptHint) {
          out.department = safety.deptHint.department;
          out.suggestedDoctor = safety.deptHint.suggestedDoctor;
        }
      }
    }

    const timeMatch = s.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i);
    if (timeMatch) out.preferredTime = timeMatch[1].toUpperCase().replace(/\s+/g, ' ');
    if (/\btoday|aaj\b/i.test(s)) out.preferredDate = localDateIso(0);
    else if (/\btomorrow|kal\b/i.test(s)) out.preferredDate = localDateIso(1);
    else if (/\b15\s*dec|tuesday|tue\b/i.test(s)) out.preferredDate = '2026-12-15';
    else if (/\b16\s*dec|wednesday|wed\b/i.test(s)) out.preferredDate = '2026-12-16';

    return out;
  }

  /** Summary metrics & analytics for the WebPilot Health Staff Desk */
  getSupervisorSummary() {
    const todayIso = localDateIso(0);
    const yesterdayIso = localDateIso(-1);
    const openEscalations = this.state.escalations.filter((e) => e.status === 'Open');
    const emergencyCount = openEscalations.filter((e) => e.urgency === 'emergency').length;
    const noShowRisks = this.state.appointments.filter((a) => a.status === 'Confirmed' && (!a.confirmedByPatient || a.noShowRisk === 'High'));
    const activeCall = this.getActiveCall();
    const activePatient = this.getActivePatient();

    const activeApts = this.state.appointments.filter((a) => a.status !== 'Cancelled');
    const todayAppointments = activeApts.filter((a) => a.dateIso === todayIso);
    const yesterdayAppointments = activeApts.filter((a) => a.dateIso === yesterdayIso);
    const todayCount = todayAppointments.length;
    const yesterdayCount = yesterdayAppointments.length;
    const todayDeltaPct = yesterdayCount > 0 ? Math.round(((todayCount - yesterdayCount) / yesterdayCount) * 100) : (todayCount > 0 ? 100 : 0);

    const activeCallsList = this.state.calls.filter((c) => !c.endedAt);
    const dailySeries = this.getAppointmentSeries('daily');
    const weeklySeries = this.getAppointmentSeries('weekly');
    const monthlySeries = this.getAppointmentSeries('monthly');

    const regCount = this.state.patients.length;
    const verCount = this.state.patients.filter((p) => p.verified || (STAGE_INDEX[p.journeyStage] || 1) >= 2).length;
    const aptPatIds = new Set(activeApts.map((a) => a.patientId));
    const aptStageCount = this.state.patients.filter((p) => aptPatIds.has(p.id) || (STAGE_INDEX[p.journeyStage] || 1) >= 4).length;
    const checkedInPatIds = new Set(this.state.appointments.filter((a) => a.status === 'Checked-In' || a.status === 'Completed').map((a) => a.patientId));
    const checkInCount = this.state.patients.filter((p) => checkedInPatIds.has(p.id) || (STAGE_INDEX[p.journeyStage] || 1) >= 5).length;
    const completedPatIds = new Set(this.state.appointments.filter((a) => a.status === 'Completed').map((a) => a.patientId));
    const consultCount = this.state.patients.filter((p) => completedPatIds.has(p.id) || (STAGE_INDEX[p.journeyStage] || 1) >= 6).length;
    const followUpCount = this.state.patients.filter((p) => (p.followUps?.length > 0) || (STAGE_INDEX[p.journeyStage] || 1) >= 7).length;

    // Live OPD Queue metrics combined with seeded clinic configuration
    const liveQueueByDept = {};
    for (const [dept, q] of Object.entries(this.state.opdQueue || {})) {
      const checkedInDept = this.state.appointments.filter((a) => a.department === dept && a.status === 'Checked-In');
      const liveWait = Math.max(q.waitingCount || 0, checkedInDept.length);
      liveQueueByDept[dept] = {
        ...q,
        waitingCount: liveWait,
        currentToken: checkedInDept[0]?.tokenNumber || q.currentToken || '—',
        avgWaitMin: liveWait > 0 ? Math.max(q.avgWaitMin || 10, liveWait * 8) : (q.avgWaitMin || 0),
        doctorStatus: liveWait > 0 ? 'In Consultation' : (q.doctorStatus || 'Available'),
      };
    }

    return {
      generatedAt: Date.now(),
      revision: Number(this.state.revision) || 1,
      updatedAt: this.state.updatedAt || Date.now(),
      lastModifiedBy: this.state.lastModifiedBy || 'system',
      todayIso,
      hospital: HOSPITAL_INFO,
      activePatient,
      activeCall,
      counts: {
        patients: this.state.patients.length,
        todayAppointments: todayCount,
        yesterdayAppointments: yesterdayCount,
        todayDeltaPct,
        upcomingAppointments: this.state.appointments.filter((a) => a.status === 'Confirmed' || a.status === 'Checked-In' || a.status === 'Pending').length,
        activeCalls: activeCallsList.length,
        totalCalls: this.state.calls.length,
        openEscalations: openEscalations.length,
        emergencyEscalations: emergencyCount,
        noShowRiskCount: noShowRisks.length,
      },
      analytics: {
        journeyFunnel: {
          registration: regCount,
          verification: verCount,
          appointment: aptStageCount,
          check_in: checkInCount,
          consultation: consultCount,
          follow_up: followUpCount,
        },
        appointmentsSparkline: dailySeries.map((d) => d.count),
        callsTrend: dailySeries.map((_, i) => (i === dailySeries.length - 1 ? activeCallsList.length : 0)),
        escalationsTrend: dailySeries.map((_, i) => (i === dailySeries.length - 1 ? openEscalations.length : 0)),
        appointmentSeries: {
          daily: dailySeries,
          weekly: weeklySeries,
          monthly: monthlySeries,
        },
      },
      patients: this.state.patients,
      doctors: this.state.doctors,
      slots: this.state.slots,
      appointments: this.state.appointments,
      waitlist: this.state.waitlist,
      opdQueue: liveQueueByDept,
      calls: this.state.calls.slice(0, 40),
      escalations: this.state.escalations.slice(0, 40),
      noShowRisks,
      auditLog: this.state.auditLog.slice(0, 120),
    };
  }
}
