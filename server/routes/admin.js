import { Router } from 'express';
import {
  q, q1, run, tx, audit, getSetting, setSetting, allSettings, SETTING_DEFAULTS, customerFtsReady,
} from '../db.js';
import { requireAuth, requireRole, ROLES } from '../auth.js';
import { availability, rotaConflicts, shiftOverlap, nextAvailableDate } from '../scheduling.js';
import {
  createBooking, getAppointment, listAppointments, setStatus, reschedule,
  recordPayment, dashboard, report, upsertCustomer,
} from '../bookings.js';
import {
  queue, sendNotification, markSent, broadcast, segmentCustomers, SEGMENTS,
  whatsappMode, buildLink, template,
} from '../whatsapp.js';
import {
  requireFields, HttpError, ValidationError, normalisePhone, todayIn, addDays,
  startOfWeek, zonedDate, zonedToUtc, utcToZoned, dayRange, csv, nowIso, money, pick, id,
} from '../util.js';
import { publicSite } from './public.js';
import {
  listPlans, getPlan, listPurchases, getPurchase, purchasePackage, recordPackagePayment,
  cancelPurchase, redeemSession, customerPackages, salesReport, upcomingBirthdays,
  birthdaysInMonth, runBirthdayJob,
} from '../packages.js';
import { importClients } from '../client-import.js';
import { importServices, getServiceCsvTemplate, getServiceExcelXmlTemplate } from '../service-import.js';
import { generateQRCode } from '../packages.js';
import {
  importCustomers, importBookings, listImports, getImport, listMappings,
  confirmMapping, rejectMapping, mergeCustomers,
} from '../treatwell.js';

export const adminRouter = Router();

adminRouter.use(requireAuth);

const tz = () => getSetting('salon.timezone') || 'Europe/London';
const canDesk = requireRole('owner', 'manager', 'reception');
const canManage = requireRole('owner', 'manager');
const canOwner = requireRole('owner');

/* ══ dashboard ═══════════════════════════════════════════════════════════ */

adminRouter.get('/dashboard', (req, res) => {
  const date = String(req.query.date || todayIn(tz()));
  const data = dashboard(date);
  data.birthdays = upcomingBirthdays(7);
  data.teamSales = salesReport({ date });
  res.json(data);
});

adminRouter.get('/search', (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) return res.json({ customers: [], appointments: [] });
  const like = `%${term}%`;
  const search = customerSearch(term);
  const customerWhere = search ? search.sql : '1=0';
  const customerParams = search ? search.params : [];
  const apptWhere = search ? `(a.reference LIKE ? OR ${search.sql})` : 'a.reference LIKE ?';
  const apptParams = search ? [like, ...search.params] : [like];
  res.json({
    customers: q(`SELECT c.id, c.first_name, c.last_name, c.phone, c.tags FROM customers c
                  WHERE ${customerWhere} LIMIT 8`, ...customerParams),
    appointments: q(`SELECT a.id, a.reference, a.start_at, a.status, c.first_name, c.last_name
                     FROM appointments a JOIN customers c ON c.id = a.customer_id
                     WHERE ${apptWhere}
                     ORDER BY a.start_at DESC LIMIT 8`, ...apptParams),
  });
});

/* ══ appointments ════════════════════════════════════════════════════════ */

adminRouter.get('/appointments', (req, res) => {
  const { from, to, staffId, status, q: search } = req.query;
  const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 2000);
  res.json(listAppointments({
    from: from || undefined, to: to || undefined, staffId: staffId || undefined,
    status: status || undefined, q: search || undefined, limit,
  }));
});

/* Desk availability: walk-ins may use the free time still left today. */
adminRouter.get('/availability', (req, res, next) => {
  const serviceIds = String(req.query.serviceIds || '').split(',').map((s) => s.trim()).filter(Boolean);
  const staffId = req.query.staffId || 'any';
  const date = String(req.query.date || todayIn(tz()));
  if (!serviceIds.length) return next(new HttpError(422, 'validation_failed', 'serviceIds is required'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return next(new HttpError(422, 'validation_failed', 'date must be YYYY-MM-DD'));
  res.json(availability({ serviceIds, staffId, date, ignoreNotice: true }));
});

adminRouter.get('/calendar', (req, res) => {
  const from = String(req.query.from || todayIn(tz()));
  const to = String(req.query.to || from);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) {
    throw new ValidationError({ from: 'invalid date range' });
  }
  const startIso = dayRange(from, tz()).start;
  const endIso = new Date(Date.parse(dayRange(to, tz()).end) - 1).toISOString();
  const appointments = listAppointments({ from: startIso, to: endIso, limit: 2000 })
    .filter((a) => a.status !== 'cancelled');
  const waitlist = q(
    `SELECT w.*, c.first_name, c.last_name, c.phone, c.email,
            s.name AS service_name, st.name AS staff_name
     FROM waitlist w
     JOIN customers c ON c.id = w.customer_id
     LEFT JOIN services s ON s.id = w.service_id
     LEFT JOIN staff st ON st.id = w.staff_id
     WHERE w.status = 'waiting' AND w.from_date <= ? AND w.to_date >= ?
     ORDER BY w.created_at ASC`, to, from,
  );
  res.json({
    from,
    to,
    staff: q('SELECT * FROM staff WHERE active = 1 ORDER BY sort_order'),
    appointments,
    shifts: q('SELECT * FROM shifts WHERE work_date BETWEEN ? AND ? ORDER BY start_time', from, to),
    timeOff: q(
      `SELECT * FROM time_off WHERE status != 'declined' AND end_date >= ? AND start_date <= ?
       ORDER BY start_date`, from, to,
    ),
    hours: q('SELECT * FROM opening_hours ORDER BY weekday'),
    waitlist,
    blocks: q(
      `SELECT b.*, s.name AS staff_name, s.colour AS staff_colour
       FROM calendar_blocks b JOIN staff s ON s.id = b.staff_id
       WHERE b.block_date BETWEEN ? AND ? ORDER BY b.block_date, b.start_time`,
      from, to,
    ),
  });
});

adminRouter.get('/blocks', (req, res) => {
  const from = String(req.query.from || todayIn(tz()));
  const to = String(req.query.to || from);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) {
    throw new ValidationError({ from: 'invalid date range' });
  }
  res.json({
    blocks: q(
      `SELECT b.*, s.name AS staff_name, s.colour AS staff_colour
       FROM calendar_blocks b JOIN staff s ON s.id = b.staff_id
       WHERE b.block_date BETWEEN ? AND ? ORDER BY b.block_date, b.start_time`, from, to,
    ),
  });
});

adminRouter.post('/blocks', canDesk, (req, res) => {
  const body = req.body || {};
  const staffId = String(body.staffId || '');
  const member = q1('SELECT id, name FROM staff WHERE id = ? AND active = 1', staffId);
  if (!member) throw new ValidationError({ staffId: 'Choose an active staff member' });

  const entries = (Array.isArray(body.entries) ? body.entries : [body]).slice(0, 40);
  if (!entries.length) throw new ValidationError({ entries: 'Add at least one block' });

  const repeat = body.repeat && typeof body.repeat === 'object' ? body.repeat : null;
  const count = repeat ? Math.min(12, Math.max(1, Math.floor(Number(repeat.count) || 1))) : 1;
  const stepDays = repeat?.frequency === 'fortnightly' ? 14 : 7;
  const reason = String(body.reason || '').slice(0, 200);

  const created = [];
  const skipped = [];
  for (const entry of entries) {
    const date = String(entry.date || '');
    const start = String(entry.start || '');
    const end = String(entry.end || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError({ date: 'Choose a date' });
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) {
      throw new ValidationError({ start: 'Choose a start and end time' });
    }
    if (end <= start) throw new ValidationError({ end: 'End time must be after the start time' });

    for (let i = 0; i < count; i += 1) {
      const day = addDays(date, stepDays * i);
      const startIso = zonedToUtc(day, start, tz()).toISOString();
      const endIso = zonedToUtc(day, end, tz()).toISOString();
      const appointment = q1(
        `SELECT id FROM appointments
         WHERE staff_id = ? AND status != 'cancelled' AND start_at < ? AND end_at > ?`,
        staffId, endIso, startIso,
      );
      if (appointment) {
        skipped.push({ date: day, start, end, reason: 'overlaps an appointment' });
        continue;
      }
      const clash = q1(
        `SELECT id FROM calendar_blocks
         WHERE staff_id = ? AND block_date = ? AND start_time < ? AND end_time > ?`,
        staffId, day, end, start,
      );
      if (clash) {
        skipped.push({ date: day, start, end, reason: 'overlaps another block' });
        continue;
      }
      const blockId = id('blk');
      run(
        `INSERT INTO calendar_blocks (id, staff_id, block_date, start_time, end_time, reason, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        blockId, staffId, day, start, end, reason, req.user?.id || null, nowIso(),
      );
      created.push({ id: blockId, date: day, start, end, staffId, staffName: member.name });
    }
  }

  if (!created.length) {
    throw new HttpError(409, 'block_conflict', skipped[0] ? `Could not block that time: it ${skipped[0].reason}.` : 'Could not create the block.');
  }

  audit({
    actor: req.user,
    action: 'calendar.block',
    entity: 'calendar_block',
    entityId: created[0].id,
    detail: `${member.name}: ${created.length} block${created.length === 1 ? '' : 's'}${reason ? ` (${reason})` : ''}`,
    ip: req.ip,
  });
  res.status(201).json({ created, skipped });
});

adminRouter.delete('/blocks/:id', canDesk, (req, res) => {
  const block = q1('SELECT * FROM calendar_blocks WHERE id = ?', req.params.id);
  if (!block) throw new HttpError(404, 'not_found', 'Block not found');
  run('DELETE FROM calendar_blocks WHERE id = ?', block.id);
  audit({
    actor: req.user, action: 'calendar.block.delete', entity: 'calendar_block',
    entityId: block.id, detail: `${block.block_date} ${block.start_time}-${block.end_time}`, ip: req.ip,
  });
  res.json({ ok: true });
});

adminRouter.get('/appointments/export.csv', canManage, (req, res) => {
  const rows = listAppointments({ from: req.query.from, to: req.query.to, limit: 2000 });
  const body = csv(rows, [
    { label: 'Reference', get: (r) => r.reference },
    { label: 'Date', get: (r) => r.date },
    { label: 'Start', get: (r) => r.time },
    { label: 'End', get: (r) => r.endTime },
    { label: 'Client', get: (r) => `${r.first_name} ${r.last_name}` },
    { label: 'Phone', get: (r) => r.phone },
    { label: 'Staff', get: (r) => r.staff_name },
    { label: 'Services', get: (r) => r.items.map((i) => i.name_snapshot).join(' + ') },
    { label: 'Status', get: (r) => r.status },
    { label: 'Total', get: (r) => (r.total_pence / 100).toFixed(2) },
    { label: 'Paid', get: (r) => (r.paid_pence / 100).toFixed(2) },
  ]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="appointments.csv"');
  res.send(body);
});

adminRouter.get('/appointments/:id', (req, res, next) => {
  const appointment = getAppointment(req.params.id);
  if (!appointment) return next(new HttpError(404, 'not_found', 'Booking not found'));
  res.json({ appointment });
});

adminRouter.post('/appointments', canDesk, (req, res) => {
  const body = req.body || {};
  requireFields(body, { start: { required: true }, serviceIds: { required: true } });
  const customer = body.customer || {};
  if (body.customerId) {
    const existing = q1('SELECT * FROM customers WHERE id = ?', body.customerId);
    if (!existing) throw new HttpError(404, 'not_found', 'Client not found');
    Object.assign(customer, {
      firstName: customer.firstName || existing.first_name,
      lastName: customer.lastName || existing.last_name,
      phone: customer.phone || existing.phone,
      email: customer.email || existing.email,
    });
  }
  requireFields(customer, { firstName: { required: true }, phone: { required: true, type: 'phone' } });

  const result = createBooking({
    serviceIds: body.serviceIds,
    staffId: body.staffId || 'any',
    start: body.start,
    customer,
    notes: body.notes || '',
    internalNotes: body.internalNotes || '',
    source: body.source || 'admin',
    status: body.status || 'confirmed',
    depositPence: Math.round(Number(body.depositPence) || 0),
    depositMethod: body.depositMethod || '',
    actor: req.user,
    ip: req.ip,
    allowNow: true,
  });
  res.status(201).json(result);
});

adminRouter.patch('/appointments/:id', canDesk, (req, res) => {
  const body = req.body || {};
  const a = q1('SELECT * FROM appointments WHERE id = ?', req.params.id);
  if (!a) throw new HttpError(404, 'not_found', 'Booking not found');
  const moving = body.start || body.staffId || body.serviceIds;
  if (moving) {
    res.json({ appointment: reschedule(req.params.id, {
      start: body.start || a.start_at,
      staffId: body.staffId || a.staff_id,
      serviceIds: body.serviceIds || null,
      actor: req.user, ip: req.ip, allowNow: true,
    }) });
    return;
  }
  const allowed = ['notes', 'internal_notes'];
  const map = { notes: 'notes', internalNotes: 'internal_notes' };
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined && allowed.includes(col)) {
      run(`UPDATE appointments SET ${col} = ?, updated_at = ? WHERE id = ?`, String(body[key]).slice(0, 2000), nowIso(), req.params.id);
    }
  }
  audit({ actor: req.user, action: 'appointment.update', entity: 'appointment', entityId: req.params.id, ip: req.ip });
  res.json({ appointment: getAppointment(req.params.id) });
});

adminRouter.post('/appointments/:id/status', (req, res) => {
  const { status, reason = '' } = req.body || {};
  if (!status) throw new ValidationError({ status: 'required' });
  const a = q1('SELECT * FROM appointments WHERE id = ?', req.params.id);
  if (!a) throw new HttpError(404, 'not_found', 'Booking not found');
  if (req.user.role === 'staff' && a.staff_id !== req.user.staffId) {
    throw new HttpError(403, 'forbidden', 'You can only update your own appointments.');
  }
  res.json({ appointment: setStatus(req.params.id, status, { reason, actor: req.user, ip: req.ip }) });
});

adminRouter.post('/appointments/:id/payment', canDesk, (req, res) => {
  const { amountPence, method = 'card' } = req.body || {};
  requireFields(req.body || {}, { amountPence: { required: true, type: 'int', min: 0 } });
  res.json({ appointment: recordPayment(req.params.id, { amountPence, method, actor: req.user, ip: req.ip }) });
});

adminRouter.delete('/appointments/:id', canManage, (req, res) => {
  const existing = q1('SELECT * FROM appointments WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Appointment not found');
  tx(() => {
    run('DELETE FROM appointment_items WHERE appointment_id = ?', req.params.id);
    run('DELETE FROM appointments WHERE id = ?', req.params.id);
  });
  audit({ actor: req.user, action: 'appointment.delete', entity: 'appointment', entityId: req.params.id, detail: existing.reference, ip: req.ip });
  res.json({ ok: true, message: 'Appointment deleted' });
});

/* ══ clients ═════════════════════════════════════════════════════════════ */

const SEGMENT_WHERE = {
  all: '1=1',
  vip: "tags LIKE '%VIP%'",
  colour: "tags LIKE '%Colour%' OR formula_notes != ''",
  nails: "tags LIKE '%Nails%'",
  new: "created_at >= ?",
  lapsed: "last_visit_at IS NOT NULL AND last_visit_at < ?",
  marketing: 'marketing_opt_in = 1',
  consent: 'whatsapp_opt_in = 0',
};

const CUSTOMER_SORTS = {
  name: 'c.first_name COLLATE NOCASE, c.last_name COLLATE NOCASE, c.id',
  last_name: 'c.last_name COLLATE NOCASE, c.first_name COLLATE NOCASE, c.id',
  recent: 'c.created_at DESC, c.id',
  last_visit: 'c.last_visit_at DESC, c.id',
  spend: 'c.total_spend_pence DESC, c.id',
  visits: 'c.visit_count DESC, c.id',
};

/**
 * Build a customer search condition. FTS5 trigram handles substring search
 * once the term has at least three characters; shorter terms use LIKE.
 */
function customerSearch(term) {
  const value = String(term || '').trim();
  if (!value) return null;
  const parts = value.split(/\s+/).filter(Boolean);
  if (parts.length && parts.every((part) => part.length >= 3) && customerFtsReady()) {
    const match = parts.map((part) => `"${part.replace(/"/g, '""')}"`).join(' AND ');
    return {
      sql: 'c.id IN (SELECT id FROM customer_search WHERE customer_search MATCH ?)',
      params: [match],
    };
  }
  const like = `%${value}%`;
  return {
    sql: '(c.first_name LIKE ? OR c.last_name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?)',
    params: [like, like, like, like],
  };
}

adminRouter.get('/customers', (req, res) => {
  const term = String(req.query.q || '').trim();
  const segment = String(req.query.segment || 'all');
  const sort = CUSTOMER_SORTS[req.query.sort] ? String(req.query.sort) : 'name';
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);

  const where = [];
  const params = [];
  const clause = SEGMENT_WHERE[segment] || SEGMENT_WHERE.all;
  if (segment === 'new') params.push(addDays(todayIn(tz()), -30));
  if (segment === 'lapsed') params.push(addDays(todayIn(tz()), -90));
  where.push(clause);
  const search = customerSearch(term);
  if (search) {
    where.push(search.sql);
    params.push(...search.params);
  }
  const whereSql = where.join(' AND ');

  const total = q1(`SELECT COUNT(*) AS n FROM customers c WHERE ${whereSql}`, ...params)?.n || 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * limit;
  const rows = q(
    `SELECT c.*, s.name AS preferred_staff_name
     FROM customers c LEFT JOIN staff s ON s.id = c.preferred_staff_id
     WHERE ${whereSql}
     ORDER BY ${CUSTOMER_SORTS[sort]}
     LIMIT ? OFFSET ?`,
    ...params, limit, offset,
  );

  const from = total ? offset + 1 : 0;
  const to = total ? Math.min(offset + rows.length, total) : 0;
  res.json({
    customers: rows,
    pagination: {
      page: currentPage, limit, total, totalPages, from, to,
      hasPrev: currentPage > 1,
      hasNext: offset + rows.length < total,
    },
    sort,
    segments: Object.keys(SEGMENTS).concat(['consent']),
  });
});

adminRouter.get('/customers/export.csv', canDesk, (req, res) => {
  const rows = q('SELECT * FROM customers ORDER BY first_name');
  const body = csv(rows, [
    { label: 'First name', get: (r) => r.first_name },
    { label: 'Last name', get: (r) => r.last_name },
    { label: 'Phone', get: (r) => r.phone },
    { label: 'Email', get: (r) => r.email },
    { label: 'Gender', get: (r) => r.gender || '' },
    { label: 'Language', get: (r) => r.language || '' },
    { label: 'Tags', get: (r) => r.tags },
    { label: 'Visits', get: (r) => r.visit_count },
    { label: 'Spend', get: (r) => (r.total_spend_pence / 100).toFixed(2) },
    { label: 'Last visit', get: (r) => r.last_visit_at || '' },
    { label: 'WhatsApp opt-in', get: (r) => (r.whatsapp_opt_in ? 'yes' : 'no') },
    { label: 'Marketing opt-in', get: (r) => (r.marketing_opt_in ? 'yes' : 'no') },
  ]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="clients.csv"');
  res.send(body);
});

adminRouter.post('/customers/import', canDesk, (req, res) => {
  const { csvText, updateExisting } = req.body || {};
  if (!csvText || typeof csvText !== 'string') {
    throw new ValidationError({ csvText: 'required' });
  }
  res.json(importClients({ csvText, actor: req.user, ip: req.ip, updateExisting: updateExisting === true }));
});

adminRouter.get('/customers/:id', (req, res, next) => {
  const customer = q1(`SELECT c.*, s.name AS preferred_staff_name FROM customers c
                       LEFT JOIN staff s ON s.id = c.preferred_staff_id WHERE c.id = ?`, req.params.id);
  if (!customer) return next(new HttpError(404, 'not_found', 'Client not found'));

  // Generate QR code if missing
  if (!customer.qr_code) {
    const qr = generateQRCode();
    run('UPDATE customers SET qr_code = ? WHERE id = ?', qr, customer.id);
    customer.qr_code = qr;
  }
  const appointments = q(
    `SELECT a.*, s.name AS staff_name, s.colour AS staff_colour FROM appointments a
     JOIN staff s ON s.id = a.staff_id WHERE a.customer_id = ? ORDER BY a.start_at DESC`, customer.id,
  );
  for (const a of appointments) {
    a.items = q('SELECT * FROM appointment_items WHERE appointment_id = ?', a.id);
    a.date = zonedDate(a.start_at, tz());
    a.time = utcToZoned(a.start_at, tz()).time;
  }
  const notifications = q(
    'SELECT * FROM notifications WHERE customer_id = ? ORDER BY created_at DESC LIMIT 30', customer.id,
  );
  const upcoming = appointments.filter((a) => new Date(a.start_at) > new Date() && a.status !== 'cancelled')
    .sort((x, y) => new Date(x.start_at) - new Date(y.start_at))[0] || null;
  res.json({ customer, appointments, notifications, upcoming });
});

adminRouter.post('/customers', canDesk, (req, res) => {
  const body = req.body || {};
  requireFields(body, {
    firstName: { required: true, maxLen: 60 },
    phone: { required: true, type: 'phone' },
    email: { type: 'email' },
  });
  const phone = normalisePhone(body.phone);
  if (q1('SELECT id FROM customers WHERE phone = ?', phone)) {
    throw new HttpError(409, 'duplicate_phone', 'A client with that phone number already exists.');
  }
  const cid = id('cus');
  run(
    `INSERT INTO customers (id,first_name,last_name,phone,email,dob,address,tags,preferred_staff_id,
       allergies,formula_notes,notes,gender,language,whatsapp_opt_in,marketing_opt_in,consent_at,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    cid, body.firstName, body.lastName || '', phone, body.email || '', body.dob || null,
    body.address || '', body.tags || '', body.preferredStaffId || null,
    body.allergies || '', body.formulaNotes || '', body.notes || '',
    body.gender || '', body.language || '',
    body.whatsappOptIn === false ? 0 : 1, body.marketingOptIn ? 1 : 0, nowIso(), nowIso(),
  );
  audit({ actor: req.user, action: 'customer.create', entity: 'customer', entityId: cid, detail: body.firstName, ip: req.ip });
  res.status(201).json({ customer: q1('SELECT * FROM customers WHERE id = ?', cid) });
});

adminRouter.patch('/customers/:id', canDesk, (req, res) => {
  const body = req.body || {};

  if (!existing) throw new HttpError(404, 'not_found', 'Client not found');
  const map = {
    firstName: 'first_name', lastName: 'last_name', email: 'email', dob: 'dob',
    address: 'address', tags: 'tags', preferredStaffId: 'preferred_staff_id',
    allergies: 'allergies', formulaNotes: 'formula_notes', notes: 'notes',
    gender: 'gender', language: 'language',
  };
  const sets = [];
  const params = [];
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined) { sets.push(`${col} = ?`); params.push(body[key] === '' ? null : String(body[key])); }
  }
  if (body.phone !== undefined) {
    const phone = normalisePhone(body.phone);
    if (phone.length < 10) throw new ValidationError({ phone: 'invalid' });
    const clash = q1('SELECT id FROM customers WHERE phone = ? AND id != ?', phone, req.params.id);
    if (clash) throw new HttpError(409, 'duplicate_phone', 'Another client already has that number.');
    sets.push('phone = ?'); params.push(phone);
  }
  if (body.whatsappOptIn !== undefined) {
    sets.push('whatsapp_opt_in = ?'); params.push(body.whatsappOptIn ? 1 : 0);
    sets.push('consent_at = ?'); params.push(nowIso());
  }
  if (body.marketingOptIn !== undefined) {
    sets.push('marketing_opt_in = ?'); params.push(body.marketingOptIn ? 1 : 0);
    sets.push('consent_at = ?'); params.push(nowIso());
  }
  if (!sets.length) return res.json({ customer: existing });
  params.push(req.params.id);
  run(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`, ...params);
  audit({ actor: req.user, action: 'customer.update', entity: 'customer', entityId: req.params.id, ip: req.ip });
  res.json({ customer: q1('SELECT * FROM customers WHERE id = ?', req.params.id) });
});

adminRouter.delete('/customers/:id', canManage, (req, res) => {
  const existing = q1('SELECT * FROM customers WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Client not found');
  tx(() => {
    run('DELETE FROM notifications WHERE customer_id = ?', req.params.id);
    run('DELETE FROM waitlist WHERE customer_id = ?', req.params.id);
    run('DELETE FROM appointment_items WHERE appointment_id IN (SELECT id FROM appointments WHERE customer_id = ?)', req.params.id);
    run('DELETE FROM appointments WHERE customer_id = ?', req.params.id);

    run('DELETE FROM package_redemptions WHERE purchase_id IN (SELECT id FROM package_purchases WHERE customer_id = ?)', req.params.id);
    run('DELETE FROM package_purchases WHERE customer_id = ?', req.params.id);
    run('DELETE FROM treatwell_mappings WHERE local_customer_id = ?', req.params.id);
    run('DELETE FROM customers WHERE id = ?', req.params.id);
  });
  audit({ actor: req.user, action: 'customer.delete', entity: 'customer', entityId: req.params.id, detail: `${existing.first_name} ${existing.last_name}`, ip: req.ip });
  res.json({ ok: true, message: 'Client deleted' });
});



adminRouter.post('/customers/bulk-delete', canManage, (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) {
    throw new ValidationError({ ids: 'Please provide client IDs to delete.' });
  }
  let deleted = 0;
  tx(() => {
    for (const cid of ids) {
      run('DELETE FROM notifications WHERE customer_id = ?', cid);
      run('DELETE FROM waitlist WHERE customer_id = ?', cid);
      run('DELETE FROM appointment_items WHERE appointment_id IN (SELECT id FROM appointments WHERE customer_id = ?)', cid);
      run('DELETE FROM appointments WHERE customer_id = ?', cid);

      run('DELETE FROM package_redemptions WHERE purchase_id IN (SELECT id FROM package_purchases WHERE customer_id = ?)', cid);
    run('DELETE FROM package_purchases WHERE customer_id = ?', cid);
    run('DELETE FROM customers WHERE id = ?', cid);
      deleted += 1;
    }
  });
  audit({ actor: req.user, action: 'customer.bulk_delete', entity: 'customer', detail: `Bulk deleted ${deleted} clients`, ip: req.ip });
  res.json({ ok: true, deleted, message: `Successfully deleted ${deleted} client(s).` });
});

/* ══ services ════════════════════════════════════════════════════════════ */

function normaliseServiceOptions(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  raw.slice(0, 20).forEach((row, index) => {
    const name = String(row?.name || '').trim().slice(0, 60);
    const duration = Math.round(Number(row?.durationMin));
    const price = Math.round(Number(row?.pricePence));
    const saleRaw = row?.salePricePence;
    const sale = saleRaw === null || saleRaw === undefined || saleRaw === '' ? null : Math.round(Number(saleRaw));
    if (!name && !price && !duration) return;
    if (!name) throw new ValidationError({ options: `Pricing option ${index + 1} needs a name` });
    if (!Number.isFinite(duration) || duration < 5 || duration > 480) {
      throw new ValidationError({ options: `Pricing option ${index + 1} needs a duration between 5 and 480 minutes` });
    }
    if (!Number.isFinite(price) || price < 0) {
      throw new ValidationError({ options: `Pricing option ${index + 1} needs a valid price` });
    }
    if (sale !== null && (!Number.isFinite(sale) || sale < 0)) {
      throw new ValidationError({ options: `Pricing option ${index + 1} has an invalid sale price` });
    }
    out.push({ name, duration_min: duration, price_pence: price, sale_price_pence: sale, sort_order: index });
  });
  return out;
}

function writeServiceOptions(serviceId, options) {
  run('DELETE FROM service_options WHERE service_id = ?', serviceId);
  for (const option of options) {
    run(
      `INSERT INTO service_options (id, service_id, name, duration_min, price_pence, sale_price_pence, sort_order, created_at)
       VALUES (?,?,?,?,?,?,?,?)`,
      id('svo'), serviceId, option.name, option.duration_min, option.price_pence,
      option.sale_price_pence, option.sort_order, nowIso(),
    );
  }
}

function writeServiceTeam(serviceId, staffIds) {
  run('DELETE FROM staff_skills WHERE service_id = ?', serviceId);
  for (const staffId of [...new Set(staffIds)]) {
    if (q1('SELECT id FROM staff WHERE id = ?', staffId)) {
      run('INSERT OR IGNORE INTO staff_skills (staff_id, service_id) VALUES (?,?)', staffId, serviceId);
    }
  }
}

adminRouter.get('/services', (req, res) => {
  const services = q(
    `SELECT s.*, o.title AS offer_title, o.kind AS offer_kind, o.value AS offer_value,
            o.active AS offer_active, o.starts_on AS offer_starts_on, o.ends_on AS offer_ends_on
     FROM services s LEFT JOIN offers o ON o.id = s.discount_offer_id
     ORDER BY s.sort_order, s.name`,
  );
  const skills = q('SELECT staff_id, service_id FROM staff_skills');
  const options = q('SELECT * FROM service_options ORDER BY sort_order, name');
  for (const svc of services) {
    svc.staffIds = skills.filter((s) => s.service_id === svc.id).map((s) => s.staff_id);
    svc.options = options.filter((o) => o.service_id === svc.id);
    if (!svc.options.length) {
      svc.options = [{
        id: null, service_id: svc.id, name: 'Standard', duration_min: svc.duration_min,
        price_pence: svc.price_pence, sale_price_pence: null, synthetic: true,
      }];
    }
    svc.offer = svc.offer_title ? {
      id: svc.discount_offer_id, title: svc.offer_title, kind: svc.offer_kind,
      value: svc.offer_value, active: svc.offer_active,
      startsOn: svc.offer_starts_on, endsOn: svc.offer_ends_on,
    } : null;
    delete svc.offer_title; delete svc.offer_kind; delete svc.offer_value;
    delete svc.offer_active; delete svc.offer_starts_on; delete svc.offer_ends_on;
  }
  res.json({ services });
});

adminRouter.get('/services/template.csv', canManage, (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="services-template.csv"');
  res.send(getServiceCsvTemplate());
});

adminRouter.get('/services/template.xls', canManage, (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="services-template.xls"');
  res.send(getServiceExcelXmlTemplate());
});

adminRouter.post('/services/import', canManage, (req, res) => {
  const { csvText, updateExisting } = req.body || {};
  if (!csvText || typeof csvText !== 'string') {
    throw new ValidationError({ csvText: 'required' });
  }
  res.json(importServices({ csvText, actor: req.user, ip: req.ip, updateExisting: updateExisting !== false }));
});

adminRouter.post('/services', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, { name: { required: true, maxLen: 80 } });
  const options = normaliseServiceOptions(body.options) || [];
  const first = options[0];
  const durationMin = first ? first.duration_min : Number(body.durationMin);
  const pricePence = first ? first.price_pence : Number(body.pricePence);
  if (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 480) {
    throw new ValidationError({ durationMin: 'Choose a duration between 5 and 480 minutes' });
  }
  if (!Number.isFinite(pricePence) || pricePence < 0) {
    throw new ValidationError({ pricePence: 'Enter a valid price' });
  }
  const sid = id('svc');
  const catName = (body.category || 'Hair').trim();
  run('INSERT OR IGNORE INTO categories (id, name, sort_order, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories), ?)', id('cat'), catName, nowIso());
  const offerId = body.discountOfferId && q1('SELECT id FROM offers WHERE id = ?', body.discountOfferId)
    ? body.discountOfferId : null;
  run(
    `INSERT INTO services (id,name,category,description,duration_min,buffer_min,price_pence,deposit_pence,
       online_bookable,widget_bookable,internal_only,fine_print,discount_offer_id,active,sort_order,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
    sid, body.name, catName, body.description || '',
    durationMin, Number(body.bufferMin) || 0, pricePence, Number(body.depositPence) || 0,
    body.onlineBookable === false ? 0 : 1,
    body.widgetBookable === false ? 0 : 1,
    body.internalOnly === true ? 1 : 0,
    body.finePrint || '', offerId,
    Number(body.sortOrder) || 99, nowIso(),
  );
  tx(() => {
    if (options.length) writeServiceOptions(sid, options);
    if (Array.isArray(body.staffIds)) writeServiceTeam(sid, body.staffIds);
  });
  audit({ actor: req.user, action: 'service.create', entity: 'service', entityId: sid, detail: body.name, ip: req.ip });
  res.status(201).json({ service: q1('SELECT * FROM services WHERE id = ?', sid) });
});

adminRouter.patch('/services/:id', canManage, (req, res) => {
  const body = req.body || {};
  const existing = q1('SELECT * FROM services WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Service not found');
  const map = {
    name: 'name', category: 'category', description: 'description', finePrint: 'fine_print',
    durationMin: 'duration_min', bufferMin: 'buffer_min', pricePence: 'price_pence',
    depositPence: 'deposit_pence', sortOrder: 'sort_order',
  };
  const sets = []; const params = [];
  if (body.category) {
    body.category = body.category.trim();
    run('INSERT OR IGNORE INTO categories (id, name, sort_order, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories), ?)', id('cat'), body.category, nowIso());
  }
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined) { sets.push(`${col} = ?`); params.push(body[key]); }
  }
  if (body.onlineBookable !== undefined) { sets.push('online_bookable = ?'); params.push(body.onlineBookable ? 1 : 0); }
  if (body.widgetBookable !== undefined) { sets.push('widget_bookable = ?'); params.push(body.widgetBookable ? 1 : 0); }
  if (body.internalOnly !== undefined) { sets.push('internal_only = ?'); params.push(body.internalOnly ? 1 : 0); }
  if (body.active !== undefined) { sets.push('active = ?'); params.push(body.active ? 1 : 0); }
  if (body.discountOfferId !== undefined) {
    const offerId = body.discountOfferId && q1('SELECT id FROM offers WHERE id = ?', body.discountOfferId)
      ? body.discountOfferId : null;
    sets.push('discount_offer_id = ?'); params.push(offerId);
  }

  const options = normaliseServiceOptions(body.options);
  if (options && options.length) {
    // The first pricing row is the default, so keep the bookable service in sync.
    sets.push('duration_min = ?', 'price_pence = ?');
    params.push(options[0].duration_min, options[0].price_pence);
  }

  tx(() => {
    if (sets.length) {
      params.push(req.params.id);
      run(`UPDATE services SET ${sets.join(', ')} WHERE id = ?`, ...params);
    }
    if (options) writeServiceOptions(req.params.id, options);
    if (Array.isArray(body.staffIds)) writeServiceTeam(req.params.id, body.staffIds);
  });

  if (!sets.length && !options && !Array.isArray(body.staffIds)) {
    return res.json({ service: existing });
  }
  audit({ actor: req.user, action: 'service.update', entity: 'service', entityId: req.params.id, ip: req.ip });
  res.json({ service: q1('SELECT * FROM services WHERE id = ?', req.params.id) });
});

adminRouter.delete('/services/:id', canManage, (req, res) => {
  const existing = q1('SELECT * FROM services WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Service not found');
  tx(() => {
    run('DELETE FROM service_options WHERE service_id = ?', req.params.id);
    run('DELETE FROM staff_skills WHERE service_id = ?', req.params.id);
    run('DELETE FROM appointment_items WHERE service_id = ?', req.params.id);
    run('DELETE FROM services WHERE id = ?', req.params.id);
  });
  audit({ actor: req.user, action: 'service.delete', entity: 'service', entityId: req.params.id, detail: existing.name, ip: req.ip });
  res.json({ ok: true, deleted: true, message: `${existing.name} has been removed from the database.` });
});

// ---------- Service Categories CRUD ----------
// List categories
adminRouter.get('/categories', (req, res) => {
  const rows = q(`
    SELECT c.*, (SELECT COUNT(*) FROM services s WHERE s.category = c.name) AS service_count
    FROM categories c ORDER BY c.sort_order, c.name
  `);
  res.json({ categories: rows });
});

// Reorder category headers in one call.
adminRouter.post('/categories/reorder', canManage, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  if (!ids.length) throw new ValidationError({ ids: 'required' });
  tx(() => {
    ids.forEach((catId, index) => {
      run('UPDATE categories SET sort_order = ? WHERE id = ?', index + 1, catId);
    });
  });
  audit({ actor: req.user, action: 'category.reorder', entity: 'category', detail: ids.join(','), ip: req.ip });
  res.json({ ok: true });
});

// Create category
adminRouter.post('/categories', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, { name: { required: true, maxLen: 80 } });
  const cleanName = body.name.trim();
  const existing = q1('SELECT * FROM categories WHERE LOWER(name) = LOWER(?)', cleanName);
  if (existing) {
    return res.status(200).json({ category: existing, existed: true });
  }
  const cid = id('cat');
  const nextOrder = (q1('SELECT COALESCE(MAX(sort_order), 0) AS n FROM categories')?.n || 0) + 1;
  run('INSERT INTO categories (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)', cid, cleanName, nextOrder, nowIso());
  audit({ actor: req.user, action: 'category.create', entity: 'category', entityId: cid, detail: cleanName, ip: req.ip });
  res.status(201).json({ category: q1('SELECT * FROM categories WHERE id = ?', cid) });
});

// Update category (rename / reorder)
adminRouter.patch('/categories/:id', canManage, (req, res) => {
  const body = req.body || {};
  const existing = q1('SELECT * FROM categories WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Category not found');
  if (body.name !== undefined) {
    const newName = body.name.trim();
    run('UPDATE categories SET name = ? WHERE id = ?', newName, req.params.id);
    run('UPDATE services SET category = ? WHERE category = ?', newName, existing.name);
  }
  if (body.sortOrder !== undefined) {
    run('UPDATE categories SET sort_order = ? WHERE id = ?', Number(body.sortOrder) || 0, req.params.id);
  }
  audit({ actor: req.user, action: 'category.update', entity: 'category', entityId: req.params.id, ip: req.ip });
  res.json({ category: q1('SELECT * FROM categories WHERE id = ?', req.params.id) });
});

// Delete category
adminRouter.delete('/categories/:id', canManage, (req, res) => {
  const existing = q1('SELECT * FROM categories WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Category not found');
  const serviceCount = q1('SELECT COUNT(*) AS n FROM services WHERE category = ?', existing.name)?.n || 0;
  if (serviceCount > 0) {
    const fallback = req.query.reassignTo ? req.query.reassignTo.trim() : 'General';
    run('INSERT OR IGNORE INTO categories (id, name, created_at) VALUES (?, ?, ?)', id('cat'), fallback, nowIso());
    run('UPDATE services SET category = ? WHERE category = ?', fallback, existing.name);
  }
  run('DELETE FROM categories WHERE id = ?', req.params.id);
  audit({ actor: req.user, action: 'category.delete', entity: 'category', entityId: req.params.id, detail: existing.name, ip: req.ip });
  res.json({ ok: true, deleted: true, message: `Category "${existing.name}" removed.` });
});

/* ══ staff ═══════════════════════════════════════════════════════════════ */

adminRouter.get('/staff', (req, res) => {
  const staff = q('SELECT * FROM staff ORDER BY sort_order');
  const skills = q('SELECT staff_id, service_id FROM staff_skills');
  const shifts = q('SELECT staff_id, COUNT(*) AS n FROM shifts GROUP BY staff_id');
  for (const member of staff) {
    member.serviceIds = skills.filter((s) => s.staff_id === member.id).map((s) => s.service_id);
    member.shiftCount = shifts.find((s) => s.staff_id === member.id)?.n || 0;
    member.user = q1('SELECT id, email, role, active FROM users WHERE staff_id = ?', member.id) || null;
  }
  res.json({ staff });
});

adminRouter.post('/staff', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, { name: { required: true, maxLen: 80 } });
  const sid = id('stf');
  run(
    `INSERT INTO staff (id,name,title,bio,phone,email,colour,employment_type,commission_pct,active,sort_order,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`,
    sid, body.name, body.title || 'Stylist', body.bio || '', body.phone || '', body.email || '',
    body.colour || '#8B5CF6', body.employmentType || 'full_time',
    Number(body.commissionPct) || 0, Number(body.sortOrder) || 99, nowIso(),
  );
  if (Array.isArray(body.serviceIds)) {
    for (const svc of body.serviceIds) run('INSERT OR IGNORE INTO staff_skills (staff_id, service_id) VALUES (?,?)', sid, svc);
  }
  audit({ actor: req.user, action: 'staff.create', entity: 'staff', entityId: sid, detail: body.name, ip: req.ip });
  res.status(201).json({ staff: q1('SELECT * FROM staff WHERE id = ?', sid) });
});

adminRouter.patch('/staff/:id', canManage, (req, res) => {
  const body = req.body || {};
  const existing = q1('SELECT * FROM staff WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Staff member not found');
  const map = {
    name: 'name', title: 'title', bio: 'bio', phone: 'phone', email: 'email',
    colour: 'colour', employmentType: 'employment_type', commissionPct: 'commission_pct',
    sortOrder: 'sort_order',
  };
  const sets = []; const params = [];
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined) { sets.push(`${col} = ?`); params.push(body[key]); }
  }
  if (body.active !== undefined) { sets.push('active = ?'); params.push(body.active ? 1 : 0); }
  if (sets.length) { params.push(req.params.id); run(`UPDATE staff SET ${sets.join(', ')} WHERE id = ?`, ...params); }
  if (Array.isArray(body.serviceIds)) {
    run('DELETE FROM staff_skills WHERE staff_id = ?', req.params.id);
    for (const svc of body.serviceIds) run('INSERT OR IGNORE INTO staff_skills (staff_id, service_id) VALUES (?,?)', req.params.id, svc);
  }
  audit({ actor: req.user, action: 'staff.update', entity: 'staff', entityId: req.params.id, ip: req.ip });
  res.json({ staff: q1('SELECT * FROM staff WHERE id = ?', req.params.id) });
});

adminRouter.delete('/staff/:id', canManage, (req, res) => {
  const existing = q1('SELECT * FROM staff WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Staff member not found');

  tx(() => {
    run('DELETE FROM appointment_items WHERE appointment_id IN (SELECT id FROM appointments WHERE staff_id = ?)', req.params.id);
    run('DELETE FROM appointments WHERE staff_id = ?', req.params.id);
    run('DELETE FROM staff_skills WHERE staff_id = ?', req.params.id);
    run('DELETE FROM shifts WHERE staff_id = ?', req.params.id);
    run('DELETE FROM time_off WHERE staff_id = ?', req.params.id);
    run('DELETE FROM users WHERE staff_id = ?', req.params.id);
    run('UPDATE customers SET preferred_staff_id = NULL WHERE preferred_staff_id = ?', req.params.id);
    run('DELETE FROM staff WHERE id = ?', req.params.id);
  });

  audit({ actor: req.user, action: 'staff.delete', entity: 'staff', entityId: req.params.id, detail: existing.name, ip: req.ip });
  res.json({ ok: true, deleted: true, message: `${existing.name} has been permanently removed from the database.` });
});

// Update the login access of an existing team member. Owner only; never creates accounts.
adminRouter.patch('/staff/:id/access', canOwner, (req, res) => {
  const body = req.body || {};
  const member = q1('SELECT * FROM staff WHERE id = ?', req.params.id);
  if (!member) throw new HttpError(404, 'not_found', 'Staff member not found');
  const user = q1('SELECT * FROM users WHERE staff_id = ?', member.id);
  if (!user) throw new HttpError(409, 'no_login', 'This team member does not have a login account.');

  const role = body.role === undefined ? user.role : String(body.role);
  if (!ROLES.includes(role)) throw new ValidationError({ role: 'Choose a valid access level' });
  const active = body.active === undefined ? !!user.active : !!body.active;

  if (user.id === req.user.id && (role !== user.role || !active)) {
    throw new HttpError(409, 'self_lockout', 'You cannot change your own access level.');
  }
  if (user.role === 'owner' && user.active && (role !== 'owner' || !active)) {
    const owners = q1("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1");
    if ((owners?.n || 0) <= 1) {
      throw new HttpError(409, 'last_owner', 'At least one active owner must remain.');
    }
  }

  run('UPDATE users SET role = ?, active = ? WHERE id = ?', role, active ? 1 : 0, user.id);
  audit({
    actor: req.user, action: 'staff.access', entity: 'user', entityId: user.id,
    detail: `${member.name}: ${role}${active ? '' : ' (login disabled)'}`, ip: req.ip,
  });
  res.json({ user: q1('SELECT id, email, role, active FROM users WHERE id = ?', user.id) });
});

/* ══ waitlist ══════════════════════════════════════════════════════════════ */

adminRouter.get('/waitlist', (req, res) => {
  const date = req.query.date ? String(req.query.date) : null;
  let sql = `SELECT w.*, c.first_name, c.last_name, c.phone, c.email,
                    s.name AS service_name, st.name AS staff_name
             FROM waitlist w
             JOIN customers c ON c.id = w.customer_id
             LEFT JOIN services s ON s.id = w.service_id
             LEFT JOIN staff st ON st.id = w.staff_id
             WHERE w.status = 'waiting'`;
  const params = [];
  if (date) {
    sql += ` AND w.from_date <= ? AND w.to_date >= ?`;
    params.push(date, date);
  }
  sql += ` ORDER BY w.created_at ASC`;
  const entries = q(sql, ...params);
  res.json({ waitlist: entries });
});

adminRouter.post('/waitlist', canDesk, (req, res) => {
  const body = req.body || {};
  requireFields(body, {
    firstName: { required: true, maxLen: 60 },
    phone: { required: true, type: 'phone' },
    fromDate: { required: true, type: 'date' },
    toDate: { required: true, type: 'date' },
  });
  const phone = normalisePhone(body.phone);
  let customer = q1('SELECT * FROM customers WHERE phone = ?', phone);
  if (!customer) {
    const cid = id('cus');
    run(`INSERT INTO customers (id,first_name,last_name,phone,email,whatsapp_opt_in,marketing_opt_in,consent_at,created_at)
         VALUES (?,?,?,?,?,1,0,?,?)`, cid, body.firstName, body.lastName || '', phone, body.email || '', nowIso(), nowIso());
    customer = q1('SELECT * FROM customers WHERE id = ?', cid);
  }
  const wId = id('wlt');
  run(`INSERT INTO waitlist (id,customer_id,service_id,staff_id,from_date,to_date,notes,status,created_at)
       VALUES (?,?,?,?,?,?,?,'waiting',?)`,
    wId, customer.id, body.serviceId || null, body.staffId || null,
    body.fromDate, body.toDate, body.notes || '', nowIso());

  audit({ actor: req.user, action: 'waitlist.create', entity: 'waitlist', entityId: wId, ip: req.ip });
  res.status(201).json({ ok: true, id: wId });
});

adminRouter.patch('/waitlist/:id', canDesk, (req, res) => {
  const status = req.body?.status;
  if (!['waiting', 'contacted', 'booked', 'cancelled'].includes(status)) {
    throw new ValidationError({ status: 'invalid status' });
  }
  run('UPDATE waitlist SET status = ? WHERE id = ?', status, req.params.id);
  audit({ actor: req.user, action: `waitlist.${status}`, entity: 'waitlist', entityId: req.params.id, ip: req.ip });
  res.json({ ok: true });
});

adminRouter.delete('/waitlist/:id', canDesk, (req, res) => {
  run("UPDATE waitlist SET status = 'cancelled' WHERE id = ?", req.params.id);
  audit({ actor: req.user, action: 'waitlist.dismiss', entity: 'waitlist', entityId: req.params.id, ip: req.ip });
  res.json({ ok: true });
});

/* ══ rota ════════════════════════════════════════════════════════════════ */

adminRouter.get('/rota', (req, res) => {
  const weekStart = startOfWeek(String(req.query.week || todayIn(tz())));
  const weekEnd = addDays(weekStart, 6);
  const staff = q('SELECT * FROM staff WHERE active = 1 ORDER BY sort_order');
  const shifts = q('SELECT * FROM shifts WHERE work_date BETWEEN ? AND ? ORDER BY start_time', weekStart, weekEnd);
  const offs = q(`SELECT * FROM time_off WHERE status != 'declined' AND end_date >= ? AND start_date <= ?`, weekStart, weekEnd);
  const grid = staff.map((member) => ({
    ...member,
    shifts: shifts.filter((s) => s.staff_id === member.id),
    timeOff: offs.filter((o) => o.staff_id === member.id),
  }));
  res.json({
    weekStart,
    weekEnd,
    days: Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    grid,
    conflicts: rotaConflicts(weekStart, weekEnd),
    hours: q('SELECT * FROM opening_hours ORDER BY weekday'),
  });
});

adminRouter.post('/rota', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, {
    staffId: { required: true },
    date: { required: true, type: 'date' },
    start: { required: true, type: 'time' },
    end: { required: true, type: 'time' },
  });
  if (body.start >= body.end) throw new ValidationError({ end: 'must be after the start time' });
  if (!q1('SELECT id FROM staff WHERE id = ?', body.staffId)) throw new HttpError(404, 'not_found', 'Staff member not found');
  if (shiftOverlap({ staffId: body.staffId, date: body.date, start: body.start, end: body.end }).length) {
    throw new HttpError(409, 'shift_overlap', 'That person already has a shift overlapping this time.');
  }
  const shiftId = id('sft');
  const source = ['manual', 'recurring', 'copy', 'pattern'].includes(body.source) ? body.source : 'manual';
  run('INSERT INTO shifts (id,staff_id,work_date,start_time,end_time,break_min,notes,source,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    shiftId, body.staffId, body.date, body.start, body.end, Number(body.breakMin) || 0, body.notes || '', source, nowIso());
  audit({ actor: req.user, action: 'rota.create', entity: 'shift', entityId: shiftId, detail: `${body.date} ${body.start}-${body.end}`, ip: req.ip });
  res.status(201).json({ shift: q1('SELECT * FROM shifts WHERE id = ?', shiftId) });
});

adminRouter.patch('/rota/:id', canManage, (req, res) => {
  const body = req.body || {};
  const shift = q1('SELECT * FROM shifts WHERE id = ?', req.params.id);
  if (!shift) throw new HttpError(404, 'not_found', 'Shift not found');
  const next = {
    start: body.start || shift.start_time,
    end: body.end || shift.end_time,
    staffId: body.staffId || shift.staff_id,
    date: body.date || shift.work_date,
  };
  if (next.start >= next.end) throw new ValidationError({ end: 'must be after the start time' });
  if (shiftOverlap({ staffId: next.staffId, date: next.date, start: next.start, end: next.end, ignoreId: shift.id }).length) {
    throw new HttpError(409, 'shift_overlap', 'That person already has a shift overlapping this time.');
  }
  run('UPDATE shifts SET staff_id=?, work_date=?, start_time=?, end_time=?, break_min=?, notes=?, source=? WHERE id=?',
    next.staffId, next.date, next.start, next.end,
    body.breakMin !== undefined ? Number(body.breakMin) : shift.break_min,
    body.notes !== undefined ? body.notes : shift.notes,
    ['manual', 'recurring', 'copy', 'pattern'].includes(body.source) ? body.source : 'manual',
    shift.id);
  audit({ actor: req.user, action: 'rota.update', entity: 'shift', entityId: shift.id, ip: req.ip });
  res.json({ shift: q1('SELECT * FROM shifts WHERE id = ?', shift.id) });
});

adminRouter.delete('/rota/:id', canManage, (req, res) => {
  const shift = q1('SELECT * FROM shifts WHERE id = ?', req.params.id);
  if (!shift) throw new HttpError(404, 'not_found', 'Shift not found');
  const bookings = q(`SELECT a.reference FROM appointments a
                      WHERE a.staff_id = ? AND substr(a.start_at,1,10) = ? AND a.status != 'cancelled'`,
    shift.staff_id, shift.work_date);
  run('DELETE FROM shifts WHERE id = ?', shift.id);
  audit({ actor: req.user, action: 'rota.delete', entity: 'shift', entityId: shift.id, ip: req.ip });
  res.json({ ok: true, warnings: bookings.length ? `${bookings.length} booking(s) now have no shift: ${bookings.map((b) => b.reference).join(', ')}` : null });
});

adminRouter.post('/rota/copy', canManage, (req, res) => {
  const { fromWeek, toWeek } = req.body || {};
  if (!fromWeek || !toWeek) throw new ValidationError({ fromWeek: 'required', toWeek: 'required' });
  const from = startOfWeek(fromWeek);
  const to = startOfWeek(toWeek);
  if (from === to) throw new ValidationError({ toWeek: 'must be a different week' });
  const shifts = q('SELECT * FROM shifts WHERE work_date BETWEEN ? AND ?', from, addDays(from, 6));
  let copied = 0; let skipped = 0;
  tx(() => {
    for (const sh of shifts) {
      const offset = Math.round((new Date(sh.work_date) - new Date(from)) / 86_400_000);
      const date = addDays(to, offset);
      const exists = q1('SELECT id FROM shifts WHERE staff_id=? AND work_date=? AND start_time=?', sh.staff_id, date, sh.start_time);
      if (exists) { skipped += 1; continue; }
      run('INSERT INTO shifts (id,staff_id,work_date,start_time,end_time,break_min,notes,source,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id('sft'), sh.staff_id, date, sh.start_time, sh.end_time, sh.break_min, sh.notes, 'copy', nowIso());
      copied += 1;
    }
  });
  audit({ actor: req.user, action: 'rota.copy', entity: 'shift', detail: `${from} → ${to} (${copied})`, ip: req.ip });
  res.json({ ok: true, copied, skipped });
});

adminRouter.post('/rota/template', canManage, (req, res) => {
  const week = startOfWeek(String(req.body?.week || todayIn(tz())));
  const staff = q('SELECT * FROM staff WHERE active = 1');
  const recent = q('SELECT * FROM shifts WHERE work_date BETWEEN ? AND ?', addDays(week, -28), addDays(week, -1));
  let created = 0;
  tx(() => {
    for (const member of staff) {
      const mine = recent.filter((s) => s.staff_id === member.id);
      if (!mine.length) continue;
      const start = mine.map((s) => s.start_time).sort()[0];
      const end = mine.map((s) => s.end_time).sort().slice(-1)[0];
      const days = [...new Set(mine.map((s) => new Date(s.work_date + 'T00:00:00Z').getUTCDay()))];
      for (const day of days) {
        const offset = (day + 6) % 7;
        const date = addDays(week, offset);
        if (q1('SELECT id FROM shifts WHERE staff_id=? AND work_date=?', member.id, date)) continue;
        run('INSERT INTO shifts (id,staff_id,work_date,start_time,end_time,break_min,notes,source,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          id('sft'), member.id, date, start, end, 30, 'From pattern', 'pattern', nowIso());
        created += 1;
      }
    }
  });
  audit({ actor: req.user, action: 'rota.template', entity: 'shift', detail: `${week} (${created})`, ip: req.ip });
  res.json({ ok: true, created, weekStart: week });
});

// Create a recurring weekly shift pattern. Every occurrence is validated before any write,
// so a clash never leaves a half-built series behind.
adminRouter.post('/rota/recurring', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, {
    staffId: { required: true },
    startDate: { required: true, type: 'date' },
    start: { required: true, type: 'time' },
    end: { required: true, type: 'time' },
  });
  if (body.start >= body.end) throw new ValidationError({ end: 'must be after the start time' });
  if (!q1('SELECT id FROM staff WHERE id = ?', body.staffId)) {
    throw new HttpError(404, 'not_found', 'Staff member not found');
  }
  const weekdays = Array.isArray(body.weekdays)
    ? [...new Set(body.weekdays.map(Number))]
    : [];
  if (!weekdays.length || weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    throw new ValidationError({ weekdays: 'Choose at least one day of the week' });
  }
  const weeks = Math.min(26, Math.max(1, Math.round(Number(body.weeks) || 4)));
  const breakMin = Math.max(0, Math.round(Number(body.breakMin) || 0));
  const notes = String(body.notes || 'Recurring schedule').slice(0, 200);
  const weekStart = startOfWeek(body.startDate);

  const dates = [];
  for (let w = 0; w < weeks; w += 1) {
    for (const weekday of weekdays.sort((a, b) => a - b)) {
      dates.push(addDays(weekStart, w * 7 + ((weekday + 6) % 7)));
    }
  }

  const planned = [];
  const skipped = [];
  for (const date of dates) {
    const clash = shiftOverlap({ staffId: body.staffId, date, start: body.start, end: body.end });
    if (clash.length || planned.includes(date)) { skipped.push(date); continue; }
    planned.push(date);
  }
  if (!planned.length) {
    throw new HttpError(409, 'no_availability', 'Every date in that pattern already has a shift or clashes.');
  }

  tx(() => {
    for (const date of planned) {
      run('INSERT INTO shifts (id,staff_id,work_date,start_time,end_time,break_min,notes,source,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id('sft'), body.staffId, date, body.start, body.end, breakMin, notes, 'recurring', nowIso());
    }
  });
  audit({
    actor: req.user, action: 'rota.recurring', entity: 'shift',
    detail: `${body.staffId} ${body.start}-${body.end} x${planned.length} (${weeks}w)`, ip: req.ip,
  });
  res.status(201).json({ ok: true, created: planned.length, skipped: skipped.length, dates: planned });
});

/* ══ time off ════════════════════════════════════════════════════════════ */

adminRouter.get('/timeoff', (req, res) => {
  const rows = q(`SELECT t.*, s.name AS staff_name, s.colour FROM time_off t
                  JOIN staff s ON s.id = t.staff_id ORDER BY t.start_date DESC LIMIT 200`);
  res.json({ timeOff: rows });
});

adminRouter.post('/timeoff', (req, res) => {
  const body = req.body || {};
  requireFields(body, {
    staffId: { required: true },
    startDate: { required: true, type: 'date' },
    endDate: { required: true, type: 'date' },
  });
  if (body.endDate < body.startDate) throw new ValidationError({ endDate: 'must be on or after the start date' });
  const status = req.user.role === 'staff' ? 'pending' : (body.status || 'approved');
  const tofId = id('tof');
  run('INSERT INTO time_off (id,staff_id,start_date,end_date,type,reason,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
    tofId, body.staffId, body.startDate, body.endDate, body.type || 'holiday', body.reason || '', status, nowIso());
  const clashes = q('SELECT * FROM shifts WHERE staff_id = ? AND work_date BETWEEN ? AND ?',
    body.staffId, body.startDate, body.endDate);
  audit({ actor: req.user, action: 'timeoff.create', entity: 'time_off', entityId: tofId, ip: req.ip });
  res.status(201).json({ timeOff: q1('SELECT * FROM time_off WHERE id = ?', tofId), clashingShifts: clashes });
});

adminRouter.patch('/timeoff/:id', canManage, (req, res) => {
  const { status } = req.body || {};
  if (!['pending', 'approved', 'declined'].includes(status)) throw new ValidationError({ status: 'invalid' });
  run('UPDATE time_off SET status = ? WHERE id = ?', status, req.params.id);
  audit({ actor: req.user, action: `timeoff.${status}`, entity: 'time_off', entityId: req.params.id, ip: req.ip });
  res.json({ ok: true });
});

/* ══ website ═════════════════════════════════════════════════════════════ */

adminRouter.get('/site', (req, res) => res.json(publicSite()));

adminRouter.get('/preview', (req, res) => res.json(publicSite()));

adminRouter.patch('/site', canManage, (req, res) => {
  const content = req.body?.content || req.body || {};
  for (const [key, value] of Object.entries(content)) {
    if (typeof value !== 'string') continue;
    run(`INSERT INTO site_content (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value.slice(0, 4000));
  }
  audit({ actor: req.user, action: 'site.update', entity: 'site_content', detail: Object.keys(content).join(','), ip: req.ip });
  res.json(publicSite());
});

adminRouter.patch('/notice', canManage, (req, res) => {
  const body = req.body || {};
  const map = {
    active: 'site.notice_active', text: 'site.notice_text', link: 'site.notice_link',
    linkText: 'site.notice_link_text', tone: 'site.notice_tone',
  };
  for (const [key, setting] of Object.entries(map)) {
    if (body[key] === undefined) continue;
    setSetting(setting, key === 'active' ? (body[key] ? '1' : '0') : String(body[key]).slice(0, 300));
  }
  audit({ actor: req.user, action: 'notice.update', entity: 'settings', detail: Object.keys(body).join(','), ip: req.ip });
  res.json({ notice: publicSite().notice });
});

adminRouter.patch('/hours', canManage, (req, res) => {  const hours = req.body?.hours;
  if (!Array.isArray(hours)) throw new ValidationError({ hours: 'required' });
  for (const row of hours) {
    const weekday = Number(row.weekday);
    if (weekday < 0 || weekday > 6) continue;
    run(`INSERT INTO opening_hours (weekday, open_time, close_time, closed) VALUES (?,?,?,?)
         ON CONFLICT(weekday) DO UPDATE SET open_time=excluded.open_time, close_time=excluded.close_time, closed=excluded.closed`,
      weekday, row.closed ? null : row.open || '09:00', row.closed ? null : row.close || '17:00', row.closed ? 1 : 0);
  }
  audit({ actor: req.user, action: 'hours.update', entity: 'opening_hours', ip: req.ip });
  res.json({ hours: q('SELECT * FROM opening_hours ORDER BY weekday') });
});

/* ══ offers ══════════════════════════════════════════════════════════════ */

adminRouter.get('/offers', (req, res) => {
  const offers = q('SELECT * FROM offers ORDER BY created_at DESC');
  const links = q('SELECT * FROM offer_services');
  for (const offer of offers) offer.serviceIds = links.filter((l) => l.offer_id === offer.id).map((l) => l.service_id);
  res.json({ offers });
});

adminRouter.post('/offers', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, { title: { required: true, maxLen: 90 } });
  const offerId = id('off');
  run(`INSERT INTO offers (id,title,description,kind,value,code,starts_on,ends_on,banner,emoji,active,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    offerId, body.title, body.description || '', body.kind || 'percent', Number(body.value) || 0,
    body.code || '', body.startsOn || null, body.endsOn || null, body.banner || '',
    body.emoji || '✨', body.active === false ? 0 : 1, nowIso());
  for (const svc of body.serviceIds || []) {
    run('INSERT OR IGNORE INTO offer_services (offer_id, service_id) VALUES (?,?)', offerId, svc);
  }
  audit({ actor: req.user, action: 'offer.create', entity: 'offer', entityId: offerId, detail: body.title, ip: req.ip });
  res.status(201).json({ offer: q1('SELECT * FROM offers WHERE id = ?', offerId) });
});

adminRouter.patch('/offers/:id', canManage, (req, res) => {
  const body = req.body || {};
  const existing = q1('SELECT * FROM offers WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Offer not found');
  const map = {
    title: 'title', description: 'description', kind: 'kind', value: 'value', code: 'code',
    startsOn: 'starts_on', endsOn: 'ends_on', banner: 'banner', emoji: 'emoji',
  };
  const sets = []; const params = [];
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined) { sets.push(`${col} = ?`); params.push(body[key]); }
  }
  if (body.active !== undefined) { sets.push('active = ?'); params.push(body.active ? 1 : 0); }
  if (sets.length) { params.push(req.params.id); run(`UPDATE offers SET ${sets.join(', ')} WHERE id = ?`, ...params); }
  if (Array.isArray(body.serviceIds)) {
    run('DELETE FROM offer_services WHERE offer_id = ?', req.params.id);
    for (const svc of body.serviceIds) run('INSERT OR IGNORE INTO offer_services (offer_id, service_id) VALUES (?,?)', req.params.id, svc);
  }
  audit({ actor: req.user, action: 'offer.update', entity: 'offer', entityId: req.params.id, ip: req.ip });
  res.json({ offer: q1('SELECT * FROM offers WHERE id = ?', req.params.id) });
});

adminRouter.delete('/offers/:id', canManage, (req, res) => {
  run('DELETE FROM offers WHERE id = ?', req.params.id);
  audit({ actor: req.user, action: 'offer.delete', entity: 'offer', entityId: req.params.id, ip: req.ip });
  res.json({ ok: true });
});

/* ══ packages (loyalty) ══════════════════════════════════════════════════ */

adminRouter.get('/packages', (req, res) => {
  res.json({
    plans: listPlans({ includeInactive: true }),
    purchases: listPurchases({ limit: 300 }),
  });
});

adminRouter.post('/packages', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, { name: { required: true, maxLen: 90 } });
  const planId = id('ppl');
  const serviceIds = Array.isArray(body.serviceIds) ? body.serviceIds : [];
  run(`INSERT INTO package_plans (id,name,description,service_ids,sessions,free_sessions,price_pence,
       validity_days,emoji,active,online,sort_order,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    planId, body.name, body.description || '', JSON.stringify(serviceIds),
    Math.max(1, Number(body.sessions) || 5), Math.max(0, Number(body.freeSessions ?? 1)),
    Math.max(0, Math.round(Number(body.pricePence) || 0)), Math.max(1, Number(body.validityDays) || 180),
    body.emoji || '🎁', body.active === false ? 0 : 1, body.online === false ? 0 : 1,
    Number(body.sortOrder) || 0, nowIso());
  audit({ actor: req.user, action: 'package_plan.create', entity: 'package_plan', entityId: planId, detail: body.name, ip: req.ip });
  res.status(201).json({ plan: getPlan(planId) });
});

adminRouter.patch('/packages/:id', canManage, (req, res) => {
  const body = req.body || {};
  const existing = getPlan(req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Package plan not found');
  const map = {
    name: 'name', description: 'description', sessions: 'sessions', freeSessions: 'free_sessions',
    pricePence: 'price_pence', validityDays: 'validity_days', emoji: 'emoji', sortOrder: 'sort_order',
  };
  const sets = []; const params = [];
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined) { sets.push(`${col} = ?`); params.push(body[key]); }
  }
  if (Array.isArray(body.serviceIds)) {
    sets.push('service_ids = ?'); params.push(JSON.stringify(body.serviceIds));
  }
  if (body.active !== undefined) { sets.push('active = ?'); params.push(body.active ? 1 : 0); }
  if (body.online !== undefined) { sets.push('online = ?'); params.push(body.online ? 1 : 0); }
  if (sets.length) {
    params.push(req.params.id);
    run(`UPDATE package_plans SET ${sets.join(', ')} WHERE id = ?`, ...params);
  }
  audit({ actor: req.user, action: 'package_plan.update', entity: 'package_plan', entityId: req.params.id, ip: req.ip });
  res.json({ plan: getPlan(req.params.id) });
});

adminRouter.delete('/packages/:id', canManage, (req, res) => {
  const existing = q1('SELECT * FROM package_plans WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Package plan not found');
  tx(() => {
    run('DELETE FROM customer_packages WHERE plan_id = ?', req.params.id);
    run('DELETE FROM package_plans WHERE id = ?', req.params.id);
  });
  audit({ actor: req.user, action: 'package_plan.delete', entity: 'package_plan', entityId: req.params.id, detail: existing.name, ip: req.ip });
  res.json({ ok: true, deleted: true, message: `${existing.name} has been removed from the database.` });
});

adminRouter.get('/package-purchases', (req, res) => {
  res.json({
    purchases: listPurchases({
      status: req.query.status || undefined,
      customerId: req.query.customerId || undefined,
      search: req.query.q || undefined,
      limit: req.query.limit,
    }),
  });
});

adminRouter.post('/package-purchases', canDesk, (req, res) => {
  const body = req.body || {};
  // Either planId (plan-based) or serviceId (custom single-service package)
  if (!body.planId && !body.serviceId) {
    throw new ValidationError({ planId: 'required or serviceId', serviceId: 'required or planId' });
  }
  if (!body.customerId) {
    requireFields(body.customer || {}, {
      firstName: { required: true, maxLen: 60 },
      phone: { required: true, type: 'phone' },
    });
  }
  let customPackage = null;
  if (body.serviceId) {
    const service = q1('SELECT * FROM services WHERE id = ? AND active = 1', body.serviceId);
    if (!service) throw new HttpError(404, 'not_found', 'Service not found');
    const sessions = Number(getSetting('packages.default_sessions') || 5);
    const freeSessions = Number(getSetting('packages.default_free') || 1);
    customPackage = {
      serviceId: service.id,
      serviceName: service.name,
      sessions,
      freeSessions,
      pricePence: service.price_pence * sessions,
    };
  }
  const result = purchasePackage({
    planId: body.planId || null,
    customerId: body.customerId || null,
    customer: body.customerId ? null : body.customer,
    channel: 'staff',
    soldByStaffId: body.soldByStaffId || req.user.staffId || null,
    soldByUserId: req.user.id,
    paidPence: Math.round(Number(body.paidPence) || 0),
    notes: body.notes || '',
    actor: req.user,
    ip: req.ip,
    customPackage,
  });
  res.status(201).json(result);
});

// Staff purchases are active immediately - no approval needed

adminRouter.get('/package-purchases/:id', (req, res, next) => {
  const purchase = getPurchase(req.params.id);
  if (!purchase) return next(new HttpError(404, 'not_found', 'Package not found'));
  res.json({ purchase });
});

adminRouter.post('/package-purchases/:id/payment', canDesk, (req, res) => {
  const body = req.body || {};
  const purchase = recordPackagePayment(req.params.id, {
    amountPence: Math.round(Number(body.amountPence) || 0),
    method: body.method || 'card',
    actor: req.user,
    ip: req.ip,
  });
  res.json({ purchase });
});

adminRouter.post('/package-purchases/:id/redeem', canDesk, (req, res) => {
  const body = req.body || {};
  const out = redeemSession({
    purchaseId: req.params.id,
    appointmentId: body.appointmentId || null,
    note: body.note || '',
    actor: req.user,
    ip: req.ip,
  });
  res.json(out);
});

adminRouter.post('/package-purchases/:id/cancel', canManage, (req, res) => {
  const purchase = cancelPurchase(req.params.id, {
    reason: req.body?.reason || '', actor: req.user, ip: req.ip,
  });
  res.json({ purchase });
});

adminRouter.get('/customers/:id/packages', (req, res) => {
  res.json({ purchases: customerPackages(req.params.id) });
});

/* ══ reviews ═════════════════════════════════════════════════════════════ */

adminRouter.get('/reviews', (req, res) => {
  res.json({
    reviews: q('SELECT * FROM reviews ORDER BY sort_order, reviewed_at DESC'),
    googleUrl: getSetting('reviews.google_url') || '',
    configured: Boolean(process.env.GOOGLE_PLACES_API_KEY && getSetting('reviews.google_place_id')),
  });
});

adminRouter.post('/reviews', canManage, (req, res) => {
  const body = req.body || {};
  requireFields(body, { author: { required: true, maxLen: 80 } });
  const reviewId = id('rev');
  run(`INSERT INTO reviews (id,author,rating,body,source,reviewed_at,featured,sort_order,created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    reviewId, body.author, Math.min(5, Math.max(1, Number(body.rating) || 5)),
    String(body.body || '').slice(0, 1000), body.source || 'google', body.reviewedAt || todayIn(tz()),
    body.featured === false ? 0 : 1, Number(body.sortOrder) || 0, nowIso());
  audit({ actor: req.user, action: 'review.create', entity: 'review', entityId: reviewId, detail: body.author, ip: req.ip });
  res.status(201).json({ review: q1('SELECT * FROM reviews WHERE id = ?', reviewId) });
});

adminRouter.patch('/reviews/:id', canManage, (req, res) => {
  const body = req.body || {};
  const existing = q1('SELECT * FROM reviews WHERE id = ?', req.params.id);
  if (!existing) throw new HttpError(404, 'not_found', 'Review not found');
  const map = {
    author: 'author', rating: 'rating', body: 'body', source: 'source',
    reviewedAt: 'reviewed_at', sortOrder: 'sort_order',
  };
  const sets = []; const params = [];
  for (const [key, col] of Object.entries(map)) {
    if (body[key] !== undefined) { sets.push(`${col} = ?`); params.push(body[key]); }
  }
  if (body.featured !== undefined) { sets.push('featured = ?'); params.push(body.featured ? 1 : 0); }
  if (sets.length) { params.push(req.params.id); run(`UPDATE reviews SET ${sets.join(', ')} WHERE id = ?`, ...params); }
  audit({ actor: req.user, action: 'review.update', entity: 'review', entityId: req.params.id, ip: req.ip });
  res.json({ review: q1('SELECT * FROM reviews WHERE id = ?', req.params.id) });
});

adminRouter.delete('/reviews/:id', canManage, (req, res) => {
  run('DELETE FROM reviews WHERE id = ?', req.params.id);
  audit({ actor: req.user, action: 'review.delete', entity: 'review', entityId: req.params.id, ip: req.ip });
  res.json({ ok: true });
});

adminRouter.post('/reviews/sync', canManage, async (req, res, next) => {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  const placeId = getSetting('reviews.google_place_id');
  if (!key || !placeId) {
    return res.json({
      synced: 0, configured: false,
      message: 'Add GOOGLE_PLACES_API_KEY to .env and the Google place ID in Settings to sync. Curated reviews are still shown.',
    });
  }
  try {
    const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;
    const r = await fetch(url, {
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'reviews,rating,userRatingCount' },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(502, 'google_error', data?.error?.message || `Google Places ${r.status}`);
    let synced = 0;
    for (const rev of data.reviews || []) {
      const author = rev.authorAttribution?.displayName || 'Google user';
      const text = rev.text?.text || '';
      const rating = Math.min(5, Math.max(1, Number(rev.rating) || 5));
      const when = rev.publishTime ? String(rev.publishTime).slice(0, 10) : todayIn(tz());
      const existing = q1('SELECT * FROM reviews WHERE source = ? AND author = ? AND body = ?', 'google', author, text);
      if (existing) {
        run('UPDATE reviews SET rating = ?, reviewed_at = ? WHERE id = ?', rating, when, existing.id);
        continue;
      }
      run(`INSERT INTO reviews (id,author,rating,body,source,reviewed_at,featured,sort_order,created_at)
           VALUES (?,?,?,?, 'google', ?, 1, 99, ?)`, id('rev'), author, rating, text, when, nowIso());
      synced += 1;
    }
    audit({ actor: req.user, action: 'review.sync', entity: 'review', detail: `${synced} new`, ip: req.ip });
    res.json({ synced, configured: true, average: data.rating || null, total: data.userRatingCount || 0 });
  } catch (err) {
    next(err);
  }
});

/* ══ staff sales & birthdays ═════════════════════════════════════════════ */

adminRouter.get('/sales', canManage, (req, res) => {
  res.json(salesReport({
    date: req.query.date || null,
    from: req.query.from || null,
    to: req.query.to || null,
  }));
});

adminRouter.get('/sales/export.csv', canManage, (req, res) => {
  const report = salesReport({
    date: req.query.date || null,
    from: req.query.from || null,
    to: req.query.to || null,
  });
  const body = csv(report.staff, [
    { label: 'Staff', get: (r) => r.name },
    { label: 'Appointments', get: (r) => r.appointments },
    { label: 'Services sold', get: (r) => r.servicesSold },
    { label: 'Service revenue', get: (r) => (r.serviceRevenue / 100).toFixed(2) },
    { label: 'Packages sold', get: (r) => r.packagesSold },
    { label: 'Package revenue', get: (r) => (r.packageRevenue / 100).toFixed(2) },
    { label: 'Total', get: (r) => (r.totalRevenue / 100).toFixed(2) },
    { label: 'Commission', get: (r) => (r.commissionPence / 100).toFixed(2) },
  ]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="sales-${report.from}.csv"`);
  res.send(body);
});

adminRouter.get('/birthdays', (req, res) => {
  res.json({
    month: req.query.month || todayIn(tz()).slice(5, 7),
    upcoming: upcomingBirthdays(Number(req.query.days) || 7),
    customers: birthdaysInMonth(req.query.month || undefined),
  });
});

adminRouter.post('/birthdays/run', canManage, (req, res) => {
  const result = runBirthdayJob({ force: req.body?.force === true });
  audit({ actor: req.user, action: 'birthday.run', entity: 'notification', detail: `${result.queued} queued`, ip: req.ip });
  res.json(result);
});

/* ══ messaging ═══════════════════════════════════════════════════════════ */

adminRouter.get('/notifications', (req, res) => {
  const { status, customerId } = req.query;
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  const where = []; const params = [];
  if (status) { where.push('n.status = ?'); params.push(status); }
  if (customerId) { where.push('n.customer_id = ?'); params.push(customerId); }
  const rows = q(`SELECT n.*, c.first_name, c.last_name, a.reference FROM notifications n
                  LEFT JOIN customers c ON c.id = n.customer_id
                  LEFT JOIN appointments a ON a.id = n.appointment_id
                  ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                  ORDER BY n.created_at DESC LIMIT ?`, ...params, limit);
  const counts = q('SELECT status, COUNT(*) AS n FROM notifications GROUP BY status');
  res.json({
    notifications: rows,
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    mode: whatsappMode(),
    configured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID),
  });
});

adminRouter.post('/notifications/:id/send', (req, res, next) => {
  sendNotification(req.params.id)
    .then((out) => res.json(out))
    .catch(next);
});

adminRouter.post('/notifications/:id/retry', canDesk, (req, res) => {
  run("UPDATE notifications SET status='queued', attempts=0, last_error='', scheduled_for=? WHERE id=?", nowIso(), req.params.id);
  res.json({ ok: true });
});

adminRouter.post('/notifications/:id/mark-sent', canDesk, (req, res) => {
  markSent(req.params.id);
  res.json({ ok: true });
});

adminRouter.get('/templates', (req, res) => {
  res.json({ templates: q('SELECT * FROM message_templates ORDER BY name') });
});

adminRouter.put('/templates/:key', canManage, (req, res) => {
  const { body, enabled } = req.body || {};
  if (typeof body !== 'string' || !body.trim()) throw new ValidationError({ body: 'required' });
  run('UPDATE message_templates SET body = ?, enabled = ? WHERE key = ?',
    body.slice(0, 2000), enabled === false ? 0 : 1, req.params.key);
  audit({ actor: req.user, action: 'template.update', entity: 'message_template', entityId: req.params.key, ip: req.ip });
  res.json({ template: q1('SELECT * FROM message_templates WHERE key = ?', req.params.key) });
});

adminRouter.post('/broadcast', canManage, (req, res) => {
  const { offerId = null, segment = 'marketing' } = req.body || {};
  const result = broadcast({ offerId, segment });
  audit({ actor: req.user, action: 'broadcast.send', entity: 'notification', detail: `${segment} (${result.queued})`, ip: req.ip });
  res.json(result);
});

adminRouter.get('/segments', (req, res) => {
  res.json(Object.keys(SEGMENTS).map((key) => ({ key, size: segmentCustomers(key).length })));
});

/* ══ reports, settings, audit ════════════════════════════════════════════ */

adminRouter.get('/reports', canManage, (req, res) => {
  const to = String(req.query.to || todayIn(tz()));
  const from = String(req.query.from || addDays(to, -29));
  res.json(report(from, to));
});

adminRouter.get('/settings', (req, res) => {
  const settings = allSettings();
  delete settings['session.secret'];
  res.json({
    settings,
    defaults: SETTING_DEFAULTS,
    whatsappMode: whatsappMode(),
    whatsappConfigured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID),
    siteUrl: process.env.SITE_URL || `http://localhost:${process.env.PORT || 4321}`,
  });
});

adminRouter.patch('/settings', canOwner, (req, res) => {
  const body = req.body || {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'session.secret') continue;
    if (!(key in SETTING_DEFAULTS)) continue;
    setSetting(key, value);
  }
  audit({ actor: req.user, action: 'settings.update', entity: 'settings', detail: Object.keys(body).join(','), ip: req.ip });
  res.json({ settings: allSettings() });
});

adminRouter.get('/audit', canManage, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  res.json({ entries: q('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?', limit) });
});

/* ══ Treatwell Integration ═════════════════════════════════════════════════════ */

adminRouter.get('/treatwell/status', canManage, (req, res) => {
  res.json({
    enabled: getSetting('treatwell.enabled') === '1',
    apiUrl: getSetting('treatwell.api_url'),
    lastSync: getSetting('treatwell.last_sync'),
    imports: listImports({ limit: 10 }),
  });
});

adminRouter.post('/treatwell/import/customers', canManage, (req, res) => {
  const { csvText } = req.body || {};
  if (!csvText || typeof csvText !== 'string') throw new ValidationError({ csvText: 'required' });
  const result = importCustomers({ csvText, actor: req.user, ip: req.ip });
  res.json(result);
});

adminRouter.post('/treatwell/import/bookings', canManage, (req, res) => {
  const { csvText } = req.body || {};
  if (!csvText || typeof csvText !== 'string') throw new ValidationError({ csvText: 'required' });
  const result = importBookings({ csvText, actor: req.user, ip: req.ip });
  res.json(result);
});

adminRouter.post('/treatwell/import/csv', canManage, (req, res) => {
  // For multipart/form-data, we'd need multer - keeping simple with text body for now
  const { csvText, type } = req.body || {};
  if (!csvText || typeof csvText !== 'string') throw new ValidationError({ csvText: 'required' });
  if (!type || !['customers', 'bookings'].includes(type)) throw new ValidationError({ type: 'must be customers or bookings' });
  const result = type === 'customers'
    ? importCustomers({ csvText, actor: req.user, ip: req.ip })
    : importBookings({ csvText, actor: req.user, ip: req.ip });
  res.json(result);
});

adminRouter.get('/treatwell/imports', canManage, (req, res) => {
  res.json({ imports: listImports({ limit: Number(req.query.limit) || 50 }) });
});

adminRouter.get('/treatwell/imports/:id', canManage, (req, res) => {
  const imp = getImport(req.params.id);
  if (!imp) throw new HttpError(404, 'not_found', 'Import not found');
  res.json({ import: imp });
});

adminRouter.get('/treatwell/mappings', canManage, (req, res) => {
  const status = req.query.status || undefined;
  res.json({ mappings: listMappings({ status, limit: Number(req.query.limit) || 200 }) });
});

adminRouter.post('/treatwell/mappings/:id/confirm', canManage, (req, res) => {
  const mapping = confirmMapping(req.params.id, { actor: req.user, ip: req.ip });
  if (!mapping) throw new HttpError(404, 'not_found', 'Mapping not found');
  res.json({ mapping });
});

adminRouter.post('/treatwell/mappings/:id/reject', canManage, (req, res) => {
  const mapping = rejectMapping(req.params.id, { actor: req.user, ip: req.ip });
  if (!mapping) throw new HttpError(404, 'not_found', 'Mapping not found');
  res.json({ mapping });
});

adminRouter.post('/treatwell/mappings/:id/merge', canManage, (req, res) => {
  const { keepId, mergeId } = req.body || {};
  if (!keepId || !mergeId) throw new ValidationError({ keepId: 'required', mergeId: 'required' });
  const customer = mergeCustomers(keepId, mergeId, { actor: req.user, ip: req.ip });
  res.json({ customer });
});

adminRouter.post('/treatwell/merge', canManage, (req, res) => {
  const { keepId, mergeId } = req.body || {};
  if (!keepId || !mergeId) throw new ValidationError({ keepId: 'required', mergeId: 'required' });
  const customer = mergeCustomers(keepId, mergeId, { actor: req.user, ip: req.ip });
  res.json({ customer });
});

adminRouter.patch('/treatwell/settings', canOwner, (req, res) => {
  const body = req.body || {};
  const allowed = ['treatwell.enabled', 'treatwell.api_url', 'treatwell.api_key'];
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.includes(key)) continue;
    setSetting(key, String(value).slice(0, 500));
  }
  audit({ actor: req.user, action: 'treatwell.settings_update', entity: 'settings', detail: Object.keys(body).join(','), ip: req.ip });
  res.json({ settings: allSettings() });
});
