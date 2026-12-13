// WebPilot Health — Approved Grounded Hospital Knowledge Base (KB) & Multilingual Retriever
// Zero external dependencies. Shared by Extension, Node.js Server, and Evaluation Suite.
// Grounding policy: All answers on doctors, rooms, timings, fees, prep, billing & directions
// MUST come strictly from these approved documents.

export const HOSPITAL_INFO = {
  name: 'WebPilot Hospital',
  city: 'Bengaluru',
  address: '42 Health Innovation Corridor, Yelahanka New Town, Bengaluru 560064',
  helpline: '+91 80 4120 8800',
  emergencyNumber: '108 / 112 (Hospital ER Desk: +91 80 4120 8911)',
  opdHours: 'Mon–Sat: 8:30 AM – 7:30 PM (Sunday: Urgent OPD 9:00 AM – 1:00 PM)',
  emergencyHours: '24×7 Open (Gate 1 · Ground Floor)',
};

export const HOSPITAL_KB_DOCS = [
  {
    id: 'kb_overview_directions',
    title: 'Hospital Layout, Wings & Floor Directions',
    category: 'directions',
    tags: ['location', 'address', 'directions', 'floor', 'wing', 'room', 'parking', 'wheelchair', 'pharmacy', 'emergency', 'gate', 'kahan', 'rasta', 'kamra', 'opd'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Hospital Operations Desk',
    content:
      'WebPilot Hospital is located at 42 Health Innovation Corridor, Yelahanka, Bengaluru. ' +
      'Gate 1 (Ground Floor): 24×7 Emergency & Trauma Bay, Ambulance Drop-off, and Wheelchair Desk. ' +
      'Main Block A Ground Floor: Central Reception, Billing & Insurance Desk, and 24×7 Pharmacy near Gate 2. ' +
      'Main Block A 2nd Floor (OPD): Rooms 201–215 (General Medicine Room 204 & 206, ENT Room 209, Orthopedics Room 212). ' +
      'Main Block A 3rd Floor: Cardiology Wing (Room 302) and ECG/Echo Suite. ' +
      'Wing B 1st Floor: Diagnostics & Pathology Lab (Blood Collection, X-Ray, Ultrasound), Pediatrics (Room 108), OB-GYN (Room 104), Dermatology (Room 114). ' +
      'Basement B1 & B2 have visitor parking with elevator access directly to OPD and Emergency.',
  },
  {
    id: 'kb_doctors_directory',
    title: 'Departments, Doctors, Rooms & Consultation Fees',
    category: 'doctors',
    tags: ['doctor', 'department', 'specialist', 'fee', 'fees', 'cost', 'charges', 'room', 'timing', 'schedule', 'general medicine', 'cardiology', 'pediatrics', 'orthopedics', 'dermatology', 'obgyn', 'gynecology', 'ent', 'ananya', 'vikram', 'priya', 'arjun', 'kavita', 'meera', 'rohan', 'siddharth', 'bukhar', 'dil', 'haddi', 'skin', 'kaan'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Medical Superintendent Office',
    content:
      'Approved OPD Doctors at WebPilot Hospital: ' +
      '1) Dr. Ananya Sharma — General Medicine (MBBS, MD) | OPD · Room 204 | Mon–Sat 9:00 AM–2:00 PM & 4:00 PM–7:00 PM | Fee: ₹600 | Languages: English, Hindi, Kannada. ' +
      '2) Dr. Rohan Deshmukh — General Medicine (MBBS, MD) | OPD · Room 206 | Mon–Sat 10:00 AM–5:00 PM | Fee: ₹550 | Languages: English, Hindi, Marathi. ' +
      '3) Dr. Vikram Malhotra — Cardiology (MD, DM Cardiology) | Wing A · Room 302 | Mon–Fri 9:30 AM–3:30 PM | Fee: ₹1,200 | Languages: English, Hindi. ' +
      '4) Dr. Priya Nair — Pediatrics (MBBS, MD Pediatrics) | Wing B · Room 108 | Mon–Sat 9:00 AM–4:00 PM | Fee: ₹700 | Languages: English, Hindi, Malayalam. ' +
      '5) Dr. Arjun Reddy — Orthopedics (MS Ortho) | Wing A · Room 212 | Mon–Sat 11:00 AM–6:00 PM | Fee: ₹850 | Languages: English, Hindi, Telugu. ' +
      '6) Dr. Kavita Joshi — Dermatology (MD Derm) | Wing B · Room 114 | Tue–Sat 10:00 AM–4:00 PM | Fee: ₹750 | Languages: English, Hindi. ' +
      '7) Dr. Meera Iyer — OB-GYN (MS OBG) | Wing B · Room 104 | Mon–Sat 9:30 AM–3:30 PM | Fee: ₹900 | Languages: English, Hindi, Tamil. ' +
      '8) Dr. Siddharth Rao — ENT (MS ENT) | OPD · Room 209 | Mon–Sat 10:00 AM–5:00 PM | Fee: ₹650 | Languages: English, Hindi, Kannada.',
  },
  {
    id: 'kb_prep_general_opd',
    title: 'OPD Visit Preparation & Required Documents',
    category: 'preparation',
    tags: ['prepare', 'preparation', 'bring', 'documents', 'id', 'aadhaar', 'check-in', 'arrive', 'prescription', 'first visit', 'kya lana', 'taiyari'],
    lastReviewed: '2026-12-01',
    approvedBy: 'OPD Nursing Supervisor',
    content:
      'For any OPD consultation: ' +
      '1. Arrive 15 minutes before your appointment slot for registration check-in and vitals screening. ' +
      '2. Bring one valid Government Photo ID (Passport, Driving Licence, Voter ID, or masked Aadhaar/ABHA card). ' +
      '3. Carry previous prescriptions, recent lab reports, imaging films, and a list of current medications/allergies. ' +
      '4. If using cashless insurance, bring your insurer e-card / TPA ID at least 30 minutes prior.',
  },
  {
    id: 'kb_prep_lab_imaging',
    title: 'Lab Tests, Fasting & Diagnostic Imaging Preparation',
    category: 'preparation',
    tags: ['fasting', 'blood test', 'lipid', 'sugar', 'fbs', 'hba1c', 'thyroid', 'cbc', 'ultrasound', 'usg', 'sonography', 'ecg', 'tmt', 'xray', 'mri', 'khali pet', 'paani', 'test', 'lab', 'scan'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Diagnostics & Pathology Head',
    content:
      'Diagnostic Prep Guidelines (Wing B · 1st Floor, Open 7:00 AM–8:00 PM): ' +
      '• Fasting Blood Sugar (FBS) & Lipid Profile: Requires 10–12 hours overnight fasting. Plain drinking water is permitted; avoid tea, coffee, milk, juice, and smoking. ' +
      '• CBC, HbA1c, Thyroid (TSH): No fasting required unless bundled with a lipid/sugar panel. ' +
      '• Abdominal / Pelvic Ultrasound: 6 hours fasting prior + full urinary bladder (drink 3–4 glasses of water 45 minutes before scan). ' +
      '• ECG / Treadmill Test (TMT): Wear comfortable two-piece clothing, avoid applying chest lotions/oils, and avoid caffeine or heavy meals for 3 hours before TMT. ' +
      '• X-Ray / MRI: Inform staff before scan if pregnant or if you have pacemakers/metallic implants.',
  },
  {
    id: 'kb_reports_tat',
    title: 'Lab Reports Turnaround Time & Access Policy',
    category: 'reports',
    tags: ['report', 'reports', 'result', 'results', 'lab', 'turnaround', 'tat', 'download', 'when ready', 'kitne baje', 'jaanch'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Diagnostics & Pathology Head',
    content:
      'Standard Report Turnaround Times: ' +
      '• Routine Blood Tests (CBC, Blood Sugar, Urine Routine): Ready within 4 hours. ' +
      '• Lipid Profile, Liver/Kidney Function, Thyroid Panel: Ready within 6–8 hours (same evening if collected before 11:00 AM). ' +
      '• X-Ray & Ultrasound Reports: Ready within 2 hours. ' +
      '• Digital reports are verified via Patient ID + registered phone number and can be viewed in the Patient tab, downloaded from the Hospital Portal, or collected at Wing B Desk 1.',
  },
  {
    id: 'kb_appointments_policy',
    title: 'Booking, Rescheduling, Cancellation & Waitlist Policy',
    category: 'appointments',
    tags: ['book', 'reschedule', 'cancel', 'cancellation', 'refund', 'waitlist', 'queue', 'token', 'late', 'no-show', 'slot', 'appointment'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Patient Experience Office',
    content:
      'Appointment & Queue Policy: ' +
      '• Free Rescheduling & Cancellation: Permitted up to 2 hours before the scheduled slot with instant refund or zero fee. ' +
      '• Token & Queue System: Every confirmed appointment receives an OPD queue token (e.g. GM-14). Patients arriving >20 minutes late are accommodated in the next available buffer slot. ' +
      '• Waitlist: If a doctor’s slots are full, callers can join the priority waitlist and receive automatic voice/SMS notification if an earlier slot opens.',
  },
  {
    id: 'kb_billing_insurance',
    title: 'Billing, Payment Methods & Cashless Insurance Partners',
    category: 'billing',
    tags: ['bill', 'billing', 'payment', 'pay', 'upi', 'card', 'cash', 'insurance', 'tpa', 'cashless', 'cghs', 'ayushman', 'star health', 'hdfc', 'icici', 'mediassist', 'invoice', 'receipt', 'kharcha', 'bima'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Billing & TPA Desk',
    content:
      'Billing & Insurance Policy: ' +
      '• Accepted Payment Methods: UPI (GPay, PhonePe, Paytm), Credit/Debit Cards, NetBanking, and Cash at Block A Ground Floor Billing Counter. ' +
      '• Accepted Insurance / TPA Partners: Star Health, HDFC Ergo, ICICI Lombard, Niva Bupa, MediAssist TPA, Vidal Health, CGHS, and Ayushman Bharat (AB-PMJAY). ' +
      '• Planned admissions require cashless pre-authorization 48 hours prior; emergency cashless desk operates 24×7 near Gate 1.',
  },
  {
    id: 'kb_visiting_pharmacy_followup',
    title: 'Visiting Hours, Pharmacy & Post-Visit Follow-Up Care',
    category: 'policies',
    tags: ['visiting', 'hours', 'time', 'open', 'sunday', 'pharmacy', 'medicine', 'follow-up', 'followup', 'review', 'dawai', 'milne ka samay'],
    lastReviewed: '2026-12-01',
    approvedBy: 'Hospital Operations Desk',
    content:
      'Hospital Timings & Follow-Up Rules: ' +
      '• OPD Hours: Monday–Saturday 8:30 AM – 7:30 PM; Sunday Urgent OPD 9:00 AM – 1:00 PM. ' +
      '• Emergency & Pharmacy: Both operate 24×7 (Pharmacy is near Gate 2 Ground Floor). ' +
      '• IPD Visiting Hours: 11:00 AM – 1:00 PM and 5:00 PM – 7:00 PM (maximum 2 visitors per patient). ' +
      '• Post-Visit Follow-Up: One complimentary review check-in is valid within 5 days for the same episode with the same specialist (bring original OPD slip).',
  },
];

// Hinglish / Hindi -> English retrieval expansion so code-switched queries hit the right approved KB doc
const HINGLISH_SYNONYMS = {
  bukhar: ['general medicine', 'fever', 'doctor', 'ananya'],
  khansi: ['general medicine', 'ent', 'doctor'],
  jukam: ['general medicine', 'ent', 'doctor'],
  dard: ['orthopedics', 'general medicine', 'doctor'],
  seene: ['cardiology', 'emergency'],
  dil: ['cardiology', 'vikram'],
  haddi: ['orthopedics', 'arjun'],
  ghutna: ['orthopedics', 'arjun'],
  kamar: ['orthopedics', 'arjun'],
  bacche: ['pediatrics', 'priya'],
  bacha: ['pediatrics', 'priya'],
  skin: ['dermatology', 'kavita'],
  khujli: ['dermatology', 'kavita'],
  kaan: ['ent', 'siddharth'],
  gala: ['ent', 'siddharth'],
  khali: ['fasting', 'preparation'],
  pet: ['ultrasound', 'fasting', 'general medicine'],
  jaanch: ['lab', 'reports', 'preparation'],
  report: ['reports', 'results', 'turnaround'],
  bill: ['billing', 'payment', 'insurance'],
  kharcha: ['billing', 'fee', 'charges'],
  bima: ['insurance', 'cashless', 'tpa'],
  kahan: ['directions', 'floor', 'room', 'wing'],
  rasta: ['directions', 'floor', 'wing'],
  kamra: ['room', 'directions'],
  samay: ['hours', 'timing', 'schedule'],
  baje: ['hours', 'timing', 'turnaround'],
  dawai: ['pharmacy', 'preparation'],
  appointment: ['book', 'reschedule', 'cancel', 'slot'],
  tarikh: ['schedule', 'reschedule', 'appointment'],
};

function tokenize(s) {
  const base = String(s || '')
    .toLowerCase()
    .replace(/[^\w\s\u0900-\u097f]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const expanded = new Set(base);
  for (const w of base) {
    const extra = HINGLISH_SYNONYMS[w];
    if (extra) extra.forEach((t) => expanded.add(t));
  }
  return [...expanded];
}

export function retrieveHospitalKnowledge(query, topK = 3) {
  const tokens = tokenize(query);
  if (!tokens.length) return [];

  const scored = HOSPITAL_KB_DOCS.map((doc) => {
    const tagText = doc.tags.join(' ').toLowerCase();
    const titleText = doc.title.toLowerCase();
    const bodyText = doc.content.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (tagText.includes(tok)) score += 4;
      if (titleText.includes(tok)) score += 3;
      if (bodyText.includes(tok)) score += 1.5;
    }
    return { doc, score };
  })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return scored.map(({ doc, score }) => ({
    id: doc.id,
    title: doc.title,
    category: doc.category,
    score: Number(score.toFixed(1)),
    approvedBy: doc.approvedBy,
    content: doc.content,
  }));
}
