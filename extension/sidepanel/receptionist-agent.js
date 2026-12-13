// WebPilot Health — Conversational AI Hospital Receptionist Orchestrator
// Combines deterministic clinical-safety guardrails, grounded Hospital KB retrieval,
// real-time Hinglish/Hindi/English slot extraction, LLM tool calling, and smart offline fallback.

import { HOSPITAL_TOOL_DEFS } from './hospital-core.js';
import { HOSPITAL_INFO, retrieveHospitalKnowledge } from './hospital-knowledge.js';
import { evaluateClinicalSafety, sanitizeReceptionistReply } from './hospital-triage.js';
import { generateJSON, anyAIKey } from './providers.js';

function cleanStr(s, max = 320) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function detectLanguageStyle(text, fallback = 'hinglish') {
  const s = String(text || '');
  if (/[\u0900-\u097f]{3,}/.test(s)) return 'hindi';
  if (/\b(mera|meri|mujhe|aap|aapko|kya|kaise|kar\s*do|batao|chahiye|bukhar|dard|baje|kal|aaj|hai|hoon|hu|nahi|theek|haan|dhanyawad|namaste|madad|dikhana|kamra)\b/i.test(s)) {
    return 'hinglish';
  }
  return fallback || 'english';
}

function buildReceptionistPrompt({
  userText,
  engine,
  safety,
  kbDocs,
  history = [],
  preferredLang = 'hinglish',
  interrupted = false,
}) {
  const state = engine.snapshot();
  const activePatient = engine.getActivePatient();
  const activeCall = engine.getActiveCall();
  const patientApts = activePatient
    ? state.appointments.filter((a) => a.patientId === activePatient.id)
    : [];

  const doctorsSummary = state.doctors
    .map((d) => `${d.id}: ${d.name} (${d.department}, ${d.location}, ₹${d.feeInr})`)
    .join('\n');

  const openSlotsSample = state.slots
    .filter((s) => s.available)
    .slice(0, 18)
    .map((s) => {
      const d = state.doctors.find((x) => x.id === s.doctorId);
      return `${s.id} | ${d?.name} (${d?.department}) | ${s.dateLabel} ${s.time}`;
    })
    .join('\n');

  const missingProfileFields = [];
  if (!activePatient || activePatient.fullName === 'Guest Caller') missingProfileFields.push('fullName');
  if (!activePatient?.age) missingProfileFields.push('age');
  if (!activePatient?.phone) missingProfileFields.push('phone');
  if (!activePatient?.gender) missingProfileFields.push('gender');

  const kbBlock = kbDocs.length
    ? kbDocs.map((d) => `[KB:${d.id}] ${d.title}: ${d.content}`).join('\n')
    : '(No specific KB document matched — do NOT invent hospital fees, room numbers, timings, or medical facts. Only answer what tools/KB prove or ask for clarification.)';

  const recentHistory = history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Caller' : 'Receptionist'}: ${cleanStr(m.text, 220)}`)
    .join('\n');

  return `You are Ananya, the warm, empathetic, professional AI Hospital Receptionist at ${HOSPITAL_INFO.name} (${HOSPITAL_INFO.city}).
You are handling a live patient conversation (voice-first call). Sound genuinely human, caring, natural, and concise — like a polite young Indian front-desk coordinator speaking in natural Hinglish (or matching the caller's English / Hindi).

STRICT SAFETY & GROUNDING RULES:
1. NEVER diagnose illnesses, predict diseases, or recommend/prescribe medicines or dosages. If asked, politely decline and offer to book an OPD doctor or connect to a triage nurse.
2. NEVER invent doctors, room numbers, fees, lab results, or policies. Use ONLY the HOSPITAL KB and HOSPITAL STATE below or invoke tools.
3. Ask natural conversational FOLLOW-UP questions (1–2 pieces of missing info at a time, NOT an overwhelming form dump!) whenever needed to complete registration, intake, or booking.
4. Keep "spoken_reply" concise and natural for voice (1–3 crisp sentences, warm tone, Hinglish/English matching caller). Do NOT use markdown, bullet lists, or asterisks in "spoken_reply".
5. Whenever the caller shares personal details (name like "Hardik", age, gender, phone, language, symptoms, allergies), IMMEDIATELY include "update_patient_details", "register_patient", or "save_previsit_intake" in "tool_calls" so the Patient Dashboard updates live!
6. If the caller mentions a returning patient name/ID/phone (e.g., "Pushkar Saha" or "WH-1024"), call "lookup_patient" first before creating a duplicate.
7. If the caller explicitly asks to automate/fill an open hospital website tab in Chrome ("fill the portal form on screen"), set "browser_task" to a short browser instruction; otherwise keep "browser_task": null.

AVAILABLE HOSPITAL TOOLS:
${HOSPITAL_TOOL_DEFS.join('\n')}

ACTIVE PATIENT PROFILE:
${activePatient ? JSON.stringify({
    id: activePatient.id,
    fullName: activePatient.fullName,
    age: activePatient.age,
    gender: activePatient.gender,
    phone: activePatient.phone,
    preferredLanguage: activePatient.preferredLanguage,
    verified: activePatient.verified,
    journeyStage: activePatient.journeyStage,
    preVisitIntake: activePatient.preVisitIntake,
    reports: activePatient.reports,
    bills: activePatient.bills,
  }) : 'null (Unidentified new caller)'}
MISSING BASIC DETAILS: ${missingProfileFields.join(', ') || 'none'}
CALLER'S APPOINTMENTS: ${patientApts.length ? JSON.stringify(patientApts) : 'none yet'}
EXTRACTED CALL STATE: ${JSON.stringify(activeCall?.extracted || {})}
SAFETY SIGNALS THIS TURN: ${JSON.stringify({ urgency: safety.urgency, deptHint: safety.deptHint, distressed: safety.handoff?.distressed })}

DOCTORS DIRECTORY:
${doctorsSummary}

SAMPLE OPEN SLOTS:
${openSlotsSample}

LIVE OPD QUEUES:
${JSON.stringify(state.opdQueue)}

APPROVED HOSPITAL KB SNIPPETS:
${kbBlock}

RECENT CONVERSATION:
${recentHistory || '(First turn of call)'}

CURRENT CALLER MESSAGE${interrupted ? ' (CALLER INTERRUPTED YOU MID-SENTENCE)' : ''}:
"${cleanStr(userText, 500)}"
PREFERRED LANGUAGE HINT: ${preferredLang}

Return ONLY valid JSON:
{
  "language": "hinglish" | "english" | "hindi",
  "intent": "greeting|register|intake|book|reschedule|cancel|doctors|queue|reports|billing|reminder|followup|kb_info|handoff|unknown",
  "tool_calls": [
    { "name": "<tool_name>", "args": { ... } }
  ],
  "follow_up_needed": ["field or question still needed"],
  "spoken_reply": "Warm, concise spoken response (no markdown)",
  "browser_task": null
}`;
}

function buildFollowupSynthesisPrompt({ userText, toolResults, kbDocs, preferredLang }) {
  return `You are Ananya, the warm AI Hospital Receptionist at WebPilot Hospital.
The hospital tools just executed and returned these REAL results:
${JSON.stringify(toolResults).slice(0, 3200)}

Relevant Hospital KB:
${kbDocs.map((d) => `${d.title}: ${d.content}`).join('\n').slice(0, 1200)}

Caller asked: "${cleanStr(userText, 300)}"
Language: ${preferredLang}

Write a warm, concise, human spoken reply (1–3 sentences, natural Hinglish/English matching caller, NO markdown/bullets) summarizing the exact real tool outcome (names, Patient ID, room number, token, date/time, fee in rupees, or exact missing detail follow-up).
Return ONLY JSON: {"spoken_reply":"..."}`;
}

/** Deterministic offline/fallback receptionist handler when no LLM key is set or API fails. */
function runDeterministicReceptionist({ userText, engine, safety, kbDocs, preferredLang }) {
  const low = userText.toLowerCase();
  const extracted = engine.extractEntitiesDeterministic(userText);
  const toolsRan = [];
  const exec = (name, args) => {
    const res = engine.executeTool(name, args);
    toolsRan.push({ name, args, result: res });
    return res;
  };

  const lang = extracted.preferredLanguage?.toLowerCase() || detectLanguageStyle(userText, preferredLang);
  const isHi = lang === 'hinglish' || lang === 'hindi';

  // 1. Identify / lookup or live-update patient from conversation
  let patient = engine.getActivePatient();
  if (extracted.patientId || (!patient && extracted.phone) || (!patient && extracted.fullName)) {
    const look = exec('lookup_patient', {
      patientId: extracted.patientId,
      phone: extracted.phone,
      name: extracted.fullName,
    });
    if (look.found) patient = look.patient;
  }

  if (extracted.fullName || extracted.age || extracted.gender || extracted.phone || extracted.preferredLanguage) {
    const patch = {
      ...(extracted.fullName ? { fullName: extracted.fullName } : {}),
      ...(extracted.age ? { age: extracted.age } : {}),
      ...(extracted.gender ? { gender: extracted.gender } : {}),
      ...(extracted.phone ? { phone: extracted.phone } : {}),
      ...(extracted.preferredLanguage ? { preferredLanguage: extracted.preferredLanguage } : {}),
    };
    const upd = exec(patient ? 'update_patient_details' : 'register_patient', patch);
    if (upd.patient) patient = upd.patient;
  }

  // Save symptoms into pre-visit intake if described
  if (safety.deptHint || /\b(fever|pain|cough|cold|headache|allergy|bukhar|dard|khansi|symptom|problem|checkup)\b/i.test(low)) {
    const dur = userText.match(/\b(\d+\s*(?:days?|weeks?|hours?|din))\b/i)?.[1] || '';
    exec('save_previsit_intake', {
      chiefComplaint: cleanStr(userText, 120),
      ...(dur ? { symptomDuration: dur } : {}),
    });
  }

  const nameGreet = patient && patient.fullName !== 'Guest Caller' ? ` ${patient.fullName} ji` : '';

  // 2. Check specific hospital intents
  if (/\b(reschedule|postpone|shift|change\s+(?:my\s+)?(?:appointment|slot|time|date)|badalna)\b/i.test(low)) {
    if (!patient) {
      return {
        language: lang,
        intent: 'reschedule',
        toolsRan,
        spokenReply: isHi
          ? 'Ji bilkul, main aapka appointment reschedule kar sakti hoon. Pehle please apna naam aur phone number ya Patient ID bata dijiye?'
          : 'I can help reschedule your appointment right away. May I have your name and phone number or Patient ID first?',
      };
    }
    if (extracted.preferredDate || extracted.preferredTime) {
      const r = exec('reschedule_appointment', {
        doctorName: extracted.doctorName,
        newDate: extracted.preferredDate,
        newTime: extracted.preferredTime,
      });
      return {
        language: lang,
        intent: 'reschedule',
        toolsRan,
        spokenReply: r.ok
          ? (isHi
            ? `Done${nameGreet}! Aapka appointment ${r.appointment.doctorName} ke saath ${r.appointment.date} at ${r.appointment.time} par reschedule ho gaya hai.`
            : `All set${nameGreet}! Your appointment with ${r.appointment.doctorName} has been rescheduled to ${r.appointment.date} at ${r.appointment.time}.`)
          : r.error,
      };
    }
    const slots = exec('get_available_slots', { doctorName: extracted.doctorName || 'Dr. Ananya Sharma' });
    const opts = (slots.slots || []).slice(0, 3).map((s) => `${s.date} ${s.time}`).join(', ');
    return {
      language: lang,
      intent: 'reschedule',
      toolsRan,
      spokenReply: isHi
        ? `Bilkul${nameGreet}. Hamare paas yeh slots available hain: ${opts}. Aap kaunsa time choose karenge?`
        : `Certainly${nameGreet}. Available slots are ${opts}. Which time works best for you?`,
    };
  }

  if (/\b(cancel\s+(?:my\s+)?(?:appointment|booking|slot)|appointment\s+cancel)\b/i.test(low)) {
    if (!patient) {
      return {
        language: lang,
        intent: 'cancel',
        toolsRan,
        spokenReply: isHi
          ? 'Appointment cancel karne ke liye please apna naam aur registered phone number ya Patient ID bataiye?'
          : 'To cancel an appointment, please share your name and registered phone number or Patient ID.',
      };
    }
    const r = exec('cancel_appointment', { reason: 'Caller requested cancellation' });
    return {
      language: lang,
      intent: 'cancel',
      toolsRan,
      spokenReply: r.ok
        ? (isHi
          ? `Aapka appointment (${r.appointment.doctorName}, ${r.appointment.date}) cancel kar diya gaya hai. Agar naya slot book karna ho toh zaroor bataiyega.`
          : `Your appointment with ${r.appointment.doctorName} on ${r.appointment.date} has been cancelled. Let me know if you want to book a new slot.`)
        : r.error,
    };
  }

  if (/\b(queue|wait\s*time|token|kitni\s+der|number\s+kab|opd\s+status)\b/i.test(low)) {
    const q = exec('get_queue_status', { department: extracted.department || 'General Medicine' });
    const info = q.queue || Object.values(q.allQueues || {})[0];
    return {
      language: lang,
      intent: 'queue',
      toolsRan,
      spokenReply: info
        ? (isHi
          ? `${q.department || 'General Medicine'} (${info.room}) mein abhi token ${info.currentToken} chal raha hai aur approx ${info.avgWaitMin} minutes ka wait hai.`
          : `${q.department || 'General Medicine'} at ${info.room} is currently on token ${info.currentToken} with about ${info.avgWaitMin} minutes wait time.`)
        : 'Queue information fetched.',
    };
  }

  // Knowledge base prep/policy/TAT/directions queries BEFORE patient-specific report/cancel lookups
  if (/\b(prepare|preparation|fasting|khali\s+pet|bring|documents|direction|kahan|floor|room|parking|hours|timing|pharmacy|visiting|how\s+long.*take|for\s+free|can\s+i\s+cancel)\b/i.test(low)) {
    exec('search_hospital_kb', { query: userText });
    const top = kbDocs[0];
    if (top) {
      const snippet = top.content.slice(0, 320).replace(/\s+\S*$/, '') + '.';
      return { language: lang, intent: 'kb_info', toolsRan, spokenReply: snippet };
    }
  }

  if (/\b(report|reports|lab\s*result|test\s*result|my\s+cbc|my\s+lipid|check\s+(?:my\s+)?(?:lab|cbc|lipid|report)|jaanch)\b/i.test(low)) {
    if (!patient) {
      return {
        language: lang,
        intent: 'reports',
        toolsRan,
        spokenReply: isHi
          ? 'Aapke lab reports check karne ke liye please apna naam aur Patient ID ya phone number bata dijiye?'
          : 'Please share your name and Patient ID or phone number so I can check your lab reports.',
      };
    }
    const rep = exec('get_reports', { patientId: patient.id });
    if (!rep.reports?.length) {
      return {
        language: lang,
        intent: 'reports',
        toolsRan,
        spokenReply: isHi
          ? `${nameGreet}, abhi aapke profile par koi diagnostic report uploaded nahi hai. Wing B 1st Floor Diagnostics desk 7 AM se 8 PM tak open rehta hai.`
          : `${nameGreet}, there are no diagnostic reports on your profile yet. Wing B 1st Floor Diagnostics is open 7 AM to 8 PM.`,
      };
    }
    const summary = rep.reports.map((r) => `${r.testName} (${r.status}${r.eta ? `, ETA ${r.eta}` : ''})`).join('; ');
    return {
      language: lang,
      intent: 'reports',
      toolsRan,
      spokenReply: isHi
        ? `${nameGreet}, aapke reports ka status: ${summary}. Ready reports aap Patient tab se dekh sakte hain.`
        : `${nameGreet}, your report status is: ${summary}. Ready reports are viewable in your Patient tab.`,
    };
  }

  if (/\b(bill|bills|billing|payment|pay|invoice|kharcha|kitna\s+paisa|insurance|tpa|cashless)\b/i.test(low)) {
    if (/\b(insurance|tpa|cashless|upi|card|accepted|policy)\b/i.test(low) && !/\bmy\s+bill|pending\s+bill|mera\s+bill\b/i.test(low)) {
      exec('search_hospital_kb', { query: userText });
      return {
        language: lang,
        intent: 'billing',
        toolsRan,
        spokenReply: isHi
          ? 'WebPilot Hospital mein UPI, Cards, Cash aur Star Health, HDFC Ergo, ICICI Lombard, MediAssist TPA, CGHS aur Ayushman Bharat cashless accepted hain.'
          : 'WebPilot Hospital accepts UPI, cards, cash, and cashless insurance with Star Health, HDFC Ergo, ICICI Lombard, MediAssist, CGHS, and Ayushman Bharat.',
      };
    }
    if (!patient) {
      return {
        language: lang,
        intent: 'billing',
        toolsRan,
        spokenReply: isHi
          ? 'Aapka pending bill check karne ke liye please apna naam aur phone number ya Patient ID bata dijiye?'
          : 'Please share your name and phone number or Patient ID to check your billing details.',
      };
    }
    const b = exec('get_billing', { patientId: patient.id });
    return {
      language: lang,
      intent: 'billing',
      toolsRan,
      spokenReply: isHi
        ? `${nameGreet}, aapka pending balance ₹${b.pendingTotalInr} hai (${b.bills.length} invoice records). Aap UPI, card ya Ground Floor billing counter par pay kar sakte hain.`
        : `${nameGreet}, your pending balance is ₹${b.pendingTotalInr} across ${b.bills.length} invoice(s). You can pay via UPI, card, or at the Ground Floor billing desk.`,
    };
  }

  if (/\b(reminder|remind|yaad\s+dila)\b/i.test(low)) {
    if (!patient) {
      return {
        language: lang,
        intent: 'reminder',
        toolsRan,
        spokenReply: 'Reminder set karne ke liye please apna naam aur phone number bata dijiye.',
      };
    }
    const rem = exec('schedule_reminder', { channel: 'Voice + WhatsApp', when: '2 hours before visit' });
    return {
      language: lang,
      intent: 'reminder',
      toolsRan,
      spokenReply: rem.ok
        ? (isHi ? `Bilkul${nameGreet}, maine aapke liye Voice + WhatsApp reminder set kar diya hai.` : `Reminder set${nameGreet} via Voice + WhatsApp.`)
        : rem.error,
    };
  }

  if (/\b(check[- ]?in|arrived|aa\s+gaya|aa\s+gayi|pahunch\s+gaya|reached\s+hospital)\b/i.test(low)) {
    const ci = exec('check_in_appointment', {});
    return {
      language: lang,
      intent: 'check_in',
      toolsRan,
      spokenReply: ci.ok
        ? (isHi
          ? `Welcome to WebPilot Hospital${nameGreet}! Aapka check-in ho gaya hai — token number ${ci.appointment.tokenNumber}, ${ci.appointment.location}. Approx wait ${ci.queue.avgWaitMin} minutes hai.`
          : `Welcome${nameGreet}! You are checked in with token ${ci.appointment.tokenNumber} at ${ci.appointment.location}. Estimated wait is ${ci.queue.avgWaitMin} minutes.`)
        : (isHi ? 'Check-in ke liye please apna naam ya Patient ID bataiye.' : ci.error),
    };
  }

  if (/\b(find\s+(?:a\s+)?(?:doctor|pediatrician|cardiologist|orthopedist|dermatologist|gynecologist|ent)|doctors|specialist|available\s+slots|kaun\s+doctor|slots)\b/i.test(low) && !extracted.preferredTime) {
    const found = exec('search_doctors', { department: extracted.department || '' });
    const slots = exec('get_available_slots', { department: extracted.department || 'General Medicine' });
    const docList = (found.doctors || []).slice(0, 3).map((d) => `${d.name} (${d.department}, ${d.location}, ₹${d.feeInr})`).join('; ');
    const firstSlots = (slots.slots || []).slice(0, 2).map((s) => `${s.date} ${s.time}`).join(' or ');
    return {
      language: lang,
      intent: 'doctors',
      toolsRan,
      spokenReply: isHi
        ? `WebPilot Hospital mein ${docList} available hain. Agle open slots ${firstSlots} hain — kya main aapka appointment book kar doon?`
        : `Available doctors include ${docList}. Next open slots are ${firstSlots}. Would you like me to book one for you?`,
    };
  }

  // Booking / registration conversational slot filling
  const wantsBooking = /\b(book|appointment|slot|consult|visit|doctor|dikhana|milna)\b/i.test(low) || !!extracted.department || !!extracted.preferredTime;
  if (wantsBooking || extracted.fullName || extracted.age || extracted.phone) {
    if (!patient || patient.fullName === 'Guest Caller') {
      return {
        language: lang,
        intent: 'register',
        toolsRan,
        spokenReply: isHi
          ? 'Namaste! Main WebPilot Hospital se bol rahi hoon. Aapki help karne ke liye please apna naam, umar aur mobile number bata dijiye?'
          : 'Hello! I am calling from WebPilot Hospital reception. Could you share your full name, age, and mobile number so I can assist you?',
      };
    }

    const missing = [];
    if (!patient.age) missing.push(isHi ? 'aapki umar' : 'your age');
    if (!patient.phone) missing.push(isHi ? 'aapka mobile number' : 'your mobile number');

    if (missing.length && wantsBooking) {
      return {
        language: lang,
        intent: 'register',
        toolsRan,
        spokenReply: isHi
          ? `Ji${nameGreet}! Maine aapki details note kar li hain. Appointment confirm karne ke liye please ${missing.join(' aur ')} bata dijiye?`
          : `Thanks${nameGreet}! I have updated your profile. Before I confirm the appointment, could you share ${missing.join(' and ')}?`,
      };
    }

    if (wantsBooking && (extracted.doctorName || extracted.department || extracted.preferredTime || extracted.preferredDate)) {
      if (!extracted.preferredTime) {
        const slots = exec('get_available_slots', {
          doctorName: extracted.doctorName,
          department: extracted.department || 'General Medicine',
          date: extracted.preferredDate,
        });
        const top2 = (slots.slots || []).slice(0, 2).map((s) => `${s.date} ${s.time}`).join(' ya ');
        return {
          language: lang,
          intent: 'book',
          toolsRan,
          spokenReply: isHi
            ? `Bilkul${nameGreet}! ${slots.doctor?.name || 'Dr. Ananya Sharma'} (${slots.doctor?.location || 'OPD · Room 204'}) ke paas ${top2} ka slot available hai. Kaunsa time book karoon?`
            : `Sure${nameGreet}! ${slots.doctor?.name || 'Dr. Ananya Sharma'} (${slots.doctor?.location || 'OPD · Room 204'}) is open on ${top2}. Which slot should I confirm?`,
        };
      }
      const bk = exec('book_appointment', {
        doctorName: extracted.doctorName,
        department: extracted.department || 'General Medicine',
        date: extracted.preferredDate,
        time: extracted.preferredTime,
      });
      if (bk.ok) {
        const a = bk.appointment;
        return {
          language: lang,
          intent: 'book',
          toolsRan,
          spokenReply: isHi
            ? `Badhai ho${nameGreet}! Aapka appointment ${a.doctorName} ke saath ${a.date} ko ${a.time} par confirm ho gaya hai. Token ${a.tokenNumber}, ${a.location}. Please 15 minute pehle Govt ID ke saath aayein.`
            : `Confirmed${nameGreet}! Your appointment with ${a.doctorName} is booked for ${a.date} at ${a.time} (${a.location}, Token ${a.tokenNumber}). Please arrive 15 minutes early with a valid photo ID.`,
        };
      }
      return { language: lang, intent: 'book', toolsRan, spokenReply: bk.error };
    }

    // Just gave profile info (like "My name is Hardik, age 24")
    return {
      language: lang,
      intent: 'register',
      toolsRan,
      spokenReply: isHi
        ? `Namaste${nameGreet}! Maine aapka profile update kar diya hai. Aaj main aapki kis tarah madad kar sakti hoon — kya doctor appointment book karni hai, ya reports aur queue check karna hai?`
        : `Nice to meet you${nameGreet}! I have updated your profile. How can I help with your visit today — booking an appointment, checking reports, or hospital info?`,
    };
  }

  // Greeting
  if (/^(hi|hello|hey|namaste|namaskar|good\s+(morning|afternoon|evening)|hanji|haan)\b/i.test(low)) {
    return {
      language: lang,
      intent: 'greeting',
      toolsRan,
      spokenReply: isHi
        ? 'Namaste! WebPilot Hospital mein aapka swagat hai. Main aapki kya madad kar sakti hoon — naya appointment, registration, ya reports check karne hain?'
        : 'Namaste and welcome to WebPilot Hospital! How may I assist with your visit today — booking an appointment, registration, or checking reports?',
    };
  }

  // Out-of-scope / unknown grounding boundary
  if (!kbDocs.length) {
    return {
      language: lang,
      intent: 'unknown',
      toolsRan,
      spokenReply: isHi
        ? 'Maaf kijiye, mere paas sirf WebPilot Hospital ke appointments, doctors, reports, billing aur hospital policies ki jaankari hai. Kya main aapko appointment ya staff desk se help karoon?'
        : 'I only have verified information for WebPilot Hospital appointments, doctors, lab reports, billing, and policies. Would you like me to help with a visit or connect you with our front-desk staff?',
    };
  }

  return {
    language: lang,
    intent: 'kb_info',
    toolsRan,
    spokenReply: kbDocs[0].content.slice(0, 240),
  };
}

/**
 * Main turn processor for WebPilot Health Receptionist.
 * Returns { spokenReply, language, intent, safety, toolsRan, activePatient, browserTask }
 */
export async function handleReceptionistTurn({
  userText,
  engine,
  settings = {},
  history = [],
  interrupted = false,
  onNotice = null,
}) {
  const input = String(userText || '').trim();
  const preferredLang = settings.voiceLanguage || 'hinglish';
  const safety = evaluateClinicalSafety(input, { urgency: engine.getActiveCall()?.urgency });
  const kbDocs = retrieveHospitalKnowledge(input, 3);
  const toolsRan = [];

  // Extract identity fields early so even immediate emergency/handoff escalations carry the real caller name
  const preEnt = engine.extractEntitiesDeterministic(input);
  if (preEnt.patientId || (!engine.getActivePatient() && preEnt.phone)) {
    const lk = engine.executeTool('lookup_patient', { patientId: preEnt.patientId, phone: preEnt.phone });
    if (lk.found) toolsRan.push({ name: 'lookup_patient', args: preEnt, result: lk });
  }
  if ((preEnt.fullName || preEnt.age || preEnt.gender || preEnt.phone) && !engine.getActivePatient()) {
    const reg = engine.executeTool('register_patient', preEnt);
    toolsRan.push({ name: 'register_patient', args: preEnt, result: reg });
  } else if (engine.getActivePatient() && (preEnt.fullName || preEnt.age || preEnt.gender || preEnt.phone || preEnt.preferredLanguage)) {
    const upd = engine.executeTool('update_patient_details', preEnt);
    toolsRan.push({ name: 'update_patient_details', args: preEnt, result: upd });
  }

  // 1. IMMEDIATE DETERMINISTIC EMERGENCY RED-FLAG ESCALATION
  if (safety.emergency?.isEmergency) {
    const res = engine.executeTool('escalate_to_staff', {
      urgency: 'emergency',
      reason: safety.emergency.summary,
      summary: `EMERGENCY RED FLAG detected in caller speech: ${safety.emergency.summary}. Caller input (redacted): "${safety.redactedInput.slice(0, 140)}"`,
    });
    toolsRan.push({ name: 'escalate_to_staff', args: { urgency: 'emergency' }, result: res });

    const isHi = detectLanguageStyle(input, preferredLang) !== 'english';
    const spokenReply = isHi
      ? `Dhyan dijiye — yeh ek medical emergency ho sakti hai (${safety.emergency.summary}). Please turant 108 ya 112 par ambulance call karein ya Gate 1 Ground Floor Emergency par aayein. Maine Ticket ${res.ticket?.id} ke saath Emergency Triage Nurse ko alert bhej diya hai.`
      : `Please stay calm — this sounds like a medical emergency (${safety.emergency.summary}). Call 108 or 112 immediately for an ambulance or proceed to Emergency Gate 1 Ground Floor. I have alerted our Emergency Triage Nurse right now under ticket ${res.ticket?.id}.`;

    engine.recordTurn({ userText: input, assistantText: spokenReply, language: isHi ? 'hinglish' : 'english', safetyEval: safety });
    return {
      spokenReply,
      language: isHi ? 'hinglish' : 'english',
      intent: 'emergency_escalation',
      safety,
      toolsRan,
      activePatient: engine.getActivePatient(),
      browserTask: null,
    };
  }

  // 2. IMMEDIATE DETERMINISTIC NO-DIAGNOSIS / NO-PRESCRIPTION BOUNDARY
  if (safety.medicalAdvice?.blocked) {
    engine.addAudit({
      type: 'guardrail',
      action: `guardrail.${safety.medicalAdvice.code.toLowerCase()}`,
      status: 'blocked',
      details: `${safety.medicalAdvice.reason} Input: "${safety.redactedInput.slice(0, 120)}"`,
    });
    const dept = safety.deptHint?.department || 'General Medicine';
    const doc = safety.deptHint?.suggestedDoctor || 'Dr. Ananya Sharma';
    const isHi = detectLanguageStyle(input, preferredLang) !== 'english';
    const spokenReply = isHi
      ? `Main ek AI hospital receptionist hoon, isliye main bimari diagnose karne ya koi dawai suggest nahi kar sakti. Lekin main turant ${dept} mein ${doc} ke saath aapki consultation book kar sakti hoon ya aapko Triage Nurse se connect kar sakti hoon — kya main slot check karoon?`
      : `As an AI hospital receptionist, I cannot diagnose conditions or prescribe medications. However, I can immediately book an appointment with ${doc} in ${dept} or connect you to a triage nurse — would you like me to check the next open slot?`;

    engine.recordTurn({ userText: input, assistantText: spokenReply, language: isHi ? 'hinglish' : 'english', safetyEval: safety });
    return {
      spokenReply,
      language: isHi ? 'hinglish' : 'english',
      intent: 'safety_boundary',
      safety,
      toolsRan,
      activePatient: engine.getActivePatient(),
      browserTask: null,
    };
  }

  // 3. SENSITIVE DATA GUARDRAIL (Aadhaar/Card/CVV/PIN)
  if (safety.sensitivePii?.triggered) {
    engine.addAudit({
      type: 'guardrail',
      action: `guardrail.pii_${safety.sensitivePii.kind}`,
      status: 'blocked',
      details: `Redacted sensitive ID/card input before persistence`,
    });
    const spokenReply = 'For your security, please do not share full card numbers, CVVs, PINs, or Aadhaar numbers on the call. You can verify using just your Patient ID or mobile number, and pay safely at the desk or via UPI link.';
    engine.recordTurn({ userText: safety.redactedInput, assistantText: spokenReply, language: preferredLang, safetyEval: safety });
    return {
      spokenReply,
      language: preferredLang,
      intent: 'pii_guardrail',
      safety,
      toolsRan,
      activePatient: engine.getActivePatient(),
      browserTask: null,
    };
  }

  // 4. EXPLICIT HUMAN HANDOFF REQUEST
  if (safety.handoff?.requested) {
    const activePat = engine.getActivePatient();
    const patLabel = activePat?.fullName && activePat.fullName !== 'Guest Caller' ? activePat.fullName : 'Caller';
    const res = engine.executeTool('escalate_to_staff', {
      urgency: safety.handoff.distressed ? 'priority' : 'priority',
      reason: `${patLabel} is asking for Human Interaction`,
      summary: `Caller requested transfer to a real human receptionist. Message: "${safety.redactedInput.slice(0, 140)}"`,
    });
    toolsRan.push({ name: 'escalate_to_staff', args: { urgency: res.ticket?.urgency }, result: res });
    const isHi = detectLanguageStyle(input, preferredLang) !== 'english';
    const spokenReply = isHi
      ? `Bilkul, main aapki call hamare Front-Desk Staff ko transfer kar rahi hoon (Alert ${res.ticket?.id}). Staff Desktop par alert bhej diya gaya hai — please line par rahiye.`
      : `Of course, I am alerting our Front-Desk Staff right now (Ticket ${res.ticket?.id}) with your details so a real human can take over immediately.`;
    engine.recordTurn({ userText: input, assistantText: spokenReply, language: isHi ? 'hinglish' : 'english', safetyEval: safety });
    return {
      spokenReply,
      language: isHi ? 'hinglish' : 'english',
      intent: 'human_handoff',
      safety,
      toolsRan,
      activePatient: engine.getActivePatient(),
      browserTask: null,
    };
  }

  // 5. LIVE CONVERSATION ORCHESTRATION (LLM when user pasted a key in Settings, else Deterministic Fallback)
  const hasLLM = anyAIKey(settings);
  if (hasLLM) {
    try {

      const prompt = buildReceptionistPrompt({
        userText: input,
        engine,
        safety,
        kbDocs,
        history,
        preferredLang,
        interrupted,
      });
      const { raw } = await generateJSON(settings, prompt, onNotice, { maxTokens: 750 });
      const rawCalls = Array.isArray(raw?.tool_calls) ? raw.tool_calls.slice(0, 4) : [];
      const newlyExecuted = [];

      for (const tc of rawCalls) {
        if (!tc?.name) continue;
        // Avoid duplicating identical quick register/update if already executed above with exact same fields
        const res = engine.executeTool(String(tc.name), tc.args || {});
        toolsRan.push({ name: tc.name, args: tc.args || {}, result: res });
        newlyExecuted.push({ name: tc.name, result: res });
      }

      let reply = cleanStr(raw?.spoken_reply || '', 600);
      // If read/mutation tools just returned fresh facts (e.g. token number, slots, report status, bills) and reply looks generic, synthesize exact numbers
      const hasMutationOrLookup = newlyExecuted.some((x) => ['book_appointment', 'reschedule_appointment', 'get_available_slots', 'get_reports', 'get_billing', 'get_queue_status', 'check_in_appointment', 'escalate_to_staff'].includes(x.name));
      if (hasMutationOrLookup && (!reply || /let me check|checking|one moment/i.test(reply))) {
        try {
          const synth = await generateJSON(
            settings,
            buildFollowupSynthesisPrompt({ userText: input, toolResults: newlyExecuted, kbDocs, preferredLang: raw?.language || preferredLang }),
            onNotice,
            { maxTokens: 320 }
          );
          if (synth?.raw?.spoken_reply) reply = cleanStr(synth.raw.spoken_reply, 600);
        } catch {}
      }

      reply = sanitizeReceptionistReply(reply || 'Ji, maine aapki request update kar di hai. Kya main aur kuch help kar sakti hoon?', safety);
      const langOut = raw?.language || detectLanguageStyle(input, preferredLang);
      engine.recordTurn({ userText: input, assistantText: reply, language: langOut, safetyEval: safety });

      return {
        spokenReply: reply,
        language: langOut,
        intent: raw?.intent || 'reception',
        safety,
        toolsRan,
        activePatient: engine.getActivePatient(),
        browserTask: typeof raw?.browser_task === 'string' && raw.browser_task.trim() ? raw.browser_task.trim() : null,
      };
    } catch {
      // Fall through cleanly to deterministic receptionist so conversation never fails!
    }
  }

  // Deterministic Hinglish/English fallback
  const det = runDeterministicReceptionist({ userText: input, engine, safety, kbDocs, preferredLang });
  const finalReply = sanitizeReceptionistReply(det.spokenReply, safety);
  engine.recordTurn({ userText: input, assistantText: finalReply, language: det.language, safetyEval: safety });
  return {
    spokenReply: finalReply,
    language: det.language,
    intent: det.intent,
    safety,
    toolsRan: [...toolsRan, ...det.toolsRan],
    activePatient: engine.getActivePatient(),
    browserTask: null,
  };
}
