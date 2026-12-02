import { q, q1, run, tx, audit } from './db.js';
import { normalisePhone, ValidationError, id, nowIso } from './util.js';

/**
 * Client CSV import.
 *
 * Deliberate rules:
 * - `phone` is required. A name (full name, or first/last name) is required too; no name is invented.
 * - Existing phone numbers are skipped, never overwritten. Uncertain matches are not merged.
 * - WhatsApp consent is always imported as off. Marketing consent is taken only from an explicit
 *   `opt-in state` column, and the import time is recorded as consent_at.
 * - Rows that fail validation are reported, not silently dropped.
 */

const HEADER_ALIASES = {
  fullName: ['name', 'full_name', 'fullname', 'client_name', 'customer_name'],
  firstName: ['first_name', 'firstname', 'given_name', 'forename'],
  lastName: ['last_name', 'lastname', 'surname', 'family_name'],
  phone: ['phone', 'mobile', 'phone_number', 'mobile_number', 'telephone', 'tel', 'contact_number'],
  email: ['email', 'email_address', 'e_mail'],
  notes: ['notes', 'note', 'comments', 'comment'],
  optIn: ['opt_in_state', 'optin_state', 'opt_in', 'optin', 'marketing_opt_in', 'marketing_optin', 'opt_in_status', 'consent', 'consent_state'],
  gender: ['gender', 'sex'],
  language: ['language', 'preferred_language', 'lang'],
  dob: ['date_of_birth', 'dob', 'birthday', 'birth_date', 'birthdate'],
  birthMonth: ['birth_month', 'birthmonth', 'birthday_month', 'dob_month', 'month_of_birth'],
  birthDay: ['birth_day', 'birthday_day', 'dob_day', 'day_of_birth'],
  bookings: ['number_of_bookings', 'number_of_visits', 'bookings', 'visits', 'visit_count'],
  createdAt: ['created_date_time', 'created_datetime', 'created_date', 'created_at', 'joined_date', 'signup_date', 'customer_since'],
  address: ['address', 'address_line_1', 'address1', 'street'],
  tags: ['tags', 'tag'],
};

const MAX_ROWS = 2000;
const DETAIL_LIMIT = 50;

const clean = (value) => String(value ?? '').trim();
const normHeader = (value) => clean(value).replace(/^\uFEFF/, '').toLowerCase().replace(/[\s-]+/g, '_');

/** RFC-4180 style parser: quoted fields, escaped quotes, CRLF and newlines inside quotes. */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const delimiter = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1; } else { quoted = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else if (ch === '\r') {
      // handled by the following \n in CRLF; a lone CR is treated as a line break
      if (source[i + 1] !== '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => clean(cell) !== ''));
}

function buildHeaderMap(headers) {
  const found = new Map();
  headers.forEach((header, index) => {
    const key = normHeader(header);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (found.has(field)) continue;
      if (aliases.includes(key)) { found.set(field, index); return; }
    }
  });
  return found;
}

/** Compare phones across the common UK formats without changing what is stored. */
function phoneKey(value) {
  const n = normalisePhone(value);
  if (n.length === 12 && n.startsWith('44')) return `0${n.slice(2)}`;
  if (n.length === 10 && n.startsWith('7')) return `0${n}`;
  return n;
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
    && year >= 1900 && year <= 2100;
}

function parseFullDate(raw) {
  const s = clean(raw);
  let year; let month; let day;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) {
    [year, month, day] = s.split('-').map(Number);
  } else if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) {
    [year, month, day] = s.split('/').map(Number);
  } else if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(s)) {
    const parts = s.split(/[/-]/).map(Number);
    [day, month, year] = parts;
  } else {
    return { warning: 'date of birth not recognised (use YYYY-MM-DD or DD/MM/YYYY)' };
  }
  if (!validDate(year, month, day)) return { warning: 'date of birth is not a valid date' };
  return { value: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
}

function parseBirthFromParts(rawMonth, rawDay) {
  const monthText = clean(rawMonth);
  const dayText = clean(rawDay);
  if (!monthText && !dayText) return {};
  if (!monthText || !dayText) return { warning: 'birth month and birth day must both be supplied' };
  const month = Number(monthText);
  const day = Number(dayText);
  if (!Number.isInteger(month) || month < 1 || month > 12) return { warning: 'birth month is not valid' };
  if (!Number.isInteger(day) || day < 1 || day > 31 || !validDate(2000, month, day)) {
    return { warning: 'birth day is not valid for that month' };
  }
  return {
    value: `0000-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    warning: 'birth year not supplied; month/day stored for birthday reminders',
  };
}

function parseBirth(rawDob, rawMonth, rawDay) {
  const dob = clean(rawDob);
  if (dob) {
    const full = parseFullDate(dob);
    if (full.value) return full;
    const parts = parseBirthFromParts(rawMonth, rawDay);
    if (parts.value) return { value: parts.value, warning: `${full.warning}; used birth month/day instead` };
    return full;
  }
  return parseBirthFromParts(rawMonth, rawDay);
}

function parseOptIn(raw) {
  const s = clean(raw);
  if (!s) return { value: 0, explicit: false };
  const v = s.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(yes|y|true|1|opted in|opt in|single opt in|double opt in|subscribed|marketing|consent given|granted)$/.test(v)) {
    return { value: 1, explicit: true };
  }
  if (/^(no|n|false|0|opted out|opt out|unsubscribed|not subscribed|declined|withdrawn)$/.test(v)) {
    return { value: 0, explicit: true };
  }
  return { value: 0, explicit: true, warning: `opt-in state "${s}" not recognised; imported as opted out` };
}

function parseBookings(raw) {
  const s = clean(raw).replace(/,/g, '');
  if (!s) return { value: 0 };
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return { value: 0, warning: `number of bookings "${raw}" is not valid` };
  return { value: Math.min(100000, Math.floor(n)) };
}

function parseCreatedAt(raw) {
  const s = clean(raw);
  if (!s) return { value: nowIso() };
  let date = new Date(s.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) {
    const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s);
    if (m) {
      const [, day, month, year, hh = '0', mm = '0'] = m;
      date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hh), Number(mm)));
    }
  }
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2000 || date.getUTCFullYear() > 2100) {
    return { value: nowIso(), warning: `created date "${s}" not recognised; used import time` };
  }
  return { value: date.toISOString() };
}

function splitName(fullName) {
  const parts = clean(fullName).split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: '', lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

export function importClients({ csvText, updateExisting = false, actor = null, ip = '' } = {}) {
  const table = parseCsv(csvText);
  if (table.length < 2) {
    throw new ValidationError({ csv: 'CSV must have a header row and at least one data row' });
  }
  if (table.length - 1 > MAX_ROWS) {
    throw new ValidationError({ csv: `Please import at most ${MAX_ROWS} clients at a time` });
  }

  const headerMap = buildHeaderMap(table[0]);
  if (!headerMap.has('phone')) {
    throw new ValidationError({ csv: 'A phone column is required (accepted headers: phone, mobile, phone_number)' });
  }
  if (!headerMap.has('fullName') && !headerMap.has('firstName') && !headerMap.has('lastName')) {
    throw new ValidationError({ csv: 'A name column is required (name, first_name or last_name)' });
  }

  // One lookup table, shared across rows, to keep duplicate detection cheap and consistent.
  const existing = new Map();
  for (const customer of q('SELECT id, first_name, last_name, phone FROM customers')) {
    const key = phoneKey(customer.phone);
    if (key && !existing.has(key)) existing.set(key, customer);
  }

  const seenInFile = new Map();
  const errors = [];
  const warnings = [];
  const duplicates = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let optedIn = 0;
  let total = 0;

  const get = (row, field) => {
    const index = headerMap.get(field);
    return index === undefined ? '' : clean(row[index]);
  };

  tx(() => {
    for (let i = 1; i < table.length; i += 1) {
      const row = table[i];
      const line = i + 1;
      total += 1;

      const rawPhone = get(row, 'phone');
      const phone = normalisePhone(rawPhone);
      if (phone.length < 10 || phone.length > 15) {
        errors.push({ row: line, message: rawPhone ? `invalid phone "${rawPhone}"` : 'phone is required' });
        continue;
      }

      let firstName = get(row, 'firstName');
      let lastName = get(row, 'lastName');
      if (!firstName && !lastName) {
        const full = splitName(get(row, 'fullName'));
        firstName = full.firstName;
        lastName = full.lastName;
      }
      if (!firstName && !lastName) {
        errors.push({ row: line, message: 'name is required (name or first name)' });
        continue;
      }

      const email = get(row, 'email').toLowerCase();
      let safeEmail = email;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        safeEmail = '';
        warnings.push({ row: line, message: `email "${email}" ignored because it is not valid` });
      }

      const birth = parseBirth(get(row, 'dob'), get(row, 'birthMonth'), get(row, 'birthDay'));
      if (birth.warning) warnings.push({ row: line, message: birth.warning });

      const optIn = parseOptIn(get(row, 'optIn'));
      if (optIn.warning) warnings.push({ row: line, message: optIn.warning });

      const bookings = parseBookings(get(row, 'bookings'));
      if (bookings.warning) warnings.push({ row: line, message: bookings.warning });

      const createdAt = parseCreatedAt(get(row, 'createdAt'));
      if (createdAt.warning) warnings.push({ row: line, message: createdAt.warning });

      const key = phoneKey(phone);
      const inFile = seenInFile.get(key);
      if (inFile) {
        skipped += 1;
        if (duplicates.length < DETAIL_LIMIT) {
          duplicates.push({
            row: line,
            phone,
            name: `${inFile.first_name || ''} ${inFile.last_name || ''}`.trim() || 'Earlier row',
            existingId: inFile.id,
            reason: 'repeated in this file',
          });
        }
        continue;
      }

      const match = existing.get(key);
      if (match) {
        if (!updateExisting) {
          skipped += 1;
          if (duplicates.length < DETAIL_LIMIT) {
            duplicates.push({
              row: line,
              phone,
              name: `${match.first_name || ''} ${match.last_name || ''}`.trim() || 'Existing client',
              existingId: match.id,
              reason: 'already on file',
            });
          }
          continue;
        }

        const current = q1('SELECT * FROM customers WHERE id = ?', match.id);
        const sets = [];
        const params = [];
        const put = (column, value) => {
          if (value !== '' && value !== null && value !== undefined) {
            sets.push(`${column} = ?`);
            params.push(value);
          }
        };
        put('first_name', firstName);
        put('last_name', lastName);
        put('email', safeEmail);
        put('dob', birth.value);
        put('address', get(row, 'address'));
        put('tags', get(row, 'tags'));
        put('notes', get(row, 'notes'));
        put('gender', get(row, 'gender'));
        put('language', get(row, 'language'));
        if (bookings.value > Number(current.visit_count || 0)) put('visit_count', bookings.value);
        if (optIn.explicit) {
          sets.push('marketing_opt_in = ?', 'consent_at = ?');
          params.push(optIn.value, nowIso());
        }

        if (sets.length) {
          params.push(current.id);
          run(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`, ...params);
          updated += 1;
          if (optIn.value) optedIn += 1;
        } else {
          skipped += 1;
          if (duplicates.length < DETAIL_LIMIT) {
            duplicates.push({
              row: line,
              phone,
              name: `${current.first_name || ''} ${current.last_name || ''}`.trim() || 'Existing client',
              existingId: current.id,
              reason: 'no new values to apply',
            });
          }
        }
        continue;
      }

      const customerId = id('cus');
      try {
        run(
          `INSERT INTO customers (id, first_name, last_name, phone, email, dob, address, tags, notes,
             gender, language, whatsapp_opt_in, marketing_opt_in, consent_at,
             loyalty_points, total_spend_pence, visit_count, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,0,0,?,?)`,
          customerId, firstName, lastName, phone, safeEmail, birth.value || null,
          get(row, 'address'), get(row, 'tags'), get(row, 'notes'),
          get(row, 'gender'), get(row, 'language'), optIn.value,
          optIn.explicit ? nowIso() : null, bookings.value, createdAt.value,
        );
        const stored = q1('SELECT id, first_name, last_name, phone FROM customers WHERE id = ?', customerId);
        existing.set(key, stored);
        seenInFile.set(key, stored);
        if (optIn.value) optedIn += 1;
        created += 1;
      } catch (error) {
        errors.push({ row: line, message: error?.message || 'could not save this row' });
      }
    }
  });

  audit({
    actor,
    action: 'customer.import',
    entity: 'customer',
    detail: `CSV import: ${created} created, ${updated} updated, ${skipped} skipped, ${optedIn} opted in, ${errors.length} errors, ${warnings.length} warnings`,
    ip,
  });

  return {
    total,
    created,
    updated,
    skipped,
    optedIn,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors: errors.slice(0, DETAIL_LIMIT),
    warnings: warnings.slice(0, DETAIL_LIMIT),
    duplicates: duplicates.slice(0, DETAIL_LIMIT),
    truncated: {
      errors: errors.length > DETAIL_LIMIT,
      warnings: warnings.length > DETAIL_LIMIT,
      duplicates: duplicates.length > DETAIL_LIMIT,
    },
  };
}
