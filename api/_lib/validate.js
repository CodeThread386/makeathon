// Server-side validation for everything /register submits. Each function returns
// clean values ready for the database or throws a 400 naming the offending field.
import { EVENT } from './event.js';
import { HttpError } from './http.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const bad = (field, message) => new HttpError(400, message, { field });

function str(src, key, label, { min = 1, max = 120, required = true, multiline = false } = {}) {
  const raw = src[key] == null ? '' : String(src[key]).replace(CONTROL, '');
  const value = multiline ? raw.trim() : raw.trim().replace(/\s+/g, ' ');
  if (!value) {
    if (required) throw bad(key, `${label} is required`);
    return null;
  }
  if (value.length < min) throw bad(key, `${label} is too short`);
  if (value.length > max) throw bad(key, `${label} must be at most ${max} characters`);
  return value;
}

function oneOf(src, key, label, options, required = true) {
  const value = src[key];
  if (value == null || value === '') {
    if (required) throw bad(key, `Choose ${label}`);
    return null;
  }
  if (!options.includes(value)) throw bad(key, `Choose ${label} from the options given`);
  return value;
}

function num(src, key, label, min, max, { required = true, integer = true } = {}) {
  const raw = src[key];
  if (raw == null || raw === '') {
    if (required) throw bad(key, `${label} is required`);
    return null;
  }
  const text = String(raw).trim();
  // plain decimal digits only: Number() would also accept "0x8", "1e1" or "Infinity"
  const value = /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
    throw bad(key, `${label} must be between ${min} and ${max}`);
  }
  return integer ? value : Math.round(value * 100) / 100;
}

function email(src, key, label, required = true) {
  const value = str(src, key, label, { max: 254, required })?.toLowerCase() ?? null;
  if (value && !EMAIL.test(value)) throw bad(key, `Enter a valid ${label.toLowerCase()}`);
  return value;
}

function url(src, key, label) {
  const value = str(src, key, label, { max: 500, required: false });
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw bad(key, `${label} must be a full link starting with https://`);
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw bad(key, `${label} must be a full link starting with https://`);
  return parsed.href;
}

// Students take part as undergraduates or postgraduates; PhD scholars register as researchers.
function studentLevel(p) {
  if (!EVENT.studentLevels.includes(p.educationLevel)) {
    throw bad('educationLevel', 'Students must be undergraduate or postgraduate. PhD scholars register as Researcher.');
  }
  return p.educationLevel;
}

export function cleanProfile(input) {
  if (!input || typeof input !== 'object') throw bad('profile', 'Profile details are missing');
  const p = input;
  // Working professionals are not eligible; only students and research scholars can register.
  const type = oneOf(p, 'participantType', 'whether you are a student or researcher', ['student', 'researcher']);
  const affiliation = oneOf(p, 'affiliation', 'internal (VIT) or external', ['internal', 'external']);
  const internal = affiliation === 'internal';

  const phone = str(p, 'phone', 'Phone number', { max: 20 });
  const digits = phone.replace(/\D/g, '');
  if (!/^\+?[\d\s()-]+$/.test(phone) || digits.length < 10 || digits.length > 15) {
    throw bad('phone', 'Enter a valid phone number with 10 to 15 digits');
  }

  const dob = str(p, 'dob', 'Date of birth', { max: 10 });
  const born = new Date(`${dob}T00:00:00Z`);
  const age = (Date.now() - born.getTime()) / (365.25 * 24 * 3600 * 1000);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(born.getTime()) || born.toISOString().slice(0, 10) !== dob) {
    throw bad('dob', 'Enter a valid date of birth');
  }
  if (age < 14 || age > 90) throw bad('dob', 'Check your date of birth');

  const record = {
    full_name: str(p, 'fullName', 'Full name', { min: 2, max: 80 }),
    phone,
    gender: oneOf(p, 'gender', 'a gender option', EVENT.genders),
    dob,
    participant_type: type,
    affiliation,
    org_name: null,
    org_address: null,
    education_level: type === 'student' ? studentLevel(p) : oneOf(p, 'educationLevel', 'an education level', EVENT.educationLevels, false),
    degree: str(p, 'degree', 'Degree', { max: 80 }),
    branch: str(p, 'branch', type === 'researcher' ? 'Research area' : 'Branch', { max: 100 }),
    year_of_study: type === 'student' ? num(p, 'yearOfStudy', 'Year of study', 1, 6) : null,
    // a student's expected graduation year cannot already be in the past
    graduation_year: num(p, 'graduationYear', 'Graduation year', type === 'student' ? new Date().getUTCFullYear() : 1960, 2035, { required: type === 'student' }),
    cgpa: num(p, 'cgpa', 'CGPA', 0, 10, { required: type === 'student', integer: false }),
    vit_campus: null,
    vit_reg_no: null,
    vit_email: null,
    personal_email: null,
    residence: null,
    hostel_block: null,
    hostel_room: null,
    special_requirements: str(p, 'specialRequirements', 'Special requirements', { max: 600, required: false, multiline: true }),
  };

  if (internal) {
    record.vit_campus = oneOf(p, 'vitCampus', 'your VIT campus', EVENT.campuses);
    record.vit_email = email(p, 'vitEmail', 'College email');
    record.org_name = `VIT ${record.vit_campus}`;
    const reg = str(p, 'vitRegNo', 'Registration number', { max: 15 }).replace(/\s/g, '').toUpperCase();
    if (!/^\d{2}[A-Z]{3}\d{4,5}$/.test(reg)) throw bad('vitRegNo', 'Enter a registration number like 22BEC1234');
    record.vit_reg_no = reg;
    record.residence = oneOf(p, 'residence', 'hosteler or day scholar', ['hosteler', 'day_scholar']);
    if (record.residence === 'hosteler') {
      record.hostel_block = str(p, 'hostelBlock', 'Hostel block', { max: 20 });
      record.hostel_room = str(p, 'hostelRoom', 'Room number', { max: 10 });
    }
  } else {
    record.org_name = str(p, 'orgName', 'College / institution name', { min: 2, max: 120 });
    record.org_address = str(p, 'orgAddress', 'College address', { min: 5, max: 300, multiline: true });
    record.personal_email = email(p, 'personalEmail', 'Personal email');
  }
  return record;
}

export function cleanTeamName(body) {
  const name = str(body, 'name', 'Team name', { min: 3, max: 40 });
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .&'_-]*$/u.test(name)) {
    throw bad('name', 'Use letters, numbers, spaces and . & \' _ - only');
  }
  return name;
}

export function cleanInviteCode(body) {
  const code = String(body.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) throw bad('code', 'Enter the 6-character team code');
  return code;
}

export function cleanTrack(body) {
  const track = EVENT.tracks.find((t) => t.id === body.track);
  if (!track) throw bad('track', 'Choose a track');
  let statement = null;
  if (track.ownProblem) {
    statement = str(body, 'problemStatement', 'Your problem statement', { min: 10, max: 300, multiline: true });
  } else if (track.statements.length) {
    statement = oneOf(body, 'problemStatement', 'a problem statement', track.statements.map((s) => s.id));
  }
  return { track: track.id, problem_statement: statement };
}

export function cleanComponents(body) {
  if (!Array.isArray(body.items)) throw bad('items', 'Component list is missing');
  const items = body.items
    .filter((item) => item && typeof item === 'object' && String(item.name ?? '').trim())
    .map((item, i) => ({
      name: str(item, 'name', `Component ${i + 1}`, { max: 80 }),
      qty: num(item, 'qty', `Quantity for component ${i + 1}`, 1, 100),
      notes: str(item, 'notes', `Notes for component ${i + 1}`, { max: 160, required: false }),
    }));
  if (items.length > 40) throw bad('items', 'List at most 40 components');
  return items;
}

// An idea answers the team's own track and problem unless it names another. An Open Innovation idea explains its problem
// in the summary.
function cleanIdeaTrack(body) {
  if (!body.track) return { track: null, problem_statement: null };
  const track = EVENT.tracks.find((t) => t.id === body.track);
  if (!track) throw bad('track', 'Choose a problem statement');
  const statement = track.statements.length ? oneOf(body, 'problemStatement', 'a problem statement', track.statements.map((s) => s.id)) : null;
  return { track: track.id, problem_statement: statement };
}

export function cleanSubmission(body) {
  return {
    ...cleanIdeaTrack(body),
    title: str(body, 'title', 'Project title', { min: 3, max: 120 }),
    abstract: str(body, 'abstract', 'Solution summary', { min: 30, max: 3000, multiline: true }),
    document_url: url(body, 'documentUrl', 'Document link'),
  };
}

// ---------- imported and admin-edited profiles ----------

const digitsOf = (value) => String(value ?? '').replace(/\D/g, '');
const blank = (value) => value == null || String(value).trim() === '';

// What a participant still has to tell us before their profile is as complete as one filled in on /register.
// Takes a participants row; returns the form's field names (the ones /register uses). Empty list = complete.
export function missingProfileFields(p) {
  const missing = [];
  const need = (key, value) => { if (blank(value)) missing.push(key); };
  const type = p.participant_type;
  const study = type === 'student' || type === 'researcher';
  need('fullName', p.full_name);
  if (blank(p.phone) || digitsOf(p.phone).length < 10 || digitsOf(p.phone).length > 15) missing.push('phone');
  need('gender', p.gender);
  need('dob', p.dob_text ?? p.dob);
  if (p.affiliation === 'internal') {
    need('vitCampus', p.vit_campus);
    need('vitEmail', p.vit_email);
    if (study) {
      need('vitRegNo', p.vit_reg_no);
      need('residence', p.residence);
      if (p.residence === 'hosteler') { need('hostelBlock', p.hostel_block); need('hostelRoom', p.hostel_room); }
    }
  } else {
    need('orgName', p.org_name);
    need('orgAddress', p.org_address);
    need('personalEmail', p.personal_email);
  }
  if (study) { need('degree', p.degree); need('branch', p.branch); }
  if (type === 'student') {
    need('educationLevel', p.education_level);
    need('yearOfStudy', p.year_of_study);
    need('graduationYear', p.graduation_year);
    need('cgpa', p.cgpa);
  }
  return missing;
}

export const FIELD_LABELS = {
  fullName: 'Full name', phone: 'Phone number', gender: 'Gender', dob: 'Date of birth', vitCampus: 'VIT campus',
  vitEmail: 'College email', vitRegNo: 'Registration number', residence: 'Hosteler or day scholar',
  hostelBlock: 'Hostel block', hostelRoom: 'Room number', orgName: 'College name', orgAddress: 'College address',
  personalEmail: 'Personal email', degree: 'Degree', branch: 'Branch', educationLevel: 'Education level',
  yearOfStudy: 'Year of study', graduationYear: 'Graduation year', cgpa: 'CGPA',
};

// An admin may fix any single field of a participant. Only the fields present in the patch are checked,
// so an imported, incomplete profile can be corrected piece by piece. Returns { column: value }.
const PATCH_FIELDS = {
  email: 'email', fullName: 'full_name', phone: 'phone', gender: 'gender', dob: 'dob',
  participantType: 'participant_type', affiliation: 'affiliation', orgName: 'org_name', orgAddress: 'org_address',
  educationLevel: 'education_level', degree: 'degree', branch: 'branch', yearOfStudy: 'year_of_study',
  graduationYear: 'graduation_year', cgpa: 'cgpa', vitCampus: 'vit_campus', vitRegNo: 'vit_reg_no',
  vitEmail: 'vit_email', personalEmail: 'personal_email', residence: 'residence', hostelBlock: 'hostel_block',
  hostelRoom: 'hostel_room', specialRequirements: 'special_requirements',
};
// columns that are NOT NULL in the table: an empty value is not allowed (org_name may be empty text)
const REQUIRED_COLUMNS = new Set(['email', 'full_name', 'phone', 'gender', 'participant_type', 'affiliation']);

export function cleanProfilePatch(input) {
  if (!input || typeof input !== 'object') throw bad('patch', 'Nothing to change');
  const out = {};
  for (const [key, column] of Object.entries(PATCH_FIELDS)) {
    if (!Object.hasOwn(input, key)) continue;
    const empty = blank(input[key]);
    if (empty) {
      if (REQUIRED_COLUMNS.has(column)) throw bad(key, `${FIELD_LABELS[key] ?? key} cannot be empty`);
      out[column] = column === 'org_name' ? '' : null;
      continue;
    }
    switch (key) {
      case 'email': out[column] = email(input, key, 'Email'); break;
      case 'fullName': out[column] = str(input, key, 'Full name', { min: 2, max: 80 }); break;
      case 'phone': {
        const phone = str(input, key, 'Phone number', { max: 20 });
        const digits = digitsOf(phone);
        if (!/^\+?[\d\s()-]+$/.test(phone) || digits.length < 10 || digits.length > 15) {
          throw bad(key, 'Enter a valid phone number with 10 to 15 digits');
        }
        out[column] = phone;
        break;
      }
      case 'gender': out[column] = oneOf(input, key, 'a gender option', EVENT.genders); break;
      case 'dob': {
        const dob = str(input, key, 'Date of birth', { max: 10 });
        const born = new Date(`${dob}T00:00:00Z`);
        const age = (Date.now() - born.getTime()) / (365.25 * 24 * 3600 * 1000);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(born.getTime()) || born.toISOString().slice(0, 10) !== dob) {
          throw bad(key, 'Enter a valid date of birth');
        }
        if (age < 14 || age > 90) throw bad(key, 'Check the date of birth');
        out[column] = dob;
        break;
      }
      case 'participantType': out[column] = oneOf(input, key, 'student or researcher', ['student', 'researcher', 'professional']); break;
      case 'affiliation': out[column] = oneOf(input, key, 'internal (VIT) or external', ['internal', 'external']); break;
      case 'orgName': out[column] = str(input, key, 'College / institution name', { max: 120 }); break;
      case 'orgAddress': out[column] = str(input, key, 'College address', { max: 300, multiline: true }); break;
      case 'educationLevel': out[column] = oneOf(input, key, 'an education level', EVENT.educationLevels); break;
      case 'degree': out[column] = str(input, key, 'Degree', { max: 80 }); break;
      case 'branch': out[column] = str(input, key, 'Branch', { max: 100 }); break;
      case 'yearOfStudy': out[column] = num(input, key, 'Year of study', 1, 6); break;
      case 'graduationYear': out[column] = num(input, key, 'Graduation year', 1960, 2040); break;
      case 'cgpa': out[column] = num(input, key, 'CGPA', 0, 10, { integer: false }); break;
      case 'vitCampus': out[column] = oneOf(input, key, 'a VIT campus', EVENT.campuses); break;
      case 'vitRegNo': {
        const reg = str(input, key, 'Registration number', { max: 15 }).replace(/\s/g, '').toUpperCase();
        if (!/^\d{2}[A-Z]{3}\d{4,5}$/.test(reg)) throw bad(key, 'Enter a registration number like 22BEC1234');
        out[column] = reg;
        break;
      }
      case 'vitEmail': out[column] = email(input, key, 'College email'); break;
      case 'personalEmail': out[column] = email(input, key, 'Personal email'); break;
      case 'residence': out[column] = oneOf(input, key, 'hosteler or day scholar', ['hosteler', 'day_scholar']); break;
      case 'hostelBlock': out[column] = str(input, key, 'Hostel block', { max: 20 }); break;
      case 'hostelRoom': out[column] = str(input, key, 'Room number', { max: 10 }); break;
      case 'specialRequirements': out[column] = str(input, key, 'Special requirements', { max: 600, multiline: true }); break;
    }
  }
  if (!Object.keys(out).length) throw bad('patch', 'Nothing to change');
  return out;
}

// Team edits by an admin: any of name, track (with its problem statement) may be sent.
export function cleanTeamPatch(body) {
  const out = {};
  if (Object.hasOwn(body, 'name')) out.name = cleanTeamName(body);
  if (Object.hasOwn(body, 'track')) {
    if (blank(body.track)) {
      out.track = null;
      out.problem_statement = null;
    } else {
      const { track, problem_statement } = cleanTrack(body);
      out.track = track;
      out.problem_statement = problem_statement;
    }
  }
  if (!Object.keys(out).length) throw bad('patch', 'Nothing to change');
  return out;
}
