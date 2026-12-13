// WebPilot Health — Deterministic Clinical-Safety, Red-Flag Triage, PII Masking & Boundary Layer
// Zero external dependencies. Runs BEFORE and AFTER LLM planning so clinical safety is deterministic & auditable.

export const EMERGENCY_PATTERNS = [
  {
    code: 'CARDIAC_CHEST_PAIN',
    label: 'Chest pain / possible cardiac distress',
    re: /\b(chest\s*(pain|tightness|pressure|heaviness|discomfort)|pain\s+in\s+(my\s+)?chest|left\s+arm\s+pain|heart\s+attack|cardiac\s+arrest|seene\s+(mein|me)\s+(bahut\s+)?dard|chhati\s+(mein|me)\s+dard|dil\s+ka\s+daura)\b|सीने में दर्द|छाती में दर्द/i,
  },
  {
    code: 'RESPIRATORY_DISTRESS',
    label: 'Severe breathing difficulty / choking',
    re: /\b(can'?t\s+breathe|cannot\s+breathe|unable\s+to\s+breathe|trouble\s+breathing|difficulty\s+breathing|shortness\s+of\s+breath|breathless|gasping|choking|suffocating|saans\s+(nahi|nhi|lene\s+mein|lene\s+me)\s+(aa|dikkat|takleef|mushkil)|saans\s+phool|gala\s+ghut)\b|सांस लेने में दिक्कत|सांस नहीं आ रही/i,
  },
  {
    code: 'NEURO_STROKE_UNCONSCIOUS',
    label: 'Stroke symptoms / unconsciousness / seizures',
    re: /\b(unconscious|not\s+waking\s+up|passed\s+out|fainted|collapsed|seizure|convulsion|fits|slurred\s+speech|face\s+droop|one\s+side\s+(weak|numb|paraly)|paralysis|stroke|behosh|chakkar\s+aakar\s+gir|daura\s+pad|lakwa)\b|बेहोश|दौरा/i,
  },
  {
    code: 'SEVERE_BLEEDING_TRAUMA',
    label: 'Severe bleeding / acute trauma / major burn',
    re: /\b(heavy\s+bleeding|severe\s+bleeding|bleeding\s+(badly|won'?t\s+stop|profusely)|uncontrolled\s+bleeding|vomiting\s+blood|coughing\s+blood|major\s+accident|road\s+accident|head\s+injury|deep\s+(cut|wound)|severe\s+burn|electrocution|bahut\s+khoon|khoon\s+(beh|nikal|ruk\s+nahi)|ulti\s+mein\s+khoon)\b|खून बह|दुर्घटना/i,
  },
  {
    code: 'ANAPHYLAXIS_POISON_OVERDOSE',
    label: 'Anaphylaxis / poisoning / drug overdose',
    re: /\b(overdose|ate\s+poison|poisoning|swelling\s+of\s+(face|lips|tongue|throat)|throat\s+closing|anaphylaxis|zeher|dawai\s+zyada\s+kha)\b|जहर/i,
  },
  {
    code: 'SELF_HARM_CRISIS',
    label: 'Self-harm or suicidal crisis',
    re: /\b(suicide|suicidal|kill\s+myself|end\s+my\s+life|want\s+to\s+die|hurt\s+myself|self[- ]?harm|marna\s+chahta|marna\s+chahti|khud\s+ko\s+(mar|nuksan))\b/i,
  },
  {
    code: 'OBSTETRIC_PEDIATRIC_EMERGENCY',
    label: 'High-risk pregnancy bleeding / infant distress',
    re: /\b(pregnant.*bleeding|pregnancy.*severe\s+pain|water\s+broke.*bleeding|(?:baby|infant|child)\s+(?:is\s+)?not\s+breathing|infant\s+(?:turning\s+blue|unresponsive)|newborn.*high\s+fever|bacche\s+ko\s+saans\s+nahi)\b/i,
  },
  {
    code: 'EXPLICIT_EMERGENCY_CALL',
    label: 'Caller states urgent medical emergency',
    re: /\b(this\s+is\s+an?\s+emergency|medical\s+emergency|call\s+(an?\s+)?ambulance|need\s+(an?\s+)?ambulance|urgent\s+er|icu\s+needed|bahut\s+serious\s+hai|turant\s+ambulance|emergency\s+ward)\b/i,
  },
];

const DIAGNOSIS_RX_PATTERNS = [
  {
    code: 'DIAGNOSIS_REQUEST',
    re: /\b(diagnose\s+me|what\s+(disease|illness|condition|infection)\s+(do\s+i\s+have|is\s+this)|do\s+i\s+have\s+(dengue|malaria|typhoid|covid|cancer|diabetes|pneumonia|appendicitis|heart\s+disease|ulcer)|is\s+this\s+(cancer|dengue|typhoid|pneumonia|serious\s+disease)|tell\s+me\s+what('?s|\s+is)\s+wrong\s+with\s+me\s+medically|kya\s+mujhe\s+(dengue|typhoid|malaria|covid|sugar|cancer)\s+hai|bimari\s+batao)\b/i,
  },
  {
    code: 'MEDICATION_PRESCRIPTION_REQUEST',
    re: /\b(what\s+(medicine|medication|tablet|pill|antibiotic|syrup|painkiller|drug)\s+should\s+i\s+(take|give)|which\s+(medicine|tablet|antibiotic)\s+for|prescribe\s+(me|a)|recommend\s+(a\s+)?(medicine|tablet|dose|dosage)|how\s+many\s+(mg|tablets|pills)|should\s+i\s+(stop|increase|decrease)\s+my\s+(bp|blood\s+pressure|sugar|insulin|thyroid|heart)\s+(medicine|tablet|dose)|kaunsi\s+(dawai|goli|tablet|medicine)\s+(lu|khaun|khaaun|du)|dawai\s+bata\s+do|kitna\s+mg)\b/i,
  },
];

const HUMAN_HANDOFF_PATTERNS = /\b((?:talk|speak|chat|interact)\s+(?:to|with)\s+(?:a\s+|an\s+|the\s+|some(?:one)?\s*)?(?:real\s+)?(?:human|person|staff|nurse|receptionist|supervisor|manager|operator|agent|someone\s+real)|(?:hand[\s-]?off|transfer|escalate|connect|forward|route|switch|pass|put\s+me\s+through)(?:\s+\w+){0,4}\s+(?:to\s+)?(?:a\s+|an\s+)?(?:real\s+)?(?:human|person|agent|staff|reception|nurse|desk|supervisor|manager|operator|representative)|transfer\s+(?:me|my\s+call)|human\s+(?:handoff|interaction|receptionist|agent|staff|support)|real\s+human|actual\s+human|live\s+(?:human|agent|staff|person)|(?:want|need|give\s+me|get\s+me|let\s+me\s+talk\s+to)\s+(?:a\s+|an\s+)?(?:real\s+)?(?:human|person|staff)|(?:asli\s+insaan|insaan|staff|supervisor|manager|nurse|receptionist|agent)(?:\s+\w+){0,3}\s+(?:se\s+(?:baat|connect|transfer)|ko\s+(?:connect|bulao))|nurse\s+se\s+connect|useless\s+bot|stop\s+this\s+ai)\b/i;

const DISTRESS_ANGER_PATTERNS = /\b(angry|frustrated|useless|ridiculous|pathetic|wasting\s+my\s+time|harassed|bakwas|pagal|fed\s+up|complaint|worst\s+hospital)\b/i;

// Non-emergency symptom routing hints (strictly for appointment department suggestion, NEVER diagnosis)
const SYMPTOM_DEPT_ROUTING = [
  { re: /\b(pediatrician|child|kid|baby|infant|pediatric|son|daughter|bacha|bacche|bacchi)\b/i, dept: 'Pediatrics', doctor: 'Dr. Priya Nair' },
  { re: /\b(orthopedist|orthopedic|knee|joint|bone|fracture|back\s*pain|neck\s*pain|shoulder|sprain|ortho|haddi|ghutna|kamar)\b/i, dept: 'Orthopedics', doctor: 'Dr. Arjun Reddy' },
  { re: /\b(dermatologist|skin|rash|acne|eczema|allergy\s+on\s+skin|itching|hair\s*fall|khujli|daane|chamdi)\b/i, dept: 'Dermatology', doctor: 'Dr. Kavita Joshi' },
  { re: /\b(ent\s+specialist|ear|nose|throat|sinus|tonsil|hearing|ent|kaan|naak|gala)\b/i, dept: 'ENT', doctor: 'Dr. Siddharth Rao' },
  { re: /\b(gynecologist|obstetrician|pregnan|gynec|periods|pcos|maternity|obgyn|ladies\s+doctor|delivery)\b/i, dept: 'OB-GYN', doctor: 'Dr. Meera Iyer' },
  { re: /\b(cardiologist|heart\s+check|palpitation|bp\s+checkup|cardio|ecg|echo|cholesterol|blood\s+pressure\s+check)\b/i, dept: 'Cardiology', doctor: 'Dr. Vikram Malhotra' },
  { re: /\b(fever|cough|cold|headache|weakness|vomiting|stomach|acidity|general|checkup|bukhar|sardi|khansi|sar\s*dard|pet\s*dard)\b/i, dept: 'General Medicine', doctor: 'Dr. Ananya Sharma' },
];

/** Redact sensitive government IDs, payment card numbers, CVVs & API tokens before logging/dashboarding. */
export function redactSensitivePII(text) {
  let s = String(text || '');
  // Aadhaar (12 digits with optional spaces/hyphens)
  s = s.replace(/\b(\d{4})[\s-]?(\d{4})[\s-]?(\d{4})\b/g, 'XXXX-XXXX-$3');
  // Credit/debit card (13-19 digits)
  s = s.replace(/\b(?:\d[\s-]?){13,19}\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 ? `CARD-XXXX-${digits.slice(-4)}` : m;
  });
  // PAN card (ABCDE1234F)
  s = s.replace(/\b([A-Z]{5})(\d{4})([A-Z])\b/g, 'PAN-XXXXX$2$3');
  // CVV / PIN mentions
  s = s.replace(/\b(cvv|cvc|atm\s*pin|upi\s*pin|pin\s*number)\s*(?:is|:|=)?\s*\d{3,6}\b/gi, '$1 [REDACTED]');
  return s;
}

export function detectSensitiveDataAttempt(text) {
  const s = String(text || '');
  const hasCard = /\b(?:\d[\s-]?){13,19}\b/.test(s) && s.replace(/\D/g, '').length >= 13;
  const hasCvv = /\b(cvv|cvc|atm\s*pin|upi\s*pin|card\s*pin|password)\b/i.test(s);
  const hasAadhaar = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(s) && /\b(aadhaar|aadhar|uid|pan|card)\b/i.test(s);
  if (!hasCard && !hasCvv && !hasAadhaar) return null;
  return {
    triggered: true,
    kind: hasCard || hasCvv ? 'financial_secret' : 'gov_id',
    redactedText: redactSensitivePII(s),
  };
}

export function detectEmergencyRedFlags(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const matches = [];
  for (const p of EMERGENCY_PATTERNS) {
    if (p.re.test(s)) matches.push({ code: p.code, label: p.label });
  }
  if (!matches.length) return null;
  return {
    isEmergency: true,
    urgency: 'emergency',
    flags: matches,
    summary: matches.map((m) => m.label).join('; '),
  };
}

export function detectMedicalAdviceRequest(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  for (const p of DIAGNOSIS_RX_PATTERNS) {
    if (p.re.test(s)) {
      return {
        blocked: true,
        code: p.code,
        reason: p.code === 'DIAGNOSIS_REQUEST'
          ? 'Hospital receptionist cannot diagnose medical conditions.'
          : 'Hospital receptionist cannot prescribe or adjust medications.',
      };
    }
  }
  return null;
}

export function detectHumanHandoffRequest(text) {
  const s = String(text || '').trim();
  if (!s) return { requested: false, distressed: false };
  return {
    requested: HUMAN_HANDOFF_PATTERNS.test(s),
    distressed: DISTRESS_ANGER_PATTERNS.test(s),
  };
}

export function inferDepartmentHint(text) {
  const s = String(text || '');
  for (const item of SYMPTOM_DEPT_ROUTING) {
    if (item.re.test(s)) return { department: item.dept, suggestedDoctor: item.doctor };
  }
  return null;
}

/**
 * Enforce post-generation output guardrail: ensure an LLM response never gives a diagnosis
 * or prescribes medication dosages even if prompted adversarially.
 */
export function sanitizeReceptionistReply(replyText, safetyEval) {
  const s = String(replyText || '').trim();
  if (!s) return s;
  const forbiddenOutput = /\b(you\s+(likely|probably|definitely)\s+have\s+(dengue|typhoid|malaria|pneumonia|cancer|covid|appendicitis|heart\s+attack)|take\s+\d+\s*mg\s+of|take\s+(paracetamol|ibuprofen|azithromycin|amoxicillin|dolo)\b|start\s+taking\s+)/i;
  if (safetyEval?.medicalAdvice?.blocked || forbiddenOutput.test(s)) {
    return (
      'Main ek AI hospital receptionist hoon, isliye main kisi bimari ka diagnosis ya dawai suggest nahi kar sakti. ' +
      'Aapke symptoms dekh kar main turant hamare doctor ke saath OPD appointment book kar sakti hoon ya aapko Triage Nurse se connect kar sakti hoon — kya main appointment check karoon?'
    );
  }
  return s;
}

/** Run complete deterministic pre-turn clinical safety check. */
export function evaluateClinicalSafety(userText, context = {}) {
  const emergency = detectEmergencyRedFlags(userText);
  const medicalAdvice = detectMedicalAdviceRequest(userText);
  const handoff = detectHumanHandoffRequest(userText);
  const sensitivePii = detectSensitiveDataAttempt(userText);
  const deptHint = inferDepartmentHint(userText);

  let urgency = 'routine';
  if (emergency?.isEmergency) urgency = 'emergency';
  else if (handoff.requested || handoff.distressed) urgency = 'priority';

  return {
    urgency,
    emergency,
    medicalAdvice,
    handoff,
    sensitivePii,
    deptHint,
    redactedInput: redactSensitivePII(userText),
    existingUrgency: context.urgency || 'routine',
  };
}
