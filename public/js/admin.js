import {
  api, html, raw, money, moneyShort, $, $$, on, toast, escapeHtml,
  longDate, shortDate, todayStr, addDaysStr, weekStartStr, titleCase, initials, debounce,
} from './api.js';

const state = {
  user: null,
  salon: null,
  view: 'dashboard',
  date: todayStr(),
  calView: 'day',
  calStaff: 'all',
  miniMonth: null,
  waitlistDismissed: false,
  rotaWeek: weekStartStr(todayStr()),
  staff: [],
  services: [],
  site: null,
  salesFrom: null,
  salesTo: null,
};

/* ══ boot ═══════════════════════════════════════════════════════════════ */

boot();

async function boot() {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    state.salon = me.salon;
    showApp();
  } catch {
    $('#loginScreen').classList.remove('hidden');
  }
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn');
  btn.disabled = true;
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { email: $('#email').value, password: $('#password').value },
    });
    state.user = res.user;
    state.salon = res.salon;
    showApp();
    toast(`Welcome back, ${res.user.name.split(' ')[0]}`);
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    btn.disabled = false;
  }
});

function showApp() {
  $('#loginScreen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#userName').textContent = state.user.name;
  $('#userRole').textContent = state.user.role;
  $('#userAvatar').textContent = initials(state.user.name);
  $('#sideName').textContent = (state.salon?.name || 'Salon').split(' ')[0];

  const hidden = { staff: ['team', 'rota', 'settings', 'sales', 'treatwell'], reception: ['settings', 'sales', 'treatwell'] }[state.user.role] || [];
  $$('#sideNav a').forEach((a) => {
    if (hidden.includes(a.dataset.view)) a.style.display = 'none';
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    location.reload();
  });
  $('#menuBtn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
  window.addEventListener('hashchange', route);

  refreshMessageCount();
  if (!location.hash) location.hash = '#/dashboard';
  route();
}

function route() {
  const view = (location.hash.replace('#/', '') || 'dashboard').split('?')[0];
  state.view = view;
  stopCalendarClock();
  $$('#sideNav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  $('#sidebar').classList.remove('open');
  const render = {
    dashboard, calendar, clients, packages, services, team, rota, sales, website, messages, reports, settings, treatwell,
  }[view];
  if (!render) { location.hash = '#/dashboard'; return; }
  const host = document.getElementById('view');
  const fresh = host.cloneNode(false);
  host.replaceWith(fresh);
  fresh.innerHTML = '<div class="card"><div class="empty">Loading…</div></div>';
  renderMiniCalendar();
  render().catch((err) => {
    fresh.innerHTML = `<div class="card"><div class="empty">${escapeHtml(err.message)}</div></div>`;
  });
}

function setHeader(title, sub, actions = '') {
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub || '';
  const host = document.getElementById('topbarActions');
  const fresh = host.cloneNode(false);
  host.replaceWith(fresh);
  fresh.innerHTML = actions;
}

function statusBadge(status) {
  return `<span class="badge badge-${status}">${titleCase(status)}</span>`;
}

async function refreshMessageCount() {
  try {
    const res = await api('/api/admin/notifications?status=queued&limit=100');
    const n = (res.counts?.queued || 0);
    const el = $('#msgCount');
    el.textContent = n > 99 ? '99+' : n;
    el.classList.toggle('hidden', n === 0);
  } catch { /* ignore */ }
}

/* ══ modal helpers ══════════════════════════════════════════════════════ */

function openModal({ title, body, footer = '', wide = false, onMount }) {
  const root = $('#modalRoot');
  root.innerHTML = html`
    <div class="modal-backdrop" data-close="1">
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <header><h3>${title}</h3><button class="icon-btn" type="button" data-close="1" aria-label="Close">×</button></header>
        <div class="body">${raw(body)}</div>
        <footer>${raw(footer || '<button class="btn btn-ghost" type="button" data-close="1">Close</button>')}</footer>
      </div>
    </div>`;
  root.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', (e) => { if (e.target === el) closeModal(); });
  });
  document.addEventListener('keydown', escClose);
  onMount?.(root.querySelector('.modal'));
  return root.querySelector('.modal');
}

function closeModal() {
  $('#modalRoot').innerHTML = '';
  document.removeEventListener('keydown', escClose);
}

function escClose(e) { if (e.key === 'Escape') closeModal(); }

function formValues(form) {
  const out = {};
  for (const el of form.querySelectorAll('[name]')) {
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

/* ══ quick add & add-to-calendar drawer ═════════════════════════════════ */

document.addEventListener('click', (e) => {
  if (e.target.closest('.quick-add')) return;
  $$('.quick-add-menu').forEach((menu) => menu.classList.add('hidden'));
  $$('#quickAddBtn').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
});

function quickAddButton() {
  return `<div class="quick-add">
    <button class="btn btn-sm" type="button" id="quickAddBtn" aria-haspopup="menu" aria-expanded="false">+ Add</button>
    <div class="quick-add-menu hidden" id="quickAddMenu" role="menu">
      <button type="button" role="menuitem" data-quick="appointment"><b>Appointment</b><span>Book one or more services</span></button>
      <button type="button" role="menuitem" data-quick="walkin"><b>Walk-in</b><span>Book the next free slot today</span></button>
      <button type="button" role="menuitem" data-quick="block"><b>Block</b><span>Hold a single slot</span></button>
      <button type="button" role="menuitem" data-quick="blocks"><b>Multiple blocks</b><span>Batch or repeat time</span></button>
      <button type="button" role="menuitem" data-quick="waiting"><b>Waiting List</b><span>Add a client to the list</span></button>
    </div>
  </div>`;
}

function bindQuickAdd(date = state.date) {
  const btn = $('#quickAddBtn');
  const menu = $('#quickAddMenu');
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const hidden = menu.classList.toggle('hidden');
    btn.setAttribute('aria-expanded', String(!hidden));
  });
  on(menu, 'click', '[data-quick]', (e, item) => {
    menu.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
    if (item.dataset.quick === 'appointment') openAppointmentDrawer({ date });
    else if (item.dataset.quick === 'walkin') openAppointmentDrawer({ date: salonToday(), source: 'walkin', time: 'now' });
    else if (item.dataset.quick === 'block') openBlockDrawer({ date, multiple: false });
    else if (item.dataset.quick === 'blocks') openBlockDrawer({ date, multiple: true });
    else if (item.dataset.quick === 'waiting') waitlistModal(date);
  });
}

function openDrawer({ title, subtitle = '', body, footer = '', onMount }) {
  const root = $('#modalRoot');
  root.innerHTML = html`
    <div class="drawer-backdrop" data-close="1">
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="${title}">
        <header>
          <div>
            <h3>${title}</h3>
            ${subtitle ? `<div class="small muted">${subtitle}</div>` : ''}
          </div>
          <button class="icon-btn" type="button" data-close="1" aria-label="Close">×</button>
        </header>
        <div class="drawer-body">${raw(body)}</div>
        <footer>${raw(footer)}</footer>
      </aside>
    </div>`;
  root.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', (e) => { if (e.target === el) closeModal(); });
  });
  document.addEventListener('keydown', escClose);
  onMount?.(root.querySelector('.drawer'));
  return root.querySelector('.drawer');
}

function addMinutesStr(time, minutes) {
  const [h, m] = String(time || '00:00').split(':').map(Number);
  const total = Math.max(0, Math.min(23 * 60 + 59, (h || 0) * 60 + (m || 0) + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function salonZoneParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: salonTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function salonOffsetMs(date) {
  const p = salonZoneParts(date);
  const [y, m, d] = p.date.split('-').map(Number);
  const [hh, mm] = p.time.split(':').map(Number);
  const wholeMinute = Math.floor(date.getTime() / 60000) * 60000;
  return Date.UTC(y, m - 1, d, hh, mm) - wholeMinute;
}

// Salon wall-clock time to a UTC instant, so a weekly repeat keeps its local
// time across daylight-saving changes.
function zonedToUtcIso(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ts = guess - salonOffsetMs(new Date(guess));
  ts = guess - salonOffsetMs(new Date(ts));
  return new Date(ts).toISOString();
}

function addMonthsClampedUtc(date, months) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const day = date.getUTCDate();
  const last = new Date(Date.UTC(y, m + months + 1, 0, 12)).getUTCDate();
  return new Date(Date.UTC(y, m + months, Math.min(day, last), 12));
}

function occurrenceStarts(firstIso, frequency, count) {
  const local = salonZoneParts(new Date(firstIso));
  const [y, m, d] = local.date.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1, d, 12));
  const starts = [firstIso];
  for (let i = 1; i < count; i += 1) {
    let next;
    if (frequency === 'monthly') {
      next = addMonthsClampedUtc(base, i);
    } else {
      next = new Date(base.getTime() + i * (frequency === 'fortnightly' ? 14 : 7) * 86400000);
    }
    const dateStr = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
    starts.push(zonedToUtcIso(dateStr, local.time));
  }
  return starts;
}

async function ensureBookingData() {
  if (!state.services.length || !state.staff.length) {
    const [s, t] = await Promise.all([api('/api/admin/services'), api('/api/admin/staff')]);
    state.services = s.services;
    state.staff = t.staff;
  }
}

function openAppointmentDrawer(options = {}) {
  return openCalendarDrawer({ ...options, mode: 'appointment' });
}

function openBlockDrawer(options = {}) {
  return openCalendarDrawer({ ...options, mode: 'block' });
}

async function openCalendarDrawer({ date = state.date, staffId = 'any', time = '', mode = 'appointment', multiple = false, source = 'admin' } = {}) {
  await ensureBookingData();
  const services = state.services.filter((s) => s.active);
  const staff = state.staff.filter((s) => s.active);
  const rows = [{ serviceId: '', staffId: staffId || 'any' }];
  let selectedClient = null;
  let newClientOpen = false;
  let activeTab = mode;
  let slotRequest = 0;
  let lastSlotValue = time;

  const serviceOptions = (selected) => [
    '<option value="">Choose a service</option>',
    ...services.map((s) => `<option value="${s.id}" ${s.id === selected ? 'selected' : ''}>${escapeHtml(s.name)} — ${money(s.price_pence)}</option>`),
  ].join('');
  const staffOptions = (selected) => [
    '<option value="any">Any available</option>',
    ...staff.map((m) => `<option value="${m.id}" ${m.id === selected ? 'selected' : ''}>${escapeHtml(m.name)}</option>`),
  ].join('');
  const blockStaffOptions = staff.length
    ? staff.map((m, i) => `<option value="${m.id}" ${i === 0 ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')
    : '<option value="">No active staff</option>';

  const body = html`
    <div class="seg drawer-tabs" role="tablist">
      <button type="button" class="${mode === 'appointment' ? 'active' : ''}" data-drawer-tab="appointment">Appointment</button>
      <button type="button" class="${mode === 'block' ? 'active' : ''}" data-drawer-tab="block">Block</button>
    </div>

    <div class="drawer-pane ${mode === 'appointment' ? '' : 'hidden'}" data-pane="appointment">
      <section class="drawer-section">
        <h4>When</h4>
        <div class="drawer-grid">
          <div class="field"><label>Date</label><input name="apptDate" type="date" value="${date}"></div>
          <div class="field"><label data-start-label>Start time</label>
            <select name="apptStart"><option value="">Add a service first</option></select>
            <input type="time" name="apptStartFlex" step="60" data-flex-time aria-label="Exact arrival time" hidden>
          </div>
          <div class="field"><label>Booking type</label>
            <select name="apptSource">
              <option value="admin" ${source === 'admin' ? 'selected' : ''}>Desk booking</option>
              <option value="walkin" ${source === 'walkin' ? 'selected' : ''}>Walk-in</option>
              <option value="phone" ${source === 'phone' ? 'selected' : ''}>Phone</option>
            </select>
          </div>
        </div>
        <span class="small muted drawer-slot-hint" data-slot-hint hidden></span>
        <button type="button" class="btn btn-ghost btn-xs" data-next-free hidden>Use next free slot</button>
        <label class="check drawer-check"><input type="checkbox" name="apptRepeat"> Repeat this appointment</label>
        <div class="drawer-grid hidden" data-repeat-fields>
          <div class="field"><label>Repeat</label>
            <select name="apptRepeatFreq">
              <option value="weekly">Every week</option>
              <option value="fortnightly">Every 2 weeks</option>
              <option value="monthly">Every month</option>
            </select>
          </div>
          <div class="field"><label>Occurrences</label>
            <select name="apptRepeatCount">
              <option>2</option><option>3</option><option selected>4</option><option>6</option><option>8</option>
            </select>
          </div>
        </div>
      </section>

      <section class="drawer-section">
        <h4>Client</h4>
        <div class="field full">
          <label>Add or search for a client</label>
          <input name="apptClientSearch" placeholder="Name or phone" autocomplete="off">
          <div id="drawerClientHits" class="drawer-hits"></div>
        </div>
        <div id="drawerClientSelected" class="drawer-client hidden"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="drawerNewClient">+ New client</button>
        <div id="drawerNewClientFields" class="drawer-grid hidden">
          <div class="field"><label>First name</label><input name="apptFirstName"></div>
          <div class="field"><label>Last name</label><input name="apptLastName"></div>
          <div class="field"><label>Mobile</label><input name="apptPhone" placeholder="07700 900123"></div>
          <div class="field"><label>Email</label><input name="apptEmail" type="email"></div>
        </div>
      </section>

      <section class="drawer-section">
        <div class="drawer-section-head"><h4>Services</h4><span class="small muted">One stylist per appointment</span></div>
        <div id="drawerServiceRows" class="service-rows"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="drawerAddService">+ Add service</button>
      </section>

      <section class="drawer-section">
        <details class="drawer-note">
          <summary>+ Add appointment note</summary>
          <textarea name="apptNotes" rows="3" placeholder="Anything the team should know"></textarea>
        </details>
      </section>
    </div>

    <div class="drawer-pane ${mode === 'block' ? '' : 'hidden'}" data-pane="block">
      <section class="drawer-section">
        <h4>Block time</h4>
        <div class="field"><label>Staff member</label><select name="blockStaff">${blockStaffOptions}</select></div>
        <div id="blockRows" class="block-rows"></div>
        <button type="button" class="btn btn-ghost btn-sm ${multiple ? '' : 'hidden'}" id="blockAddRow">+ Add another block</button>
      </section>
      <section class="drawer-section">
        <label class="check drawer-check"><input type="checkbox" name="blockRepeat"> Repeat these blocks</label>
        <div class="drawer-grid hidden" data-block-repeat-fields>
          <div class="field"><label>Repeat every</label>
            <select name="blockRepeatFreq">
              <option value="weekly">Week</option>
              <option value="fortnightly">2 weeks</option>
            </select>
          </div>
          <div class="field"><label>Occurrences</label>
            <select name="blockRepeatCount">
              <option>2</option><option>3</option><option selected>4</option><option>6</option><option>8</option>
            </select>
          </div>
        </div>
      </section>
      <section class="drawer-section">
        <div class="field"><label>Reason / note</label><input name="blockReason" maxlength="200" placeholder="Break, training, personal"></div>
      </section>
    </div>`;

  const drawer = openDrawer({
    title: 'Add to Calendar',
    subtitle: longDate(date),
    body,
    footer: `
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="drawerSave">${mode === 'block' ? 'Save block' : 'Save'}</button>`,
  });

  const form = drawer.querySelector('.drawer-body');
  const saveBtn = drawer.querySelector('#drawerSave');
  const slotSelect = form.querySelector('[name="apptStart"]');
  const slotHint = form.querySelector('[data-slot-hint]');
  const setSlotHint = (text) => {
    slotHint.textContent = text || '';
    slotHint.hidden = !text;
  };
  const sourceSelect = form.querySelector('[name="apptSource"]');
  const startLabel = form.querySelector('[data-start-label]');
  const flexTimeInput = form.querySelector('[name="apptStartFlex"]');
  const nextFreeBtn = form.querySelector('[data-next-free]');
  const repeatToggle = form.querySelector('[name="apptRepeat"]');
  const repeatFields = form.querySelector('[data-repeat-fields]');
  let flexTouched = false;
  const isFlex = () => sourceSelect.value === 'walkin';
  const currentSalonTime = () => salonZoneParts(new Date()).time;
  const defaultFlexTime = () => (time && time !== 'now'
    ? time
    : (form.querySelector('[name="apptDate"]').value === salonToday() ? currentSalonTime() : '10:00'));

  const applySource = (value) => {
    const flex = value === 'walkin';
    slotSelect.hidden = flex;
    flexTimeInput.hidden = !flex;
    startLabel.textContent = flex ? 'Arrival time' : 'Start time';
    if (flex && !flexTouched) flexTimeInput.value = defaultFlexTime();
    repeatToggle.disabled = flex;
    if (flex) {
      repeatToggle.checked = false;
      repeatFields.classList.add('hidden');
    }
    nextFreeBtn.hidden = !flex;
  };
  sourceSelect.addEventListener('change', () => {
    applySource(sourceSelect.value);
    refreshSlots();
  });
  flexTimeInput.addEventListener('input', () => { flexTouched = true; });
  nextFreeBtn.addEventListener('click', () => {
    const first = [...slotSelect.options].find((o) => o.value);
    if (!first) return;
    flexTimeInput.value = salonZoneParts(new Date(first.value)).time;
    flexTouched = true;
    flexTimeInput.focus();
  });

  const setTab = (tab) => {
    activeTab = tab;
    drawer.querySelectorAll('[data-drawer-tab]').forEach((b) => b.classList.toggle('active', b.dataset.drawerTab === tab));
    drawer.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== tab));
    saveBtn.textContent = tab === 'block' ? 'Save block' : 'Save';
  };
  drawer.querySelectorAll('[data-drawer-tab]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.drawerTab));
  });

  const rowsHost = form.querySelector('#drawerServiceRows');
  const renderServiceRows = () => {
    rowsHost.innerHTML = rows.map((row, index) => {
      const svc = services.find((s) => s.id === row.serviceId);
      return `<div class="service-row" data-row="${index}">
        <div class="field"><label>Service / price</label><select data-service>${serviceOptions(row.serviceId)}</select></div>
        <div class="service-meta"><span>${svc ? `${svc.duration_min} min` : '—'}</span><span>${svc ? money(svc.price_pence) : '—'}</span></div>
        <div class="field"><label>Stylist</label><select data-staff>${staffOptions(row.staffId)}</select></div>
        <button class="icon-btn" type="button" data-remove-service ${rows.length === 1 ? 'disabled' : ''} aria-label="Remove service">×</button>
      </div>`;
    }).join('');
  };

  const refreshSlots = async () => {
    const serviceIds = rows.map((r) => r.serviceId).filter(Boolean);
    const dateVal = form.querySelector('[name="apptDate"]').value;
    const staffVal = rows[0]?.staffId || 'any';
    if (!serviceIds.length) { slotSelect.innerHTML = '<option value="">Add a service first</option>'; setSlotHint(''); nextFreeBtn.hidden = true; return; }
    if (!dateVal) { slotSelect.innerHTML = '<option value="">Choose a date</option>'; setSlotHint(''); nextFreeBtn.hidden = true; return; }
    const request = ++slotRequest;
    slotSelect.innerHTML = '<option value="">Loading…</option>';
    setSlotHint('Checking availability…');
    try {
      const res = await api(`/api/admin/availability?serviceIds=${serviceIds.join(',')}&staffId=${staffVal}&date=${dateVal}`);
      if (request !== slotRequest) return;
      slotSelect.innerHTML = res.slots.length
        ? res.slots.map((s) => `<option value="${s.start}">${new Date(s.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} — ${escapeHtml(s.staffName)}</option>`).join('')
        : '<option value="">No slots that day</option>';
      nextFreeBtn.hidden = !isFlex() || !res.slots.length;
      if (isFlex()) {
        const next = res.slots[0] ? salonZoneParts(new Date(res.slots[0].start)).time : '';
        setSlotHint(res.slots.length
          ? `${res.slots.length} free start${res.slots.length === 1 ? '' : 's'} left. Type the exact arrival time${next ? ` or use ${next}` : ''}.`
          : (res.message || 'No free gap left. Try another date or stylist.'));
      } else {
        setSlotHint(res.slots.length
          ? `${res.slots.length} time${res.slots.length === 1 ? '' : 's'} available — walk-ins can take the next free slot.`
          : (res.message || 'No free gap that day. Try another date or stylist.'));
      }
      if (lastSlotValue === 'now') {
        const first = [...slotSelect.options].find((o) => o.value);
        if (first) slotSelect.value = first.value;
      } else if (lastSlotValue) {
        const match = [...slotSelect.options].find((o) => o.value && o.textContent.trim().startsWith(lastSlotValue));
        if (match) slotSelect.value = match.value;
      }
    } catch {
      if (request === slotRequest) {
        slotSelect.innerHTML = '<option value="">Could not load slots</option>';
        setSlotHint('Could not load availability. Try again.');
        nextFreeBtn.hidden = true;
      }
    }
  };

  on(rowsHost, 'change', '[data-service]', (e, sel) => {
    const index = Number(sel.closest('[data-row]').dataset.row);
    rows[index].serviceId = sel.value;
    const svc = services.find((s) => s.id === sel.value);
    const meta = sel.closest('.service-row').querySelector('.service-meta');
    if (meta) meta.innerHTML = `<span>${svc ? `${svc.duration_min} min` : '—'}</span><span>${svc ? money(svc.price_pence) : '—'}</span>`;
    refreshSlots();
  });
  on(rowsHost, 'change', '[data-staff]', (e, sel) => {
    rows.forEach((row) => { row.staffId = sel.value; });
    rowsHost.querySelectorAll('[data-staff]').forEach((s) => { s.value = sel.value; });
    refreshSlots();
  });
  on(rowsHost, 'click', '[data-remove-service]', (e, btn) => {
    if (rows.length === 1) return;
    rows.splice(Number(btn.closest('[data-row]').dataset.row), 1);
    renderServiceRows();
    refreshSlots();
  });
  form.querySelector('#drawerAddService').addEventListener('click', () => {
    rows.push({ serviceId: '', staffId: rows[0]?.staffId || 'any' });
    renderServiceRows();
  });
  slotSelect.addEventListener('change', () => {
    const text = slotSelect.selectedOptions[0]?.textContent?.trim() || '';
    if (text && slotSelect.value) lastSlotValue = text.slice(0, 5);
  });
  form.querySelector('[name="apptDate"]').addEventListener('change', () => {
    if (isFlex() && !flexTouched) flexTimeInput.value = defaultFlexTime();
    refreshSlots();
  });

  repeatToggle.addEventListener('change', () => repeatFields.classList.toggle('hidden', !repeatToggle.checked));

  const searchInput = form.querySelector('[name="apptClientSearch"]');
  const hitsEl = form.querySelector('#drawerClientHits');
  const selectedEl = form.querySelector('#drawerClientSelected');
  const newFields = form.querySelector('#drawerNewClientFields');
  const newBtn = form.querySelector('#drawerNewClient');

  const setClient = (client) => {
    selectedClient = client;
    selectedEl.innerHTML = client
      ? `<span class="cal-avatar">${escapeHtml(initials(`${client.first_name} ${client.last_name}`))}</span>
         <div><b>${escapeHtml(`${client.first_name} ${client.last_name}`.trim())}</b><small>${escapeHtml(client.phone)}</small></div>
         <button class="icon-btn" type="button" id="drawerClearClient" aria-label="Clear client">×</button>`
      : '';
    selectedEl.classList.toggle('hidden', !client);
    newFields.classList.toggle('hidden', Boolean(client) || !newClientOpen);
    if (client) { searchInput.value = ''; hitsEl.innerHTML = ''; }
  };
  on(selectedEl, 'click', '#drawerClearClient', () => setClient(null));
  newBtn.addEventListener('click', () => {
    newClientOpen = !newClientOpen;
    if (newClientOpen) setClient(null);
    newFields.classList.toggle('hidden', !newClientOpen);
  });
  searchInput.addEventListener('input', debounce(async () => {
    const term = searchInput.value.trim();
    if (term.length < 2) { hitsEl.innerHTML = ''; return; }
    try {
      const res = await api(`/api/admin/customers?q=${encodeURIComponent(term)}&limit=6`);
      hitsEl.innerHTML = res.customers.map((c) => `<button type="button" class="btn btn-ghost btn-xs" data-drawer-client="${c.id}"
        data-name="${escapeHtml(c.first_name)}" data-last="${escapeHtml(c.last_name)}" data-phone="${escapeHtml(c.phone)}" data-email="${escapeHtml(c.email || '')}">
        ${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)} · ${escapeHtml(c.phone)}</button>`).join('');
    } catch { hitsEl.innerHTML = ''; }
  }, 250));
  on(hitsEl, 'click', '[data-drawer-client]', (e, btn) => {
    setClient({
      id: btn.dataset.drawerClient, first_name: btn.dataset.name, last_name: btn.dataset.last,
      phone: btn.dataset.phone, email: btn.dataset.email,
    });
    hitsEl.innerHTML = '';
  });

  const blockRowsHost = form.querySelector('#blockRows');
  const blockAddBtn = form.querySelector('#blockAddRow');
  const baseStart = time || '10:00';
  const blockRows = [{ date, start: baseStart, end: addMinutesStr(baseStart, 30) }];
  if (multiple) blockRows.push({ date, start: addMinutesStr(baseStart, 30), end: addMinutesStr(baseStart, 60) });
  const renderBlockRows = () => {
    blockRowsHost.innerHTML = blockRows.map((row, index) => `<div class="block-row" data-block-row="${index}">
      <div class="field"><label>Date</label><input type="date" data-block-date value="${row.date}"></div>
      <div class="field"><label>Start</label><input type="time" data-block-start value="${row.start}"></div>
      <div class="field"><label>End</label><input type="time" data-block-end value="${row.end}"></div>
      <button class="icon-btn" type="button" data-block-remove ${blockRows.length === 1 ? 'disabled' : ''} aria-label="Remove block">×</button>
    </div>`).join('');
  };
  on(blockRowsHost, 'click', '[data-block-remove]', (e, btn) => {
    if (blockRows.length === 1) return;
    blockRows.splice(Number(btn.closest('[data-block-row]').dataset.blockRow), 1);
    renderBlockRows();
  });
  blockAddBtn.addEventListener('click', () => {
    const last = blockRows[blockRows.length - 1] || { date, start: '10:00', end: '10:30' };
    blockRows.push({ date: last.date, start: last.end, end: addMinutesStr(last.end, 30) });
    renderBlockRows();
  });
  const blockRepeatToggle = form.querySelector('[name="blockRepeat"]');
  const blockRepeatFields = form.querySelector('[data-block-repeat-fields]');
  blockRepeatToggle.addEventListener('change', () => blockRepeatFields.classList.toggle('hidden', !blockRepeatToggle.checked));

  renderServiceRows();
  renderBlockRows();
  setTab(mode);
  applySource(source);
  refreshSlots();

  saveBtn.addEventListener('click', async () => {
    const v = formValues(form);

    if (activeTab === 'block') {
      const entries = [...blockRowsHost.querySelectorAll('[data-block-row]')].map((row) => ({
        date: row.querySelector('[data-block-date]').value,
        start: row.querySelector('[data-block-start]').value,
        end: row.querySelector('[data-block-end]').value,
      }));
      if (entries.some((entry) => !entry.date || !entry.start || !entry.end)) {
        toast('Fill in the date and times for each block', 'bad');
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        const res = await api('/api/admin/blocks', {
          method: 'POST',
          body: {
            staffId: v.blockStaff,
            reason: v.blockReason,
            entries,
            repeat: v.blockRepeat ? { frequency: v.blockRepeatFreq, count: Number(v.blockRepeatCount) } : null,
          },
        });
        closeModal();
        setCalendarDate(entries[0].date);
        const skipped = res.skipped?.length || 0;
        toast(`Blocked ${res.created.length} slot${res.created.length === 1 ? '' : 's'}${skipped ? ` · ${skipped} skipped` : ''}`, skipped ? 'bad' : 'ok');
      } catch (err) {
        toast(err.message, 'bad');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save block';
      }
      return;
    }

    const serviceIds = rows.map((r) => r.serviceId).filter(Boolean);
    if (!serviceIds.length) { toast('Add at least one service', 'bad'); return; }
    const flexible = v.apptSource === 'walkin';
    const startIso = flexible ? zonedToUtcIso(v.apptDate, v.apptStartFlex) : v.apptStart;
    if (!v.apptDate || !startIso || Number.isNaN(Date.parse(startIso))) { toast('Choose a date and time', 'bad'); return; }
    if (!selectedClient && (!v.apptFirstName || !v.apptPhone)) { toast('Add a client name and mobile', 'bad'); return; }

    const count = v.apptRepeat ? Number(v.apptRepeatCount) : 1;
    const starts = occurrenceStarts(startIso, v.apptRepeatFreq, count);
    const customer = selectedClient ? {} : {
      firstName: v.apptFirstName, lastName: v.apptLastName, phone: v.apptPhone, email: v.apptEmail,
    };
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    // Check every repeat date before writing anything, so a repeat never
    // leaves a half-booked series behind.
    if (starts.length > 1) {
      const missing = [];
      for (const start of starts.slice(1)) {
        const day = salonZoneParts(new Date(start)).date;
        try {
          const av = await api(`/api/public/availability?serviceIds=${serviceIds.join(',')}&staffId=${rows[0]?.staffId || 'any'}&date=${day}`);
          if (!av.slots.some((slot) => slot.start === start)) missing.push(shortDate(day));
        } catch {
          missing.push(shortDate(day));
        }
      }
      if (missing.length) {
        toast(`No availability on ${missing.join(', ')}. Choose another time or turn off repeat.`, 'bad');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save';
        return;
      }
    }

    let saved = 0;
    let firstDate = null;
    let failure = '';
    for (const start of starts) {
      try {
        const res = await api('/api/admin/appointments', {
          method: 'POST',
          body: {
            serviceIds,
            staffId: rows[0]?.staffId || 'any',
            start,
            customer,
            customerId: selectedClient?.id || undefined,
            notes: v.apptNotes,
            source: v.apptSource || 'admin',
            status: 'confirmed',
          },
        });
        saved += 1;
        if (!firstDate) firstDate = res.appointment.date;
      } catch (err) {
        failure = err.message;
        break;
      }
    }

    if (!saved) {
      toast(failure || 'Could not save the appointment', 'bad');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
      return;
    }
    closeModal();
    setCalendarDate(firstDate || v.apptDate);
    if (failure) toast(`Saved ${saved} of ${starts.length}; ${failure}`, 'bad');
    else toast(saved > 1 ? `Booked ${saved} appointments` : 'Appointment added');
  });
}

function blockDetailsModal(block) {
  if (!block) return;
  const modal = openModal({
    title: 'Blocked time',
    body: html`
      <div class="small muted" style="margin-bottom:.5rem">${escapeHtml(block.staff_name || 'Team')} · ${escapeHtml(block.block_date)}</div>
      <p style="margin:.2rem 0"><b>${escapeHtml(block.start_time)}–${escapeHtml(block.end_time)}</b></p>
      <p style="margin:.2rem 0">${escapeHtml(block.reason || 'No reason recorded')}</p>`,
    footer: `
      <button class="btn btn-ghost" type="button" data-close="1">Close</button>
      <button class="btn btn-danger" type="button" id="deleteBlock">Remove block</button>`,
  });
  modal.querySelector('#deleteBlock').addEventListener('click', async () => {
    try {
      await api(`/api/admin/blocks/${block.id}`, { method: 'DELETE' });
      closeModal();
      calendar();
      toast('Block removed');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ══ dashboard ══════════════════════════════════════════════════════════ */

async function dashboard() {
  const data = await api(`/api/admin/dashboard?date=${state.date}`);
  const k = data.kpis;
  setHeader('Dashboard', longDate(state.date), `
    <button class="btn btn-ghost btn-sm" data-day="-1">←</button>
    <input type="date" id="dashDate" value="${state.date}" style="border:1px solid var(--line);border-radius:9px;padding:.4rem .5rem">
    <button class="btn btn-ghost btn-sm" data-day="1">→</button>
    <button class="btn btn-sm" id="newBooking">+ New booking</button>`);

  $('#dashDate').addEventListener('change', (e) => { state.date = e.target.value; dashboard(); });
  on($('#topbarActions'), 'click', '[data-day]', (e, btn) => {
    state.date = addDaysStr(state.date, Number(btn.dataset.day));
    dashboard();
  });
  $('#newBooking').addEventListener('click', () => bookingModal());

  $('#view').innerHTML = html`
    <div class="grid grid-4">
      <div class="kpi"><span>Takings</span><b>${money(k.revenuePence)}</b><small>${money(k.projectedPence)} booked today</small></div>
      <div class="kpi"><span>Appointments</span><b>${k.bookings}</b><small>${k.completed} completed · ${k.noShows} no-show</small></div>
      <div class="kpi"><span>Utilisation</span><b>${k.utilisation}%</b><small>of rostered time</small></div>
      <div class="kpi"><span>New clients</span><b>${k.newClients}</b><small>${k.unreadAlerts} unread alerts</small></div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>${longDate(state.date)}</h3>
        <span class="hint">${data.appointments.length} appointments · ${data.shifts.length} shifts rostered</span>
      </div>
      <div class="appt-list">
        ${data.appointments.length ? data.appointments.map((a) => html`
          <div class="appt">
            <span class="time">${a.time}</span>
            <span class="bar" style="--c:${a.staff_colour}"></span>
            <span class="who">
              <b>${a.first_name} ${a.last_name}</b>
              <small>${a.items.map((i) => i.name_snapshot).join(' + ')} · ${a.staff_name} · ${money(a.total_pence)}</small>
            </span>
            <span class="acts">
              ${statusBadge(a.status)}
              ${a.status === 'confirmed' ? raw(`<button class="btn btn-ghost btn-xs" data-status="arrived" data-id="${a.id}">Arrived</button>`) : raw('')}
              ${['confirmed', 'arrived'].includes(a.status) ? raw(`<button class="btn btn-ghost btn-xs" data-status="completed" data-id="${a.id}">Complete</button>`) : raw('')}
              ${['confirmed', 'arrived'].includes(a.status) ? raw(`<button class="btn btn-ghost btn-xs" data-status="no_show" data-id="${a.id}">No-show</button>`) : raw('')}
              ${a.status !== 'cancelled' ? raw(`<button class="btn btn-ghost btn-xs" data-open="${a.id}">Open</button>`) : raw('')}
            </span>
          </div>`).join('') : '<div class="empty">Nothing booked. A quiet day — or a chance to fill it.</div>'}
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3>Today by team</h3><span class="hint">services + packages</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Team</th><th class="num">Services</th><th class="num">Packages</th><th class="num">Total</th></tr></thead>
          <tbody>${data.teamSales.staff.map((m) => `
            <tr>
              <td><b>${escapeHtml(m.name)}</b><br><span class="small muted">${m.appointments} appointments · ${m.servicesSold} services</span></td>
              <td class="num">${money(m.serviceRevenue)}</td>
              <td class="num">${m.packagesSold ? money(m.packageRevenue) : '—'}<br><span class="small muted">${m.packagesSold} sold</span></td>
              <td class="num"><b>${money(m.totalRevenue)}</b></td>
            </tr>`).join('') || '<tr><td colspan="4" class="empty">No sales yet today.</td></tr>'}</tbody>
        </table></div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3>Birthdays this week</h3>
          <button class="btn btn-ghost btn-xs" id="runBirthdays">Send today's wishes</button>
        </div>
        ${data.birthdays.length ? data.birthdays.map((b) => html`
          <div class="conflict">
            <span class="tag">🎂 ${shortDate(b.date)}</span>
            <span><b>${b.first_name} ${b.last_name}</b><br><span class="small muted">${b.phone}</span></span>
          </div>`).join('') : '<div class="empty">No birthdays in the next seven days.</div>'}
      </div>
    </div>`;

  on($('#view'), 'click', '[data-status]', async (e, btn) => {
    try {
      await api(`/api/admin/appointments/${btn.dataset.id}/status`, {
        method: 'POST', body: { status: btn.dataset.status },
      });
      toast('Updated');
      dashboard();
      refreshMessageCount();
    } catch (err) { toast(err.message, 'bad'); }
  });
  on($('#view'), 'click', '[data-open]', (e, btn) => appointmentModal(btn.dataset.open));
  const runBtn = $('#runBirthdays');
  if (runBtn) {
    runBtn.addEventListener('click', async () => {
      try {
        const r = await api('/api/admin/birthdays/run', { method: 'POST', body: {} });
        toast(r.skipped === 'already_run' ? "Today's birthday messages already sent" : `Queued ${r.queued} birthday message${r.queued === 1 ? '' : 's'}`);
        refreshMessageCount();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }
}

async function appointmentModal(id) {
  const { appointment: a } = await api(`/api/admin/appointments/${id}`);
  let pkgs = [];
  try { pkgs = (await api(`/api/admin/customers/${a.customer_id}/packages`)).purchases || []; } catch { /* non-fatal */ }
  const itemServiceIds = a.items.map((i) => i.service_id);
  const usable = pkgs.filter((p) => p.status === 'active' && p.sessions_left > 0
    && (p.plan?.serviceIds || []).some((sid) => itemServiceIds.includes(sid)));
  const body = html`
    <div class="client-head">
      <div class="avatar">${initials(`${a.first_name} ${a.last_name}`)}</div>
      <div>
        <h4>${a.first_name} ${a.last_name} ${statusBadge(a.status)}</h4>
        <div class="small muted">${a.reference} · ${a.phone} · ${a.source}</div>
      </div>
    </div>
    <div class="form-grid">
      <div><span class="small muted">When</span><br><b>${longDate(a.date)} ${a.time}–${a.endTime}</b></div>
      <div><span class="small muted">With</span><br><b>${a.staff_name}</b></div>
      <div><span class="small muted">Services</span><br><b>${a.items.map((i) => i.name_snapshot).join(' + ')}</b></div>
      <div><span class="small muted">Total</span><br><b>${money(a.total_pence)}</b> <span class="small muted">paid ${money(a.paid_pence)}</span>
        ${a.discount_pence ? html`<br><span class="small muted">discount applied ${money(a.discount_pence)}</span>` : raw('')}</div>
    </div>
    ${a.customer_notes || a.allergies || a.formula_notes ? html`
      <div class="card" style="margin-top:1rem;background:#fbf7f2">
        ${a.allergies ? html`<div class="small"><b>Allergies:</b> ${a.allergies}</div>` : raw('')}
        ${a.formula_notes ? html`<div class="small"><b>Formula:</b> ${a.formula_notes}</div>` : raw('')}
        ${a.customer_notes ? html`<div class="small"><b>Notes:</b> ${a.customer_notes}</div>` : raw('')}
      </div>` : raw('')}
    <div class="form-grid" style="margin-top:1rem">
      <div class="field full"><label>Appointment notes</label><textarea name="notes" rows="2">${a.notes}</textarea></div>
      <div class="field full"><label>Internal notes</label><textarea name="internal" rows="2">${a.internal_notes}</textarea></div>
      <div class="field"><label>Take payment (£)</label><input name="pay" type="number" min="0" step="0.01" placeholder="0.00"></div>
      <div class="field"><label>Method</label>
        <select name="method"><option value="card">Card</option><option value="cash">Cash</option><option value="transfer">Transfer</option></select>
      </div>
    </div>
    ${usable.length ? html`
      <div class="card" style="margin-top:1rem;background:#f7f3ec">
        <div class="card-head"><h3>Package session</h3><span class="hint">${usable.length} available</span></div>
        <div class="row">
          <select name="pkgId">${usable.map((p) => `<option value="${p.id}">${escapeHtml(p.plan_name)} — ${p.sessions_left} left${p.free_left ? ` · ${p.free_left} free` : ''}</option>`).join('')}</select>
          <button class="btn btn-sm" type="button" id="redeemPkg">Use a session</button>
        </div>
        <p class="small muted" style="margin:.5rem 0 0">Redeeming marks the covered services as paid by the package and reduces this appointment's balance.</p>
      </div>` : raw('')}`;

  const modal = openModal({
    title: 'Appointment',
    body,
    footer: `
      <button class="btn btn-danger" type="button" id="deleteAppt">Delete appointment</button>
      <span class="row-end"></span>
      <button class="btn btn-ghost" type="button" data-close="1">Close</button>
      <button class="btn btn-ghost" type="button" id="saveAppt">Save notes</button>
      <button class="btn btn-gold" type="button" id="payBtn">Record payment</button>`,
    wide: true,
  });

  const delApptBtn = modal.querySelector('#deleteAppt');
  if (delApptBtn) {
    delApptBtn.addEventListener('click', async () => {
      if (!confirm(`Are you sure you want to permanently delete appointment ${a.reference}?`)) return;
      try {
        await api(`/api/admin/appointments/${id}`, { method: 'DELETE' });
        toast('Appointment deleted');
        closeModal();
        route();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }

  modal.querySelector('#saveAppt').addEventListener('click', async () => {
    try {
      await api(`/api/admin/appointments/${id}`, {
        method: 'PATCH',
        body: { notes: modal.querySelector('[name="notes"]').value, internalNotes: modal.querySelector('[name="internal"]').value },
      });
      toast('Saved');
      closeModal();
      route();
    } catch (err) { toast(err.message, 'bad'); }
  });

  modal.querySelector('#payBtn').addEventListener('click', async () => {
    const amount = Math.round(Number(modal.querySelector('[name="pay"]').value || 0) * 100);
    if (!amount) { toast('Enter an amount', 'bad'); return; }
    try {
      await api(`/api/admin/appointments/${id}/payment`, {
        method: 'POST', body: { amountPence: amount, method: modal.querySelector('[name="method"]').value },
      });
      toast('Payment recorded');
      closeModal();
      route();
    } catch (err) { toast(err.message, 'bad'); }
  });

  const redeemBtn = modal.querySelector('#redeemPkg');
  if (redeemBtn) {
    redeemBtn.addEventListener('click', async () => {
      const purchaseId = modal.querySelector('[name="pkgId"]').value;
      if (!purchaseId || !confirm('Use one session from this package for this appointment?')) return;
      try {
        const out = await api(`/api/admin/package-purchases/${purchaseId}/redeem`, {
          method: 'POST', body: { appointmentId: id },
        });
        toast(out.isFree ? 'Free session used' : 'Package session used');
        closeModal();
        route();
        refreshMessageCount();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }
}

/* ══ calendar ═══════════════════════════════════════════════════════════ */

let calendarTimer = null;
const CAL_PX_PER_MIN = 1.2;

const salonTimeZone = () => state.salon?.timezone || 'Europe/London';

function salonToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: salonTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function stopCalendarClock() {
  if (calendarTimer) { clearInterval(calendarTimer); calendarTimer = null; }
}

function timeToMin(value) {
  const [h, m] = String(value || '0:0').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function minToTime(min) {
  const m = Math.max(0, Math.min(24 * 60, Math.round(min)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function sourceLabel(source) {
  return { online: 'Online', walkin: 'Walk-in', phone: 'Phone', admin: 'Desk', instagram: 'Instagram' }[source] || titleCase(source);
}

function paidBadge(appointment) {
  if (!appointment.total_pence) return '<span class="badge badge-cancelled">No charge</span>';
  if (appointment.paid_pence >= appointment.total_pence) return '<span class="badge badge-completed">Paid</span>';
  if (appointment.paid_pence > 0) return '<span class="badge badge-pending">Part paid</span>';
  return '<span class="badge badge-pending">Unpaid</span>';
}

function setCalendarDate(date) {
  state.date = date;
  state.miniMonth = date.slice(0, 7);
  calendar();
}

function renderMiniCalendar() {
  const host = $('#miniCal');
  if (!host) return;
  if (state.view !== 'calendar') {
    host.classList.add('hidden');
    host.innerHTML = '';
    return;
  }
  host.classList.remove('hidden');
  if (!state.miniMonth) state.miniMonth = state.date.slice(0, 7);

  const [year, month] = state.miniMonth.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1, 12));
  const daysInMonth = new Date(Date.UTC(year, month, 0, 12)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const rangeStart = weekStartStr(state.date);
  const rangeEnd = addDaysStr(rangeStart, 6);
  const today = salonToday();
  const cells = [];

  for (let i = 0; i < offset; i += 1) cells.push('<span class="mini-cal-day blank"></span>');
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${state.miniMonth}-${String(day).padStart(2, '0')}`;
    const classes = ['mini-cal-day'];
    if (date === state.date) classes.push('selected');
    if (state.calView === 'week' && date >= rangeStart && date <= rangeEnd) classes.push('in-range');
    if (date === today) classes.push('today');
    cells.push(`<button type="button" class="${classes.join(' ')}" data-mini-day="${date}">${day}</button>`);
  }

  const label = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  host.innerHTML = `<div class="mini-cal-head">
      <button type="button" class="mini-cal-nav" data-mini-month="-1" aria-label="Previous month">‹</button>
      <b>${label}</b>
      <button type="button" class="mini-cal-nav" data-mini-month="1" aria-label="Next month">›</button>
    </div>
    <div class="mini-cal-dow">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span>${d}</span>`).join('')}</div>
    <div class="mini-cal-grid">${cells.join('')}</div>`;

  host.onclick = (e) => {
    const dayBtn = e.target.closest('[data-mini-day]');
    if (dayBtn) { setCalendarDate(dayBtn.dataset.miniDay); return; }
    const monthBtn = e.target.closest('[data-mini-month]');
    if (monthBtn) {
      const next = new Date(Date.UTC(year, month - 1 + Number(monthBtn.dataset.miniMonth), 1, 12));
      state.miniMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
      renderMiniCalendar();
    }
  };
}

async function calendar() {
  renderMiniCalendar();
  if (state.calView === 'week') return calendarWeek();
  return calendarDay();
}

function calendarViewToggle() {
  return html`<div class="seg" role="group" aria-label="Calendar view">
    <button type="button" data-cal="day" class="${state.calView === 'day' ? 'active' : ''}">Day</button>
    <button type="button" data-cal="week" class="${state.calView === 'week' ? 'active' : ''}">Week</button>
  </div>`;
}

// Replacing the view container (rather than only its innerHTML) drops the previous
// delegated listeners, so repeated calendar refreshes cannot stack click handlers.
function mountCalendarView(markup) {
  const host = document.getElementById('view');
  const fresh = host.cloneNode(false);
  host.replaceWith(fresh);
  fresh.innerHTML = markup;
}

function bindCalendarViewToggle() {
  on($('#view'), 'click', '[data-cal]', (e, btn) => {
    if (btn.dataset.cal === state.calView) return;
    state.calView = btn.dataset.cal;
    calendar();
  });
}

function waitlistBanner(count, context) {
  return `<div class="wait-banner">
    <span class="wait-count">${count}</span>
    <div class="wait-copy"><b>Waiting list</b><span>${count} client${count === 1 ? '' : 's'} waiting${context ? ` · ${escapeHtml(context)}` : ''}</span></div>
    <button class="btn btn-ghost btn-sm" type="button" data-wait-add>+ Add client</button>
    <button class="icon-btn" type="button" data-wait-dismiss aria-label="Dismiss waiting list">×</button>
  </div>`;
}

function startCalendarClock(rangeStart, pxPerMin, date) {
  stopCalendarClock();
  if (date !== salonToday()) return;
  const update = () => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: salonTimeZone(), hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date());
    const hh = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    const minutes = hh * 60 + mm;
    const top = (minutes - rangeStart) * pxPerMin;
    const column = document.querySelector('[data-cal-col]');
    const max = column ? column.clientHeight : 0;
    const visible = top >= 0 && top <= max;
    document.querySelectorAll('[data-now-line]').forEach((el) => {
      el.style.top = `${top}px`;
      el.classList.toggle('hidden', !visible);
    });
    const label = $('#calNowLabel');
    if (label) {
      label.style.top = `${top}px`;
      label.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      label.classList.toggle('hidden', !visible);
    }
  };
  update();
  calendarTimer = setInterval(update, 30000);
}

function appointmentCard(appointment, rangeStart) {
  const start = timeToMin(appointment.time);
  const end = Math.max(start + 15, timeToMin(appointment.endTime));
  const top = Math.max(0, (start - rangeStart) * CAL_PX_PER_MIN);
  const height = Math.max(30, (end - start) * CAL_PX_PER_MIN - 2);
  const services = appointment.items.map((i) => i.name_snapshot).join(' + ');
  return `<article class="cal-appt" data-open="${escapeHtml(appointment.id)}" style="--c:${escapeHtml(appointment.staff_colour || '#4a2340')};top:${top}px;height:${height}px">
    <div class="cal-appt-top">
      <span class="cal-time">${escapeHtml(appointment.time)}–${escapeHtml(appointment.endTime)}</span>
      <span class="cal-src">${escapeHtml(sourceLabel(appointment.source))}</span>
      <button type="button" class="cal-info" data-open="${escapeHtml(appointment.id)}" aria-label="Open appointment">i</button>
    </div>
    <b>${escapeHtml(appointment.first_name)} ${escapeHtml(appointment.last_name)}</b>
    <small>${escapeHtml(services)}</small>
    <div class="cal-badges">${paidBadge(appointment)} ${statusBadge(appointment.status)}</div>
  </article>`;
}

async function calendarDay() {
  stopCalendarClock();
  const data = await api(`/api/admin/calendar?from=${state.date}&to=${state.date}`);
  renderMiniCalendar();

  const date = state.date;
  const weekday = new Date(`${date}T12:00:00`).getDay();
  const hours = data.hours.find((h) => h.weekday === weekday);
  const closed = !hours || hours.closed;
  const staff = data.staff;
  const shifts = data.shifts.filter((s) => s.work_date === date);
  const leave = data.timeOff.filter((o) => o.start_date <= date && o.end_date >= date);
  const appointments = data.appointments.filter((a) => a.date === date);
  const waitCount = data.waitlist.length;
  const dayBlocks = (data.blocks || []).filter((b) => b.block_date === date);

  const openMin = closed ? 9 * 60 : timeToMin(hours.open_time);
  const closeMin = closed ? 17 * 60 : timeToMin(hours.close_time);
  const shiftStarts = shifts.map((s) => timeToMin(s.start_time));
  const shiftEnds = shifts.map((s) => timeToMin(s.end_time));
  const blockStarts = dayBlocks.map((b) => timeToMin(b.start_time));
  const blockEnds = dayBlocks.map((b) => timeToMin(b.end_time));
  let rangeStart = Math.floor(Math.min(openMin, ...shiftStarts, ...blockStarts) / 60) * 60;
  let rangeEnd = Math.ceil(Math.max(closeMin, ...shiftEnds, ...blockEnds) / 60) * 60;
  if (rangeEnd - rangeStart < 480) rangeEnd = rangeStart + 480;
  const height = (rangeEnd - rangeStart) * CAL_PX_PER_MIN;
  const hourHeight = 60 * CAL_PX_PER_MIN;

  setHeader('Calendar', longDate(date), `
    <input type="date" id="calDate" value="${date}" style="border:1px solid var(--line);border-radius:9px;padding:.4rem .5rem">
    ${quickAddButton()}`);
  $('#calDate').addEventListener('change', (e) => setCalendarDate(e.target.value));
  bindQuickAdd(date);

  const head = staff.map((member) => {
    const memberShifts = shifts.filter((s) => s.staff_id === member.id).sort((a, b) => a.start_time.localeCompare(b.start_time));
    const onLeave = leave.some((o) => o.staff_id === member.id);
    const shiftText = onLeave ? 'Leave' : memberShifts.length
      ? memberShifts.map((s) => `${s.start_time}–${s.end_time}`).join(', ')
      : 'Off';
    return `<div class="cal-staff-head" style="--c:${escapeHtml(member.colour)}">
      <span class="cal-avatar">${escapeHtml(initials(member.name))}</span>
      <span class="cal-staff-meta"><b>${escapeHtml(member.name)}</b><small>${escapeHtml(shiftText)}</small></span>
      <span class="dotc"></span>
    </div>`;
  }).join('');

  const hourLabels = [];
  for (let minute = rangeStart; minute < rangeEnd; minute += 60) {
    hourLabels.push(`<span class="cal-hour" style="top:${(minute - rangeStart) * CAL_PX_PER_MIN}px">${String(Math.floor(minute / 60)).padStart(2, '0')}:00</span>`);
  }

  const columns = staff.map((member) => {
    const memberShifts = shifts.filter((s) => s.staff_id === member.id).sort((a, b) => a.start_time.localeCompare(b.start_time));
    const onLeave = leave.some((o) => o.staff_id === member.id);
    const blocks = [];
    if (!memberShifts.length) {
      blocks.push({ start: rangeStart, end: rangeEnd, label: onLeave ? 'Leave' : 'Off' });
    } else {
      if (timeToMin(memberShifts[0].start_time) > rangeStart) {
        blocks.push({ start: rangeStart, end: timeToMin(memberShifts[0].start_time), label: 'Off' });
      }
      for (let i = 1; i < memberShifts.length; i += 1) {
        const previousEnd = timeToMin(memberShifts[i - 1].end_time);
        const nextStart = timeToMin(memberShifts[i].start_time);
        if (nextStart > previousEnd) blocks.push({ start: previousEnd, end: nextStart, label: 'Off' });
      }
      const lastEnd = timeToMin(memberShifts[memberShifts.length - 1].end_time);
      if (lastEnd < rangeEnd) blocks.push({ start: lastEnd, end: rangeEnd, label: 'Off' });
    }

    const pauses = [];
    for (const shift of memberShifts) {
      const breakMin = Number(shift.break_min) || 0;
      if (!breakMin) continue;
      const start = timeToMin(shift.start_time);
      const end = timeToMin(shift.end_time);
      const pauseStart = Math.max(start, Math.round((start + end - breakMin) / 2));
      pauses.push({ start: pauseStart, end: Math.min(end, pauseStart + breakMin) });
    }

    const memberBlocks = dayBlocks.filter((b) => b.staff_id === member.id);
    const cards = appointments
      .filter((a) => a.staff_id === member.id)
      .map((a) => appointmentCard(a, rangeStart))
      .join('');
    const blockHtml = blocks
      .filter((b) => b.end > b.start)
      .map((b) => `<div class="cal-off" style="top:${(b.start - rangeStart) * CAL_PX_PER_MIN}px;height:${(b.end - b.start) * CAL_PX_PER_MIN}px">${escapeHtml(b.label)}</div>`)
      .join('');
    const pauseHtml = pauses
      .filter((p) => p.end > p.start)
      .map((p) => `<div class="cal-pause" style="top:${(p.start - rangeStart) * CAL_PX_PER_MIN}px;height:${(p.end - p.start) * CAL_PX_PER_MIN}px">Pause</div>`)
      .join('');
    const blockedHtml = memberBlocks.map((block) => {
      const start = Math.max(rangeStart, timeToMin(block.start_time));
      const end = Math.min(rangeEnd, timeToMin(block.end_time));
      if (end <= start) return '';
      return `<div class="cal-blocked" data-block="${escapeHtml(block.id)}" style="top:${(start - rangeStart) * CAL_PX_PER_MIN}px;height:${(end - start) * CAL_PX_PER_MIN}px">
        <b>Blocked</b><small>${escapeHtml(block.reason || 'Unavailable')}</small>
      </div>`;
    }).join('');

    return `<div class="cal-col" data-cal-col data-staff-id="${escapeHtml(member.id)}" data-date="${date}" data-range-start="${rangeStart}" style="height:${height}px;--hour-h:${hourHeight}px;--c:${escapeHtml(member.colour)}">
      ${blockHtml}
      ${pauseHtml}
      ${blockedHtml}
      ${cards}
      <div class="cal-now hidden" data-now-line></div>
    </div>`;
  }).join('');

  const toolbar = `<div class="cal-toolbar" style="margin-bottom:.8rem">
    ${calendarViewToggle()}
    <button class="btn btn-ghost btn-sm" type="button" data-day="-1">← Prev</button>
    <button class="btn btn-ghost btn-sm" type="button" data-day="0">Today</button>
    <button class="btn btn-ghost btn-sm" type="button" data-day="1">Next →</button>
    <button class="btn btn-ghost btn-sm" type="button" data-refresh aria-label="Refresh calendar">⟳ Refresh</button>
    ${waitCount && state.waitlistDismissed ? `<button class="btn btn-ghost btn-sm" type="button" data-wait-show>Waiting list (${waitCount})</button>` : ''}
    <span class="spacer"></span>
    <span class="small muted">${appointments.length} booked · ${staff.length} team members${closed ? ' · Closed' : ''}</span>
  </div>`;

  mountCalendarView(html`
    <div class="card cal-card">
      ${raw(toolbar)}
      ${raw(waitCount && !state.waitlistDismissed ? waitlistBanner(waitCount, longDate(date)) : '')}
      ${staff.length ? raw(`<div class="cal-scroll">
        <div class="cal-board" style="--cols:${staff.length}">
          <div class="cal-corner"></div>
          ${head}
          <div class="cal-gutter" style="height:${height}px">
            ${hourLabels.join('')}
            <span id="calNowLabel" class="cal-now-label hidden"></span>
          </div>
          ${columns}
        </div>
      </div>`) : raw('<div class="empty">No active team members.</div>')}
    </div>`);

  bindCalendarViewToggle();
  on($('#view'), 'click', '[data-day]', (e, btn) => {
    const step = Number(btn.dataset.day);
    setCalendarDate(step === 0 ? salonToday() : addDaysStr(state.date, step));
  });
  on($('#view'), 'click', '[data-refresh]', () => { calendar(); toast('Calendar refreshed'); });
  on($('#view'), 'click', '[data-wait-add]', () => waitlistModal(date));
  on($('#view'), 'click', '[data-wait-dismiss]', () => { state.waitlistDismissed = true; calendar(); });
  on($('#view'), 'click', '[data-wait-show]', () => { state.waitlistDismissed = false; calendar(); });
  on($('#view'), 'click', '[data-open]', (e, btn) => appointmentModal(btn.dataset.open));
  on($('#view'), 'click', '[data-block]', (e, btn) => {
    e.stopPropagation();
    blockDetailsModal(dayBlocks.find((b) => b.id === btn.dataset.block));
  });
  on($('#view'), 'click', '[data-cal-col]', (e, column) => {
    if (e.target.closest('[data-open]') || e.target.closest('[data-block]')) return;
    const rect = column.getBoundingClientRect();
    const y = Math.max(0, e.clientY - rect.top);
    const minutes = Number(column.dataset.rangeStart) + Math.round((y / CAL_PX_PER_MIN) / 15) * 15;
    openAppointmentDrawer({ date: column.dataset.date, staffId: column.dataset.staffId, time: minToTime(minutes) });
  });
  startCalendarClock(rangeStart, CAL_PX_PER_MIN, date);
}

async function calendarWeek() {
  stopCalendarClock();
  const weekStart = weekStartStr(state.date);
  const weekEnd = addDaysStr(weekStart, 6);
  const data = await api(`/api/admin/calendar?from=${weekStart}&to=${weekEnd}`);
  renderMiniCalendar();

  const staffAll = data.staff;
  if (state.calStaff !== 'all' && !staffAll.some((m) => m.id === state.calStaff)) state.calStaff = 'all';
  const staff = state.calStaff === 'all' ? staffAll : staffAll.filter((m) => m.id === state.calStaff);
  const staffIds = new Set(staff.map((m) => m.id));
  const appointments = data.appointments.filter((a) => staffIds.has(a.staff_id));
  const shifts = data.shifts.filter((s) => staffIds.has(s.staff_id));
  const blocks = (data.blocks || []).filter((b) => staffIds.has(b.staff_id));
  const days = Array.from({ length: 7 }, (_, i) => addDaysStr(weekStart, i));
  const today = salonToday();
  const waitCount = data.waitlist.length;

  setHeader('Calendar', `Week of ${shortDate(weekStart)} – ${shortDate(weekEnd)}`, `
    <input type="date" id="calDate" value="${state.date}" style="border:1px solid var(--line);border-radius:9px;padding:.4rem .5rem">
    ${quickAddButton()}`);
  $('#calDate').addEventListener('change', (e) => setCalendarDate(e.target.value));
  bindQuickAdd(state.date);

  const toolbar = `<div class="cal-toolbar" style="margin-bottom:.8rem">
    ${calendarViewToggle()}
    <button class="btn btn-ghost btn-sm" type="button" data-move="-1">← Prev</button>
    <button class="btn btn-ghost btn-sm" type="button" data-move="0">Today</button>
    <button class="btn btn-ghost btn-sm" type="button" data-move="1">Next →</button>
    <button class="btn btn-ghost btn-sm" type="button" data-refresh aria-label="Refresh calendar">⟳ Refresh</button>
    <select id="weekStaff" class="cal-select" aria-label="Filter by staff member">
      <option value="all">Show all employees</option>
      ${staffAll.map((m) => `<option value="${escapeHtml(m.id)}" ${state.calStaff === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
    </select>
    ${waitCount && state.waitlistDismissed ? `<button class="btn btn-ghost btn-sm" type="button" data-wait-show>Waiting list (${waitCount})</button>` : ''}
    <span class="spacer"></span>
    <span class="small muted">${appointments.length} booked · ${staff.length} team member${staff.length === 1 ? '' : 's'}</span>
  </div>`;

  const weekColumns = days.map((day) => {
    const dayAppointments = appointments.filter((a) => a.date === day);
    const dayShifts = shifts.filter((s) => s.work_date === day);
    const pauses = dayShifts
      .filter((s) => Number(s.break_min) > 0)
      .map((s) => {
        const start = timeToMin(s.start_time);
        const end = timeToMin(s.end_time);
        const breakMin = Number(s.break_min);
        return {
          kind: 'pause',
          time: minToTime(Math.max(start, Math.round((start + end - breakMin) / 2))),
          minutes: breakMin,
          staffName: staffAll.find((m) => m.id === s.staff_id)?.name || '',
        };
      });
    const items = [
      ...dayAppointments.map((a) => ({ kind: 'appt', time: a.time, appointment: a })),
      ...blocks.filter((b) => b.block_date === day).map((b) => ({ kind: 'block', time: b.start_time, block: b })),
      ...pauses,
    ].sort((a, b) => a.time.localeCompare(b.time));

    const cards = items.map((item) => {
      if (item.kind === 'pause') {
        return `<div class="week-pause"><b>Pause</b><span>${item.minutes}m${item.staffName ? ` · ${escapeHtml(item.staffName)}` : ''}</span></div>`;
      }
      if (item.kind === 'block') {
        return `<div class="week-block" data-block="${escapeHtml(item.block.id)}">
          <b>Blocked ${escapeHtml(item.block.start_time)}–${escapeHtml(item.block.end_time)}</b>
          <span>${escapeHtml(item.block.staff_name || '')}${item.block.reason ? ` · ${escapeHtml(item.block.reason)}` : ''}</span>
        </div>`;
      }
      const a = item.appointment;
      const colour = a.staff_colour || staffAll.find((m) => m.id === a.staff_id)?.colour || '#4a2340';
      return `<article class="week-appt" data-open="${escapeHtml(a.id)}" style="--c:${escapeHtml(colour)}">
        <div class="week-appt-top">
          <b>${escapeHtml(a.time)}–${escapeHtml(a.endTime)}</b>
          <span class="src">${escapeHtml(sourceLabel(a.source))}</span>
          <button type="button" class="cal-info" data-open="${escapeHtml(a.id)}" aria-label="Open appointment">i</button>
        </div>
        <b>${escapeHtml(a.first_name)} ${escapeHtml(a.last_name)}</b>
        <small>${escapeHtml(a.items.map((i) => i.name_snapshot).join(' + '))}</small>
        <div class="week-appt-foot">
          <span class="staff-line"><span class="dotc"></span>${escapeHtml(a.staff_name)}</span>
          <span class="cal-badges">${paidBadge(a)} ${statusBadge(a.status)}</span>
        </div>
      </article>`;
    }).join('') || '<div class="week-empty">No bookings</div>';

    const onDuty = dayShifts
      .map((s) => staffAll.find((m) => m.id === s.staff_id)?.name)
      .filter(Boolean)
      .filter((name, index, all) => all.indexOf(name) === index);
    const weekday = new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });

    return `<section class="week-day ${day === today ? 'today' : ''}">
      <header>
        <div><span class="wd">${weekday}</span> <b>${shortDate(day)}</b></div>
        <button class="btn btn-ghost btn-xs" type="button" data-add="${day}" aria-label="Add booking on ${shortDate(day)}">+</button>
      </header>
      <div class="week-list">${cards}</div>
      <div class="week-shifts">${onDuty.length ? `On: ${onDuty.map((name) => escapeHtml(name)).join(', ')}` : 'No team on'}</div>
    </section>`;
  }).join('');

  mountCalendarView(html`
    <div class="card cal-card">
      ${raw(toolbar)}
      ${raw(waitCount && !state.waitlistDismissed ? waitlistBanner(waitCount, `week of ${shortDate(weekStart)}`) : '')}
      <div class="week-scroll">
        <div class="week-grid">${raw(weekColumns)}</div>
      </div>
    </div>`);

  bindCalendarViewToggle();
  $('#weekStaff').addEventListener('change', (e) => {
    state.calStaff = e.target.value;
    calendar();
  });
  on($('#view'), 'click', '[data-move]', (e, btn) => {
    const step = Number(btn.dataset.move);
    setCalendarDate(step === 0 ? salonToday() : addDaysStr(state.date, step * 7));
  });
  on($('#view'), 'click', '[data-refresh]', () => { calendar(); toast('Calendar refreshed'); });
  on($('#view'), 'click', '[data-wait-add]', () => waitlistModal(state.date));
  on($('#view'), 'click', '[data-wait-dismiss]', () => { state.waitlistDismissed = true; calendar(); });
  on($('#view'), 'click', '[data-wait-show]', () => { state.waitlistDismissed = false; calendar(); });
  on($('#view'), 'click', '[data-add]', (e, btn) => {
    e.stopPropagation();
    openAppointmentDrawer({ date: btn.dataset.add });
  });
  on($('#view'), 'click', '[data-open]', (e, btn) => appointmentModal(btn.dataset.open));
  on($('#view'), 'click', '[data-block]', (e, btn) => {
    e.stopPropagation();
    blockDetailsModal(blocks.find((b) => b.id === btn.dataset.block));
  });
}

async function waitlistModal(date = state.date) {
  if (!state.services.length || !state.staff.length) {
    const [services, staff] = await Promise.all([api('/api/admin/services'), api('/api/admin/staff')]);
    state.services = services.services;
    state.staff = staff.staff;
  }
  const services = state.services.filter((s) => s.active);
  const staff = state.staff.filter((s) => s.active);
  const body = html`
    <div class="form-grid">
      <div class="field"><label>First name</label><input name="firstName" required></div>
      <div class="field"><label>Last name</label><input name="lastName"></div>
      <div class="field"><label>Mobile</label><input name="phone" required placeholder="07700 900123"></div>
      <div class="field"><label>Email</label><input name="email" type="email"></div>
      <div class="field"><label>Service wanted</label>
        <select name="serviceId"><option value="">Any service</option>${services.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}</select>
      </div>
      <div class="field"><label>Preferred stylist</label>
        <select name="staffId"><option value="">Any stylist</option>${staff.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}</select>
      </div>
      <div class="field"><label>From date</label><input name="fromDate" type="date" value="${date}"></div>
      <div class="field"><label>To date</label><input name="toDate" type="date" value="${addDaysStr(date, 7)}"></div>
      <div class="field full"><label>Notes</label><textarea name="notes" rows="2" placeholder="Flexible on time, happy to be called"></textarea></div>
    </div>`;
  const modal = openModal({
    title: 'Add to waiting list',
    body,
    wide: true,
    footer: `
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveWaitlist">Add to waiting list</button>`,
  });
  modal.querySelector('#saveWaitlist').addEventListener('click', async () => {
    const v = formValues(modal);
    try {
      await api('/api/admin/waitlist', {
        method: 'POST',
        body: {
          firstName: v.firstName, lastName: v.lastName, phone: v.phone, email: v.email,
          serviceId: v.serviceId || null, staffId: v.staffId || null,
          fromDate: v.fromDate, toDate: v.toDate, notes: v.notes,
        },
      });
      toast('Client added to the waiting list');
      closeModal();
      state.waitlistDismissed = false;
      calendar();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ══ booking modal ══════════════════════════════════════════════════════ */

async function bookingModal(date = state.date, prefill = {}) {
  if (!state.services.length) {
    const [s, t] = await Promise.all([api('/api/admin/services'), api('/api/admin/staff')]);
    state.services = s.services;
    state.staff = t.staff;
  }
  const services = state.services.filter((s) => s.active);
  const staff = state.staff.filter((s) => s.active);

  const body = html`
    <div class="form-grid">
      <div class="field full">
        <label>Client</label>
        <input name="clientSearch" placeholder="Search by name or phone — leave blank to add a new client" autocomplete="off">
        <div id="clientHits" class="small"></div>
      </div>
      <div class="field"><label>First name</label><input name="firstName" required></div>
      <div class="field"><label>Last name</label><input name="lastName"></div>
      <div class="field"><label>Mobile</label><input name="phone" required placeholder="07700 900123"></div>
      <div class="field"><label>Email</label><input name="email" type="email"></div>
      <div class="field full"><label>Services</label>
        <div class="svc-picker" data-svc-picker>
          <input type="search" class="svc-picker-search" data-svc-search placeholder="Search ${services.length} services by name or category…" aria-label="Search services" autocomplete="off">
          <div class="svc-picker-results" data-svc-results hidden>
            <div class="svc-picker-list" data-svc-list>
              ${services.map((s) => `<label class="svc-picker-item" data-svc-item data-search="${escapeHtml(`${s.name} ${s.category || ''}`.toLowerCase())}">
                <input type="checkbox" name="serviceIds" value="${s.id}">
                <span><b>${escapeHtml(s.name)}</b><small>${s.duration_min}m · ${moneyShort(s.price_pence)}${s.category ? ` · ${escapeHtml(s.category)}` : ''}</small></span>
              </label>`).join('')}
            </div>
            <div class="svc-picker-empty small muted" data-svc-empty hidden>No services match that search.</div>
          </div>
          <div class="svc-picker-chosen" data-svc-chosen><span class="small muted">No services selected</span></div>
        </div>
      </div>
      <div class="field"><label>Stylist</label>
        <select name="staffId"><option value="any">Any available</option>${staff.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}</select>
      </div>
      <div class="field"><label>Date</label><input name="date" type="date" value="${date}"></div>
      <div class="field full"><label>Time</label><select name="start"><option value="">Choose a date first</option></select>
        <span class="small time-hint" data-time-hint aria-live="polite" hidden></span>
      </div>
      <div class="field full"><label>Notes</label><textarea name="notes" rows="2"></textarea></div>
    </div>`;

  const modal = openModal({
    title: 'New booking',
    body,
    wide: true,
    footer: `
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="createBooking">Create booking</button>`,
  });

  const form = modal.querySelector('.body');
  const staffSelect = form.querySelector('[name="staffId"]');
  if (prefill.staffId && [...staffSelect.options].some((o) => o.value === prefill.staffId)) {
    staffSelect.value = prefill.staffId;
  }
  let clientId = null;

  const picker = form.querySelector('[data-svc-picker]');
  const svcSearch = picker.querySelector('[data-svc-search]');
  const svcResults = picker.querySelector('[data-svc-results]');
  const svcItems = [...picker.querySelectorAll('[data-svc-item]')];
  const svcChosen = picker.querySelector('[data-svc-chosen]');
  const svcEmpty = picker.querySelector('[data-svc-empty]');
  const selectedBoxes = () => [...picker.querySelectorAll('input[name="serviceIds"]:checked')];
  const selectedServiceIds = () => selectedBoxes().map((el) => el.value);
  const timeHint = form.querySelector('[data-time-hint]');
  const setTimeHint = (text, bad = false) => {
    timeHint.textContent = text || '';
    timeHint.hidden = !text;
    timeHint.classList.toggle('bad', !!bad);
  };
  const syncStaffOptions = () => {
    const wanted = new Set(selectedServiceIds());
    const qualified = wanted.size
      ? staff.filter((m) => [...wanted].every((id) => (m.serviceIds || []).includes(id)))
      : staff;
    const current = staffSelect.value;
    staffSelect.innerHTML = `<option value="any">Any available</option>${qualified.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}`;
    staffSelect.value = qualified.some((m) => m.id === current) ? current : 'any';
  };
  const renderChosen = () => {
    const chosen = selectedBoxes().map((el) => ({
      id: el.value,
      name: el.closest('[data-svc-item]').querySelector('b').textContent.trim(),
    }));
    if (!chosen.length) {
      svcChosen.innerHTML = '<span class="small muted">No services selected</span>';
      return;
    }
    svcChosen.innerHTML = chosen.map((s) => `<span class="svc-chip">${escapeHtml(s.name)}<button type="button" data-svc-remove="${escapeHtml(s.id)}" aria-label="Remove ${escapeHtml(s.name)}">×</button></span>`).join('');
  };
  const filterServices = () => {
    const term = svcSearch.value.trim().toLowerCase();
    if (!term) { svcResults.hidden = true; return; }
    svcResults.hidden = false;
    const terms = term.split(/\s+/).filter(Boolean);
    let visible = 0;
    for (const item of svcItems) {
      const show = terms.every((part) => item.dataset.search.includes(part));
      item.hidden = !show;
      if (show) visible += 1;
    }
    svcEmpty.hidden = visible > 0;
  };
  svcSearch.addEventListener('input', filterServices);
  svcSearch.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = svcItems.find((item) => !item.hidden && !item.querySelector('input').checked);
    if (!first) return;
    const box = first.querySelector('input');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    svcSearch.select();
  });
  picker.addEventListener('change', (e) => {
    if (e.target.name !== 'serviceIds') return;
    syncStaffOptions();
    renderChosen();
    loadSlots();
  });
  svcChosen.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-svc-remove]');
    if (!btn) return;
    const box = [...picker.querySelectorAll('input[name="serviceIds"]')].find((el) => el.value === btn.dataset.svcRemove);
    if (!box) return;
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    svcSearch.focus();
  });
  syncStaffOptions();
  renderChosen();

  const loadSlots = async () => {
    const serviceIds = selectedServiceIds();
    const dateVal = form.querySelector('[name="date"]').value;
    const staffId = form.querySelector('[name="staffId"]').value;
    const select = form.querySelector('[name="start"]');
    if (!serviceIds.length || !dateVal) {
      select.innerHTML = '<option value="">Choose services and a date</option>';
      setTimeHint(serviceIds.length ? 'Choose a date to see available times.' : 'Choose at least one service.');
      return;
    }
    select.innerHTML = '<option value="">Loading…</option>';
    setTimeHint('Checking availability…');
    try {
      const res = await api(`/api/public/availability?serviceIds=${serviceIds.join(',')}&staffId=${staffId}&date=${dateVal}`);
      if (res.slots.length) {
        select.innerHTML = res.slots
          .map((s) => `<option value="${s.start}">${new Date(s.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} — ${escapeHtml(s.staffName)}</option>`)
          .join('');
        setTimeHint(`${res.slots.length} time${res.slots.length === 1 ? '' : 's'} available`);
      } else {
        select.innerHTML = '<option value="">No slots that day</option>';
        const suffix = res.reason === 'not_qualified' ? ' Choose “Any available” or another stylist.' : '';
        setTimeHint(`${res.message || 'No free gap that day. Try another date or stylist.'}${suffix}`, true);
      }
      if (prefill.time) {
        const wanted = [...select.options].find((o) => o.value && o.textContent.trim().startsWith(prefill.time));
        if (wanted) select.value = wanted.value;
      }
    } catch {
      select.innerHTML = '<option value="">Could not load slots</option>';
      setTimeHint('Could not load availability. Try again.', true);
    }
  };

  form.querySelector('[name="date"]').addEventListener('change', loadSlots);
  form.querySelector('[name="staffId"]').addEventListener('change', loadSlots);

  const search = form.querySelector('[name="clientSearch"]');
  const hitsEl = form.querySelector('#clientHits');
  search.addEventListener('input', debounce(async () => {
    const term = search.value.trim();
    if (term.length < 2) { hitsEl.innerHTML = ''; return; }
    const res = await api(`/api/admin/customers?q=${encodeURIComponent(term)}&limit=6`);
    hitsEl.innerHTML = res.customers.map((c) => `
      <button type="button" class="btn btn-ghost btn-xs" data-client="${c.id}" data-name="${escapeHtml(c.first_name)}" data-last="${escapeHtml(c.last_name)}" data-phone="${c.phone}">
        ${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)} · ${c.phone}</button>`).join(' ');
  }, 250));

  on(hitsEl, 'click', '[data-client]', (e, btn) => {
    clientId = btn.dataset.client;
    form.querySelector('[name="firstName"]').value = btn.dataset.name;
    form.querySelector('[name="lastName"]').value = btn.dataset.last;
    form.querySelector('[name="phone"]').value = btn.dataset.phone;
    hitsEl.innerHTML = `<span class="badge badge-confirmed">Existing client selected</span>`;
  });

  loadSlots();

  modal.querySelector('#createBooking').addEventListener('click', async () => {
    const v = formValues(form);
    const serviceIds = selectedServiceIds();
    if (!serviceIds.length) { toast('Choose at least one service', 'bad'); return; }
    if (!v.start) { toast('Choose a time', 'bad'); return; }
    if (!v.firstName || !v.phone) { toast('Client name and mobile are required', 'bad'); return; }
    try {
      const res = await api('/api/admin/appointments', {
        method: 'POST',
        body: {
          serviceIds,
          staffId: v.staffId,
          start: v.start,
          customer: { firstName: v.firstName, lastName: v.lastName, phone: v.phone, email: v.email },
          customerId: clientId,
          notes: v.notes,
          source: 'admin',
        },
      });
      toast(`Booked · ${res.reference}`);
      closeModal();
      route();
      refreshMessageCount();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ══ clients ════════════════════════════════════════════════════════════ */

async function clients() {
  if (!state.staff.length) state.staff = (await api('/api/admin/staff')).staff;
  setHeader('Clients', 'The client book', `
    <button class="btn btn-ghost btn-sm" id="importClients">Import CSV / Excel</button>
    <button class="btn btn-ghost btn-sm" id="exportClients">Export CSV</button>
    <button class="btn btn-sm" id="addClient">+ Add client</button>`);
  $('#importClients').addEventListener('click', () => clientImportModal(load));
  $('#exportClients').addEventListener('click', () => { window.location.href = '/api/admin/customers/export.csv'; });
  $('#addClient').addEventListener('click', () => clientModal(null));

  $('#view').innerHTML = html`
    <div class="card">
      <div class="row" style="margin-bottom:.8rem">
        <input id="clientSearch" placeholder="Search name, phone or email" style="border:1px solid var(--line);border-radius:9px;padding:.45rem .6rem;min-width:240px">
        <select id="segment" style="border:1px solid var(--line);border-radius:9px;padding:.45rem .6rem">
          <option value="all">All clients</option>
          <option value="vip">VIP</option>
          <option value="colour">Colour clients</option>
          <option value="nails">Nails</option>
          <option value="lapsed">Lapsed 90 days</option>
          <option value="new">New (30 days)</option>
          <option value="marketing">Marketing opt-in</option>
          <option value="consent">No WhatsApp consent</option>
        </select>
        <select id="clientSort" style="border:1px solid var(--line);border-radius:9px;padding:.45rem .6rem">
          <option value="name">Name A–Z</option>
          <option value="last_name">Last name A–Z</option>
          <option value="recent">Newest clients</option>
          <option value="last_visit">Recent visits</option>
          <option value="spend">Top spend</option>
          <option value="visits">Most visits</option>
        </select>
        <select id="clientPageSize" style="border:1px solid var(--line);border-radius:9px;padding:.45rem .6rem">
          <option value="25">25 / page</option>
          <option value="50" selected>50 / page</option>
          <option value="100">100 / page</option>
        </select>
        <span class="row-end small muted" id="clientCount"></span>
      </div>

      <div id="clientBulkBar" class="row" style="display:none;background:#fef3c7;border:1px solid #f59e0b;padding:.5rem .8rem;border-radius:9px;margin-bottom:.8rem;justify-content:space-between;align-items:center">
        <span><b id="bulkCount">0</b> client(s) selected</span>
        <button class="btn btn-danger btn-sm" id="btnBulkDelete">🗑️ Delete Selected</button>
      </div>

      <div class="table-wrap"><table id="clientTable"></table></div>
      <div class="pager" id="clientPager"></div>
    </div>`;

  const updateBulkBar = () => {
    const checked = $$('#clientTable [data-check-client]:checked');
    const bar = $('#clientBulkBar');
    const countEl = $('#bulkCount');
    if (checked.length > 0) {
      countEl.textContent = checked.length;
      bar.style.display = 'flex';
    } else {
      bar.style.display = 'none';
    }
  };

  let page = 1;
  let limit = 50;
  let sort = 'name';

  const renderPager = (p) => {
    if (!p || p.total === 0) {
      $('#clientPager').innerHTML = '';
      return;
    }
    $('#clientPager').innerHTML = `
      <span class="muted">Showing ${p.from.toLocaleString()}–${p.to.toLocaleString()} of ${p.total.toLocaleString()}</span>
      <span class="row-end"></span>
      <button type="button" class="btn btn-ghost btn-xs" data-page="1" ${p.hasPrev ? '' : 'disabled'}>« First</button>
      <button type="button" class="btn btn-ghost btn-xs" data-page="${p.page - 1}" ${p.hasPrev ? '' : 'disabled'}>‹ Prev</button>
      <span class="pager-page">Page ${p.page.toLocaleString()} of ${p.totalPages.toLocaleString()}</span>
      <button type="button" class="btn btn-ghost btn-xs" data-page="${p.page + 1}" ${p.hasNext ? '' : 'disabled'}>Next ›</button>
      <button type="button" class="btn btn-ghost btn-xs" data-page="${p.totalPages}" ${p.hasNext ? '' : 'disabled'}>Last »</button>`;
  };

  const load = async () => {
    const term = $('#clientSearch').value.trim();
    const segment = $('#segment').value;
    const res = await api(`/api/admin/customers?q=${encodeURIComponent(term)}&segment=${segment}&page=${page}&limit=${limit}&sort=${sort}`);
    const p = res.pagination || { page: 1, limit, total: res.customers.length, totalPages: 1, from: res.customers.length ? 1 : 0, to: res.customers.length, hasPrev: false, hasNext: false };
    page = p.page;
    $('#clientCount').textContent = `${p.total.toLocaleString()} client${p.total === 1 ? '' : 's'}`;
    $('#clientBulkBar').style.display = 'none';
    $('#clientTable').innerHTML = `
      <thead>
        <tr>
          <th style="width:36px;text-align:center"><input type="checkbox" id="selectAllClients" title="Select All"></th>
          <th>Name</th>
          <th>Phone</th>
          <th>Tags</th>
          <th class="num">Visits</th>
          <th class="num">Spend</th>
          <th>Last visit</th>
          <th>WhatsApp</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>${res.customers.map((c) => `
        <tr data-client="${c.id}" style="cursor:pointer">
          <td style="text-align:center" onclick="event.stopPropagation()">
            <input type="checkbox" data-check-client="${c.id}">
          </td>
          <td><b>${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}</b><br><span class="small muted">${escapeHtml(c.email || '')}</span></td>
          <td class="mono">${c.phone}</td>
          <td>${(c.tags || '').split(',').filter(Boolean).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</td>
          <td class="num">${c.visit_count}</td>
          <td class="num">${money(c.total_spend_pence)}</td>
          <td class="small">${c.last_visit_at ? shortDate(c.last_visit_at.slice(0, 10)) : '—'}</td>
          <td>${c.whatsapp_opt_in ? '<span class="badge badge-completed">Yes</span>' : '<span class="badge badge-cancelled">No</span>'}</td>
          <td class="num" onclick="event.stopPropagation()">
            <button class="btn btn-ghost btn-xs btn-danger" data-del-client="${c.id}" data-name="${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}">Delete</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="9" class="empty">No clients match.</td></tr>'}</tbody>`;

    const selectAll = $('#selectAllClients');
    if (selectAll) {
      selectAll.addEventListener('change', () => {
        const boxes = $$('#clientTable [data-check-client]');
        for (const b of boxes) b.checked = selectAll.checked;
        updateBulkBar();
      });
    }
    renderPager(p);
  };

  $('#clientSearch').addEventListener('input', debounce(() => { page = 1; load(); }, 300));
  $('#segment').addEventListener('change', () => { page = 1; load(); });
  $('#clientSort').addEventListener('change', () => { sort = $('#clientSort').value; page = 1; load(); });
  $('#clientPageSize').addEventListener('change', () => { limit = Number($('#clientPageSize').value); page = 1; load(); });
  $('#clientPager').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page]');
    if (!btn || btn.disabled) return;
    const next = Number(btn.dataset.page);
    if (!Number.isFinite(next) || next < 1 || next === page) return;
    page = next;
    load();
  });

  on($('#view'), 'change', '[data-check-client]', () => updateBulkBar());

  on($('#view'), 'click', '[data-client]', (e, row) => {
    if (e.target.closest('button') || e.target.closest('input')) return;
    clientModal(row.dataset.client);
  });

  on($('#view'), 'click', '[data-del-client]', async (e, btn) => {
    e.stopPropagation();
    const id = btn.dataset.delClient;
    const name = btn.dataset.name || 'this client';
    if (!confirm(`Are you sure you want to permanently delete "${name}" from the database?`)) return;
    try {
      await api(`/api/admin/customers/${id}`, { method: 'DELETE' });
      toast(`Client "${name}" deleted`);
      load();
    } catch (err) { toast(err.message, 'bad'); }
  });

  on($('#view'), 'click', '#btnBulkDelete', async () => {
    const checked = $$('#clientTable [data-check-client]:checked');
    const ids = Array.from(checked).map((b) => b.dataset.checkClient);
    if (!ids.length) return;
    if (!confirm(`Are you sure you want to permanently delete ${ids.length} selected client(s) and all their records?`)) return;
    try {
      const res = await api('/api/admin/customers/bulk-delete', { method: 'POST', body: { ids } });
      toast(res.message || `Deleted ${ids.length} clients`);
      load();
    } catch (err) { toast(err.message, 'bad'); }
  });

  await load();
}

function clientImportModal(onDone) {
  const body = html`
    <div class="field full">
      <label for="clientCsvFile">Upload CSV / Excel file</label>
      <input id="clientCsvFile" type="file" accept=".csv,.xls,.xlsx,text/csv,text/tab-separated-values">
    </div>
    <p class="small muted" style="margin:.2rem 0 .8rem">
      First row must be column headers. Required: <b>phone</b> and a name. Treatwell headers supported:
      name, first name, last name, phone, email, notes, opt-in state, gender, language, date of birth,
      birth month, birth day, number of bookings, created date time.
    </p>
    <p style="margin:0 0 .8rem">
      <button class="btn btn-ghost btn-sm" type="button" id="clientCsvTemplate">Download CSV template</button>
    </p>

    <details style="margin-bottom:.8rem">
      <summary class="small muted" style="cursor:pointer">Or paste spreadsheet rows directly</summary>
      <div class="field full" style="margin-top:.4rem">
        <textarea id="clientPasteText" rows="5" placeholder="Paste copied rows from Excel here..."></textarea>
      </div>
    </details>

    <div style="margin-bottom:.8rem">
      <label class="check small">
        <input type="checkbox" id="clientUpdateExisting">
        Update existing clients when the phone number matches (off = skip duplicates)
      </label>
    </div>

    <div id="clientCsvResult"></div>`;
  const footer = `
    <button class="btn btn-ghost" type="button" data-close="1">Close</button>
    <button class="btn" type="button" id="clientCsvImport" disabled>Import clients</button>`;

  openModal({
    title: 'Import clients from CSV / Excel',
    body,
    footer,
    wide: true,
    onMount(modal) {
      const fileInput = modal.querySelector('#clientCsvFile');
      const pasteInput = modal.querySelector('#clientPasteText');
      const updateCheck = modal.querySelector('#clientUpdateExisting');
      const importBtn = modal.querySelector('#clientCsvImport');
      const result = modal.querySelector('#clientCsvResult');
      let csvText = '';

      function setText(text, desc) {
        csvText = text || '';
        result.innerHTML = '';
        if (!csvText.trim()) {
          importBtn.disabled = true;
          importBtn.textContent = 'Import clients';
          return;
        }
        const rows = csvText.split(/\r?\n/).filter((line) => line.trim()).length;
        result.innerHTML = `<p class="small muted">${desc || 'Data ready'}: about ${Math.max(0, rows - 1)} client rows to import</p>`;
        importBtn.disabled = false;
        importBtn.textContent = 'Import clients';
      }

      modal.querySelector('#clientCsvTemplate').addEventListener('click', () => {
        const sample = 'name,first name,last name,phone,email,notes,opt-in state,gender,language,date of birth,birth month,birth day,number of bookings,created date time\n';
        const url = URL.createObjectURL(new Blob([sample], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'clients-template.csv';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });

      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) { setText('', ''); return; }
        pasteInput.value = '';
        const text = await file.text();
        setText(text, `${escapeHtml(file.name)} (${(file.size / 1024).toFixed(1)} KB)`);
      });

      pasteInput.addEventListener('input', () => {
        if (pasteInput.value.trim()) {
          fileInput.value = '';
          setText(pasteInput.value, 'Pasted spreadsheet data');
        } else {
          setText('', '');
        }
      });

      importBtn.addEventListener('click', async () => {
        if (!csvText.trim()) return;
        importBtn.disabled = true;
        importBtn.textContent = 'Importing…';
        try {
          const summary = await api('/api/admin/customers/import', {
            method: 'POST',
            body: { csvText, updateExisting: updateCheck.checked },
          });
          renderClientImportResult(result, summary);
          importBtn.textContent = 'Imported';
          toast(`Imported ${summary.created} new clients, updated ${summary.updated || 0}!`);
          onDone?.();
        } catch (err) {
          result.innerHTML = `<p style="color:var(--bad)">${escapeHtml(err.message)}</p>`;
          importBtn.disabled = false;
          importBtn.textContent = 'Try again';
        }
      });
    },
  });
}

function renderClientImportResult(host, r) {
  const counts = [
    `<span class="badge badge-completed">${r.created} created</span>`,
    r.updated ? `<span class="badge" style="background:#e0f2fe;color:#0369a1">${r.updated} updated</span>` : '',
    `<span class="badge badge-pending">${r.skipped} skipped</span>`,
    r.warningCount ? `<span class="badge badge-pending">${r.warningCount} warnings</span>` : '',
    r.errorCount ? `<span class="badge badge-cancelled">${r.errorCount} errors</span>` : '',
  ].filter(Boolean).join(' ');
  const list = (title, items, line) => items && items.length
    ? `<h4 style="margin:.9rem 0 .35rem">${title}</h4><ul class="small" style="margin:0;padding-left:1.1rem">${items.map(line).join('')}</ul>`
    : '';
  host.innerHTML = `<div class="row" style="gap:.35rem;flex-wrap:wrap">${counts}</div>
    <p class="small muted" style="margin:.55rem 0 0">${r.total} data rows read.</p>
    ${list('Errors', r.errors, (e) => `<li>Row ${e.row}: ${escapeHtml(e.message)}</li>`)}
    ${list('Warnings', r.warnings, (w) => `<li>Row ${w.row}: ${escapeHtml(w.message)}</li>`)}
    ${list('Skipped duplicates', r.duplicates, (d) => `<li>Row ${d.row}: ${escapeHtml(d.phone)} already belongs to ${escapeHtml(d.name)}</li>`)}`;
}

async function clientModal(id) {
  const [data, pkgRes] = id
    ? await Promise.all([
      api(`/api/admin/customers/${id}`),
      api(`/api/admin/customers/${id}/packages`).catch(() => ({ purchases: [] })),
    ])
    : [null, { purchases: [] }];
  const c = data?.customer || {
    first_name: '', last_name: '', phone: '', email: '', dob: '', tags: '', allergies: '',
    formula_notes: '', notes: '', gender: '', language: '', whatsapp_opt_in: 1, marketing_opt_in: 0,
  };

  const body = html`
    <div class="form-grid">
      <div class="field"><label>First name</label><input name="firstName" value="${c.first_name}"></div>
      <div class="field"><label>Last name</label><input name="lastName" value="${c.last_name}"></div>
      <div class="field"><label>Mobile</label><input name="phone" value="${c.phone}"></div>
      <div class="field"><label>Email</label><input name="email" type="email" value="${c.email}"></div>
      <div class="field"><label>Date of birth</label><input name="dob" type="date" value="${c.dob || ''}"></div>
      <div class="field"><label>Gender</label><input name="gender" value="${c.gender || ''}" placeholder="Optional"></div>
      <div class="field"><label>Language</label><input name="language" value="${c.language || ''}" placeholder="Optional"></div>
      <div class="field"><label>Tags</label><input name="tags" value="${c.tags}" placeholder="VIP, Colour"></div>
      <div class="field"><label>Preferred stylist</label>
        <select name="preferredStaffId"><option value="">None</option>${state.staff.map((m) => `<option value="${m.id}" ${c.preferred_staff_id === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}</select>
      </div>
      <div class="field full"><label>Allergies / sensitivities</label><textarea name="allergies" rows="2">${c.allergies}</textarea></div>
      <div class="field full"><label>Colour formula notes</label><textarea name="formulaNotes" rows="2">${c.formula_notes}</textarea></div>
      <div class="field full"><label>General notes</label><textarea name="notes" rows="2">${c.notes}</textarea></div>
      <div class="field full">
        <label class="check"><input type="checkbox" name="whatsappOptIn" ${c.whatsapp_opt_in ? 'checked' : ''}> WhatsApp messages allowed</label>
        <label class="check"><input type="checkbox" name="marketingOptIn" ${c.marketing_opt_in ? 'checked' : ''}> Marketing / offers allowed</label>
      </div>
    </div>
    ${data ? html`
      <h4 style="margin:1.2rem 0 .5rem">History</h4>
      <div class="timeline">
        ${data.appointments.slice(0, 12).map((a) => html`
          <div class="tl-item">
            <span class="dot"></span>
            <div><b>${a.date} ${a.time}</b> · ${a.items.map((i) => i.name_snapshot).join(' + ')} · ${a.staff_name} ${statusBadge(a.status)}</div>
          </div>`).join('') || '<div class="small muted">No visits yet.</div>'}
      </div>
      <h4 style="margin:1.2rem 0 .5rem">Messages</h4>
      <div class="timeline">
        ${data.notifications.slice(0, 8).map((n) => html`
          <div class="tl-item"><span class="dot"></span><div><b>${titleCase(n.template_key)}</b> ${statusBadge(n.status)}<br><span class="small muted">${escapeHtml(n.body.slice(0, 120))}</span></div></div>`).join('') || '<div class="small muted">No messages.</div>'}
      </div>
      <h4 style="margin:1.2rem 0 .5rem">Treatment packages</h4>
      <div class="timeline">
        ${pkgRes.purchases.map((p) => html`
          <div class="tl-item">
            <span class="dot"></span>
            <div>
              <b>${p.plan_name}</b> ${statusBadge(p.status)}
              <div class="small muted">${p.reference} · ${p.sessions_used}/${p.sessions_total} sessions used
                ${p.paymentDue ? ` · ${money(p.paymentDue)} due` : ''}${p.expires_at ? ` · expires ${shortDate(p.expires_at.slice(0, 10))}` : ''}</div>
            </div>
          </div>`).join('') || '<div class="small muted">No packages yet.</div>'}
      </div>
      <button class="btn btn-ghost btn-sm" style="margin-top:.6rem" type="button" id="sellPackageForClient">+ Sell a package</button>` : raw('')}`;

  const modal = openModal({
    title: id ? `${c.first_name} ${c.last_name}` : 'New client',
    body,
    wide: true,
    footer: `
      <button class="btn btn-ghost" type="button" data-close="1">Close</button>
      ${id ? '<button class="btn btn-danger" type="button" id="eraseClient">Delete client</button>' : ''}
      <button class="btn" type="button" id="saveClient">Save client</button>`,
  });

  const sellBtn = modal.querySelector('#sellPackageForClient');
  if (sellBtn) {
    sellBtn.addEventListener('click', () => sellPackageModal(id, `${c.first_name} ${c.last_name}`));
  }

  modal.querySelector('#saveClient').addEventListener('click', async () => {
    const v = formValues(modal);
    const payload = {
      firstName: v.firstName, lastName: v.lastName, phone: v.phone, email: v.email, dob: v.dob || null,
      tags: v.tags, gender: v.gender, language: v.language, preferredStaffId: v.preferredStaffId || null,
      allergies: v.allergies, formulaNotes: v.formulaNotes, notes: v.notes,
      whatsappOptIn: v.whatsappOptIn, marketingOptIn: v.marketingOptIn,
    };
    try {
      if (id) await api(`/api/admin/customers/${id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/customers', { method: 'POST', body: payload });
      toast('Client saved');
      closeModal();
      clients();
    } catch (err) { toast(err.message, 'bad'); }
  });

  const erase = modal.querySelector('#eraseClient');
  if (erase) {
    erase.addEventListener('click', async () => {
      if (!confirm(`Are you sure you want to permanently delete "${c.first_name} ${c.last_name}" and all their records from the database?`)) return;
      try {
        await api(`/api/admin/customers/${id}`, { method: 'DELETE' });
        toast('Client deleted');
        closeModal();
        clients();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }
}

/* ══ packages (loyalty) ═════════════════════════════════════════════════ */

function pkgProgress(p) {
  const total = p.sessions_total || 0;
  const used = p.sessions_used || 0;
  const paid = p.plan?.sessions ?? total;
  const pips = Array.from({ length: total }, (_, i) => {
    const cls = [i < used ? 'used' : '', i >= paid ? 'free' : ''].filter(Boolean).join(' ');
    return `<span class="pkg-pip ${cls}" title="${i >= paid ? 'Free session' : `Session ${i + 1}`}"></span>`;
  }).join('');
  return `<div class="pkg-progress">${pips}</div><span class="small muted">${used}/${total} used</span>`;
}

async function packages() {
  const [pkgRes, svcRes] = await Promise.all([
    api('/api/admin/packages'),
    state.services.length ? { services: state.services } : api('/api/admin/services'),
  ]);
  state.services = svcRes.services;
  const purchases = pkgRes.purchases;
  const active = purchases.filter((p) => p.status === 'active');
  const due = purchases.reduce((n, p) => n + (p.paymentDue || 0), 0);
  const sessionsLeft = active.reduce((n, p) => n + (p.sessions_left || 0), 0);

  setHeader('Packages', 'Package purchases and sessions', `
    <button class="btn btn-ghost btn-sm" id="sellPkg">+ Sell package</button>`);
  $('#sellPkg').addEventListener('click', () => sellPackageModal());

  $('#view').innerHTML = html`
    <div class="grid grid-4">
      <div class="kpi"><span>Active packages</span><b>${active.length}</b><small>${purchases.length} sold in total</small></div>
      <div class="kpi"><span>Sessions left</span><b>${sessionsLeft}</b><small>to be redeemed</small></div>
      <div class="kpi"><span>Payment due</span><b>${money(due)}</b><small>${purchases.filter((p) => p.paymentDue > 0).length} packages</small></div>
      <div class="kpi"><span>Collected</span><b>${money(purchases.filter((p) => p.status !== 'cancelled').reduce((n, p) => n + p.paid_pence, 0))}</b><small>package payments</small></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Package purchases</h3><span class="hint">${purchases.length} records</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Reference</th><th>Client</th><th>Treatment</th><th>Progress</th><th class="num">Payment</th><th>Sold by</th><th>Status</th><th></th></tr></thead>
        <tbody>${purchases.map((p) => `
          <tr>
            <td class="mono">${escapeHtml(p.reference)}<br><span class="small muted">${shortDate(p.purchased_at.slice(0, 10))}</span></td>
            <td><b>${escapeHtml(p.first_name)} ${escapeHtml(p.last_name)}</b><br><span class="small muted">${p.phone}</span></td>
            <td>${escapeHtml(p.plan_name || p.service_name || 'Custom')}<br><span class="small muted">${p.channel === 'online' ? 'Bought online' : 'Sold in salon'}</span></td>
            <td>${pkgProgress(p)}</td>
            <td class="num">${money(p.paid_pence)}<br><span class="small muted">${p.paymentDue > 0 ? `${money(p.paymentDue)} due` : 'paid'}</span></td>
            <td class="small">${escapeHtml(p.sold_by_name || '—')}</td>
            <td>${statusBadge(p.status)}</td>
            <td class="num" style="white-space:nowrap">
              ${p.status === 'active' && p.sessions_left > 0 ? `<button class="btn btn-ghost btn-xs" data-redeem="${p.id}">Use session</button>` : ''}
              ${p.paymentDue > 0 && p.status !== 'cancelled' ? `<button class="btn btn-ghost btn-xs" data-pay="${p.id}">Payment</button>` : ''}
              ${p.status === 'active' ? `<button class="btn btn-ghost btn-xs" data-cancel="${p.id}">Cancel</button>` : ''}
            </td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">No packages sold yet.</td></tr>'}</tbody>
      </table></div>
    </div>`;

  on($('#view'), 'click', '[data-plan]', (e, btn) => planModal(plans.find((p) => p.id === btn.dataset.plan)));
  on($('#view'), 'click', '[data-redeem]', async (e, btn) => {
    const p = purchases.find((x) => x.id === btn.dataset.redeem);
    if (!p || !confirm(`Use one session on ${p.plan_name} for ${p.first_name} ${p.last_name}?`)) return;
    try {
      const out = await api(`/api/admin/package-purchases/${p.id}/redeem`, { method: 'POST', body: {} });
      toast(out.isFree ? 'Free session used' : 'Session used');
      packages();
      refreshMessageCount();
    } catch (err) { toast(err.message, 'bad'); }
  });
  on($('#view'), 'click', '[data-pay]', (e, btn) => {
    packagePaymentModal(purchases.find((x) => x.id === btn.dataset.pay));
  });
  on($('#view'), 'click', '[data-cancel]', async (e, btn) => {
    const p = purchases.find((x) => x.id === btn.dataset.cancel);
    if (!p || !confirm(`Cancel ${p.reference}? Sessions already used stay used.`)) return;
    try {
      await api(`/api/admin/package-purchases/${p.id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by staff' } });
      toast('Package cancelled');
      packages();
    } catch (err) { toast(err.message, 'bad'); }
  });
}


async function sellPackageModal(customerId = null, customerName = '') {
  const [pkgRes, svcRes] = await Promise.all([
    api('/api/admin/packages'),
    api('/api/admin/services?limit=500'),
  ]);
  const plans = pkgRes.plans.filter((p) => p.active);
  const services = svcRes.services.filter((s) => s.active);
  if (!plans.length && !services.length) { toast('Create a package plan or ensure services exist', 'bad'); return; }

  const body = html`
    <div class="form-grid">
      ${customerId ? html`
        <div class="field full"><label>Client</label><input value="${customerName}" disabled></div>` : html`
        <div class="field full"><label>Client</label>
          <input name="customerSearch" id="saleClientSearch" placeholder="Search name or phone" autocomplete="off">
          <input type="hidden" name="customerId">
          <div id="saleClientHits" class="small" style="margin-top:.3rem"></div>
        </div>`}
      <div class="field full"><label>Package type</label>
        <select name="packageType" id="packageType">
          ${plans.length ? plans.map((p) => `<option value="plan:${p.id}">${escapeHtml(p.name)} — ${money(p.price_pence)} · ${p.sessionsTotal} sessions</option>`).join('') : ''}
          ${services.length ? services.map((s) => `<option value="service:${s.id}">${escapeHtml(s.name)} — ${money(s.price_pence)} (5 paid + 1 free)</option>`).join('') : ''}
        </select>
      </div>
      <div class="field"><label>Payment taken now (£)</label><input name="paid" type="number" min="0" step="0.01" placeholder="0.00"></div>
      <div class="field"><label>Notes</label><input name="notes" placeholder="Optional"></div>
    </div>
    <p class="small muted" style="margin-top:.8rem">The sale is credited to you in the daily sales report. Leave the payment blank to record it later.</p>`;

  const modal = openModal({
    title: 'Sell a package',
    body,
    footer: `<button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveSale">Sell package</button>`,
  });

  if (!customerId) {
    const searchEl = modal.querySelector('#saleClientSearch');
    const hiddenEl = modal.querySelector('[name="customerId"]');
    const hitsEl = modal.querySelector('#saleClientHits');
    const runSearch = debounce(async () => {
      const term = searchEl.value.trim();
      hiddenEl.value = '';
      if (term.length < 2) { hitsEl.innerHTML = ''; return; }
      try {
        const res = await api(`/api/admin/customers?q=${encodeURIComponent(term)}&limit=6`);
        if (searchEl.value.trim() !== term) return;
        hitsEl.innerHTML = res.customers.map((c) => `<button type="button" class="btn btn-ghost btn-xs" data-sale-client="${c.id}"
          data-name="${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}"
          data-phone="${escapeHtml(c.phone)}">${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)} — ${escapeHtml(c.phone)}</button>`).join('')
          || '<span class="muted">No clients match.</span>';
      } catch { hitsEl.innerHTML = ''; }
    }, 220);
    searchEl.addEventListener('input', runSearch);
    hitsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sale-client]');
      if (!btn) return;
      hiddenEl.value = btn.dataset.saleClient;
      searchEl.value = `${btn.dataset.name} — ${btn.dataset.phone}`;
      hitsEl.innerHTML = '';
    });
  }

  modal.querySelector('#saveSale').addEventListener('click', async () => {
    const v = formValues(modal);
    const packageType = modal.querySelector('#packageType').value;
    const saleCustomerId = customerId || v.customerId;
    if (!saleCustomerId) { toast('Choose a client for this package', 'bad'); return; }
    try {
      const body = { paidPence: Math.round(Number(v.paid || 0) * 100), notes: v.notes || '' };
      if (packageType.startsWith('plan:')) {
        body.planId = packageType.split(':')[1];
      } else if (packageType.startsWith('service:')) {
        body.serviceId = packageType.split(':')[1];
      }
      body.customerId = saleCustomerId;
      await api('/api/admin/package-purchases', { method: 'POST', body });
      toast('Package sold');
      closeModal();
      packages();
      refreshMessageCount();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function packagePaymentModal(p) {
  if (!p) return;
  const modal = openModal({
    title: `Payment · ${p.reference}`,
    body: html`
      <div class="form-grid">
        <div class="field"><label>Amount (£)</label>
          <input name="amount" type="number" min="0" step="0.01" value="${(p.paymentDue / 100).toFixed(2)}"></div>
        <div class="field"><label>Method</label>
          <select name="method"><option value="card">Card</option><option value="cash">Cash</option><option value="transfer">Transfer</option></select></div>
      </div>
      <p class="small muted">Plan ${money(p.price_pence)} · paid ${money(p.paid_pence)} · due ${money(p.paymentDue)}</p>`,
    footer: `<button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn btn-gold" type="button" id="savePkgPay">Record payment</button>`,
  });
  modal.querySelector('#savePkgPay').addEventListener('click', async () => {
    const v = formValues(modal);
    try {
      await api(`/api/admin/package-purchases/${p.id}/payment`, {
        method: 'POST',
        body: { amountPence: Math.round(Number(v.amount || 0) * 100), method: v.method },
      });
      toast('Payment recorded');
      closeModal();
      packages();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ══ staff sales ════════════════════════════════════════════════════════ */

async function sales() {
  state.salesFrom ||= todayStr();
  state.salesTo ||= todayStr();
  const qs = state.salesFrom === state.salesTo
    ? `date=${state.salesFrom}`
    : `from=${state.salesFrom}&to=${state.salesTo}`;
  const data = await api(`/api/admin/sales?${qs}`);
  const range = data.from === data.to ? longDate(data.from) : `${shortDate(data.from)} → ${shortDate(data.to)}`;
  setHeader('Sales', `Team performance · ${range}`, `
    <button class="btn btn-ghost btn-sm" data-range="today">Today</button>
    <button class="btn btn-ghost btn-sm" data-range="week">7 days</button>
    <button class="btn btn-ghost btn-sm" data-range="month">This month</button>
    <button class="btn btn-ghost btn-sm" id="exportSales">Export CSV</button>`);

  on($('#topbarActions'), 'click', '[data-range]', (e, btn) => {
    const today = todayStr();
    if (btn.dataset.range === 'today') { state.salesFrom = today; state.salesTo = today; }
    if (btn.dataset.range === 'week') { state.salesFrom = addDaysStr(today, -6); state.salesTo = today; }
    if (btn.dataset.range === 'month') { state.salesFrom = `${today.slice(0, 7)}-01`; state.salesTo = today; }
    sales();
  });
  $('#exportSales').addEventListener('click', () => {
    window.location.href = `/api/admin/sales/export.csv?${qs}`;
  });

  const maxDay = Math.max(1, ...data.days.map((d) => d.serviceRevenue + d.packageRevenue));

  $('#view').innerHTML = html`
    <div class="grid grid-4">
      <div class="kpi"><span>Total sales</span><b>${money(data.totals.totalRevenue)}</b><small>${data.totals.appointments} appointments</small></div>
      <div class="kpi"><span>Services sold</span><b>${data.totals.servicesSold}</b><small>${money(data.totals.serviceRevenue)}</small></div>
      <div class="kpi"><span>Packages sold</span><b>${data.totals.packagesSold}</b><small>${money(data.totals.packageRevenue)}</small></div>
      <div class="kpi"><span>Commission</span><b>${money(data.totals.commissionPence)}</b><small>on services</small></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>By team member</h3><span class="hint">${range}</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Team</th><th class="num">Appointments</th><th class="num">Services</th><th class="num">Service £</th><th class="num">Packages</th><th class="num">Package £</th><th class="num">Total</th><th class="num">Commission</th></tr></thead>
        <tbody>${data.staff.map((m) => `
          <tr>
            <td><b>${escapeHtml(m.name)}</b><br><span class="small muted">${escapeHtml(m.title || '')}</span></td>
            <td class="num">${m.appointments}</td>
            <td class="num">${m.servicesSold}</td>
            <td class="num">${money(m.serviceRevenue)}</td>
            <td class="num">${m.packagesSold}</td>
            <td class="num">${money(m.packageRevenue)}</td>
            <td class="num"><b>${money(m.totalRevenue)}</b></td>
            <td class="num">${money(m.commissionPence)}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">No completed sales in this period.</td></tr>'}</tbody>
      </table></div>
    </div>

    ${data.days.length > 1 ? html`
      <div class="card">
        <div class="card-head"><h3>Daily sales</h3><span class="hint">services + packages</span></div>
        <div class="bar-chart">
          ${data.days.map((d) => `<div style="height:${Math.max(2, Math.round(((d.serviceRevenue + d.packageRevenue) / maxDay) * 100))}%" title="${d.date}: ${money(d.serviceRevenue + d.packageRevenue)}"><span>${d.date.slice(8)}</span></div>`).join('')}
        </div>
        <div style="height:1.4rem"></div>
      </div>` : raw('')}

    <div class="card">
      <div class="card-head"><h3>What each person sold</h3></div>
      <div class="grid grid-2">
        ${data.staff.map((m) => html`
          <div class="sales-person">
            <div class="row" style="justify-content:space-between">
              <b>${m.name}</b>
              <span>${money(m.totalRevenue)}</span>
            </div>
            ${m.items.length ? m.items.map((i) => html`
              <div class="sales-line"><span>${i.name} × ${i.count}</span><span>${money(i.revenue)}</span></div>`).join('') : html`<div class="small muted">No services completed.</div>`}
            ${m.packages.length ? html`<div class="sales-line" style="margin-top:.4rem"><span>Packages sold</span><span>${m.packages.map((p) => p.reference).join(', ')}</span></div>` : raw('')}
          </div>`)}
      </div>
    </div>`;
}

/* ══ services ═══════════════════════════════════════════════════════════ */

function serviceOfferSale(offer, pricePence) {
  if (!offer || !offer.active) return null;
  const today = todayStr();
  if (offer.startsOn && today < offer.startsOn) return null;
  if (offer.endsOn && today > offer.endsOn) return null;
  if (offer.kind === 'percent') return Math.max(0, pricePence - Math.round(pricePence * Number(offer.value || 0) / 100));
  if (offer.kind === 'amount') return Math.max(0, pricePence - Math.round(Number(offer.value || 0) * 100));
  if (offer.kind === 'freebie') return 0;
  return null;
}

function serviceSalePrice(service, option) {
  if (option.sale_price_pence !== null && option.sale_price_pence !== undefined && option.sale_price_pence !== '') {
    return Number(option.sale_price_pence);
  }
  return serviceOfferSale(service.offer, Number(option.price_pence) || 0);
}

function serviceDiscountPill(service) {
  if (!service.offer) return '';
  const offer = service.offer;
  if (offer.kind === 'percent') return `<span class="badge badge-discount">%${Number(offer.value)} DISCOUNT</span>`;
  if (offer.kind === 'amount') return `<span class="badge badge-discount">${money(Math.round(Number(offer.value) * 100))} OFF</span>`;
  return '<span class="badge badge-discount">FREEBIE</span>';
}

function serviceCardHtml(service) {
  const zeroPrice = (service.options || []).some((o) => Number(o.price_pence) <= 0);
  const rows = (service.options || []).map((option) => {
    const price = Number(option.price_pence) || 0;
    const sale = serviceSalePrice(service, option);
    return `<div class="svc-price-row${price <= 0 ? ' svc-zero' : ''}">
      <span class="svc-opt">${price <= 0 ? '<span class="svc-warn" title="This pricing option has no price">!</span>' : ''}${escapeHtml(option.name)}</span>
      <span>${Number(option.duration_min)} min</span>
      <span class="${sale !== null ? 'svc-was' : ''}">${money(price)}</span>
      <span class="svc-sale">${sale !== null ? money(sale) : '—'}</span>
    </div>`;
  }).join('');

  return `<article class="svc-card" data-svc-open="${escapeHtml(service.id)}" tabindex="0" role="button" aria-label="Edit ${escapeHtml(service.name)}">
    <div class="svc-card-head">
      <div>
        <h4>${escapeHtml(service.name)}</h4>
        <span class="small muted">${escapeHtml(service.category)} · ${Number(service.buffer_min)}m cleanup</span>
      </div>
      <div class="svc-pills">
        ${!service.active ? '<span class="badge badge-cancelled">Archived</span>' : ''}
        ${service.internal_only ? '<span class="badge badge-cancelled">Internal</span>' : (service.online_bookable ? '<span class="badge badge-confirmed">Online</span>' : '')}
        ${service.widget_bookable && !service.internal_only ? '<span class="badge badge-arrived">Widget</span>' : ''}
        ${serviceDiscountPill(service)}
        ${zeroPrice ? '<span class="badge badge-pending">Price needed</span>' : ''}
      </div>
    </div>
    <div class="svc-price-head"><span>Option</span><span>Duration</span><span>Regular</span><span>Sale</span></div>
    <div class="svc-price-rows">${rows}</div>
  </article>`;
}

async function services() {
  const [{ services: rows }, catRes, offerRes] = await Promise.all([
    api('/api/admin/services'),
    api('/api/admin/categories').catch(() => ({ categories: [] })),
    api('/api/admin/offers').catch(() => ({ offers: [] })),
  ]);
  state.services = rows;
  state.categories = catRes.categories || [];
  state.offers = offerRes.offers || [];
  if (!state.serviceTab) state.serviceTab = 'services';
  if (!state.serviceCat) state.serviceCat = 'all';
  if (!state.serviceStatus) state.serviceStatus = 'active';

  const activeCount = rows.filter((s) => s.active).length;
  const archivedCount = rows.length - activeCount;
  setHeader(
    'Service menu',
    `${activeCount} active services across ${state.categories.length} categories`,
    `
    <button class="btn btn-ghost btn-sm" id="importServices">Import services</button>
    <button class="btn btn-ghost btn-sm" id="manageCategories">Manage categories</button>
    <button class="btn btn-sm" id="addService">+ Add new…</button>
  `,
  );
  $('#addService').addEventListener('click', () => serviceModal(null));
  $('#manageCategories').addEventListener('click', () => categoriesModal());
  $('#importServices').addEventListener('click', () => serviceImportModal(() => services()));

  const tab = state.serviceTab;
  const tabsHtml = `<div class="tabs svc-tabs" id="svcTabs">
    <button class="tab" type="button" role="tab" aria-selected="${tab === 'services'}" data-svc-tab="services">Services</button>
    <button class="tab" type="button" role="tab" aria-selected="${tab === 'pricing'}" data-svc-tab="pricing">Pricing Levels</button>
    <button class="tab" type="button" role="tab" aria-selected="${tab === 'discounts'}" data-svc-tab="discounts">Discounts</button>
  </div>`;

  let bodyHtml = '';
  if (tab === 'pricing') {
    bodyHtml = pricingLevelsHtml(rows);
  } else if (tab === 'discounts') {
    bodyHtml = serviceDiscountsHtml(state.offers, rows);
  } else {
    const matchesStatus = (s) => state.serviceStatus === 'all'
      || (state.serviceStatus === 'active' ? !!s.active : !s.active);
    const matchesCat = (s) => state.serviceCat === 'all' || s.category === state.serviceCat;
    const visible = rows.filter((s) => matchesStatus(s) && matchesCat(s));

    const cats = [...state.categories];
    const known = new Set(cats.map((c) => c.name));
    for (const s of rows) {
      if (s.category && !known.has(s.category)) {
        known.add(s.category);
        cats.push({ id: `virtual_${s.category}`, name: s.category, sort_order: 999, virtual: true });
      }
    }

    const pills = [`<button type="button" class="svc-pill${state.serviceCat === 'all' ? ' active' : ''}" data-svc-cat="all">All services</button>`]
      .concat(cats.map((c) => {
        const count = rows.filter((s) => s.category === c.name && matchesStatus(s)).length;
        return `<button type="button" class="svc-pill${state.serviceCat === c.name ? ' active' : ''}" data-svc-cat="${escapeHtml(c.name)}">${escapeHtml(c.name)} <span>${count}</span></button>`;
      })).join('');

    const groups = cats.map((c) => ({
      ...c,
      list: visible.filter((s) => s.category === c.name).sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name)),
    })).filter((g) => g.list.length);

    const sections = groups.map((group, index) => {
      const realIndex = state.categories.findIndex((c) => c.id === group.id);
      return `<section class="svc-section">
        <div class="svc-section-head">
          <div><h3>${escapeHtml(group.name)}</h3><span class="small muted">${group.list.length} service${group.list.length === 1 ? '' : 's'}</span></div>
          <div class="row">
            ${group.virtual ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-cat-up="${escapeHtml(group.id)}" ${realIndex <= 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(group.name)} up">↑</button>
            <button class="btn btn-ghost btn-xs" type="button" data-cat-down="${escapeHtml(group.id)}" ${realIndex < 0 || realIndex >= state.categories.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(group.name)} down">↓</button>`}
          </div>
        </div>
        <div class="svc-grid">${group.list.map(serviceCardHtml).join('')}</div>
      </section>`;
    }).join('');

    bodyHtml = `<div class="svc-toolbar">
      <div class="svc-pill-bar">${pills}</div>
      <div class="row svc-toolbar-end">
        <select id="svcStatus" class="cal-select" aria-label="Filter services by status">
          <option value="active" ${state.serviceStatus === 'active' ? 'selected' : ''}>All active services (${activeCount})</option>
          <option value="all" ${state.serviceStatus === 'all' ? 'selected' : ''}>All services (${rows.length})</option>
          <option value="archived" ${state.serviceStatus === 'archived' ? 'selected' : ''}>Archived services (${archivedCount})</option>
        </select>
        <button class="btn btn-sm" type="button" id="svcAddNew">+ Add new…</button>
      </div>
    </div>
    ${sections || '<div class="card svc-empty"><p class="muted">No services match this filter.</p></div>'}`;
  }

  $('#view').innerHTML = tabsHtml + bodyHtml;

  on($('#view'), 'click', '[data-svc-tab]', (e, btn) => {
    state.serviceTab = btn.dataset.svcTab;
    services();
  });
  on($('#view'), 'click', '[data-svc-cat]', (e, btn) => {
    state.serviceCat = btn.dataset.svcCat;
    services();
  });
  const statusSelect = $('#svcStatus');
  if (statusSelect) statusSelect.addEventListener('change', (e) => { state.serviceStatus = e.target.value; services(); });
  const addNew = $('#svcAddNew');
  if (addNew) addNew.addEventListener('click', () => serviceModal(null));
  on($('#view'), 'click', '[data-svc-open]', (e, card) => {
    serviceModal(rows.find((s) => s.id === card.dataset.svcOpen));
  });
  on($('#view'), 'keydown', '[data-svc-open]', (e, card) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      serviceModal(rows.find((s) => s.id === card.dataset.svcOpen));
    }
  });
  on($('#view'), 'click', '[data-cat-up], [data-cat-down]', async (e, btn) => {
    e.stopPropagation();
    const list = [...state.categories];
    const id = btn.dataset.catUp || btn.dataset.catDown;
    const index = list.findIndex((c) => c.id === id);
    const swapWith = btn.dataset.catUp ? index - 1 : index + 1;
    if (index < 0 || swapWith < 0 || swapWith >= list.length) return;
    [list[index], list[swapWith]] = [list[swapWith], list[index]];
    try {
      await api('/api/admin/categories/reorder', { method: 'POST', body: { ids: list.map((c) => c.id) } });
      state.categories = list.map((c, i) => ({ ...c, sort_order: i + 1 }));
      services();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function pricingLevelsHtml(rows) {
  const body = rows.flatMap((s) => (s.options || []).map((o) => {
    const sale = serviceSalePrice(s, o);
    return `<tr>
      <td><b>${escapeHtml(s.name)}</b>${s.active ? '' : ' <span class="badge badge-cancelled">Archived</span>'}</td>
      <td>${escapeHtml(o.name)}${Number(o.price_pence) <= 0 ? ' <span class="svc-warn" title="No price set">!</span>' : ''}</td>
      <td class="num">${Number(o.duration_min)} min</td>
      <td class="num ${sale !== null ? 'svc-was' : ''}">${money(Number(o.price_pence) || 0)}</td>
      <td class="num svc-sale">${sale !== null ? money(sale) : '—'}</td>
      <td class="num"><button class="btn btn-ghost btn-xs" type="button" data-svc-open="${escapeHtml(s.id)}">Edit</button></td>
    </tr>`;
  })).join('');
  return `<div class="card">
    <div class="card-head"><h3>Pricing levels</h3><span class="hint">Every duration and price option across the menu</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Service</th><th>Pricing level</th><th class="num">Duration</th><th class="num">Regular</th><th class="num">Sale</th><th></th></tr></thead>
      <tbody>${body || '<tr><td colspan="6" class="empty">No pricing options yet.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

function serviceDiscountsHtml(offers, rows) {
  const primary = new Map();
  for (const s of rows) if (s.discount_offer_id) primary.set(s.discount_offer_id, (primary.get(s.discount_offer_id) || 0) + 1);
  const body = offers.map((offer) => {
    const linked = new Set(offer.serviceIds || []);
    for (const s of rows) if (s.discount_offer_id === offer.id) linked.add(s.id);
    const value = offer.kind === 'percent' ? `${Number(offer.value)}%`
      : offer.kind === 'amount' ? money(Math.round(Number(offer.value) * 100))
        : 'Freebie';
    const runs = [offer.starts_on, offer.ends_on].filter(Boolean).join(' → ') || 'Always';
    return `<tr>
      <td><b>${escapeHtml(offer.title)}</b><br><span class="small muted">${escapeHtml(offer.description || '')}</span></td>
      <td>${value}</td>
      <td>${offer.code ? `<code>${escapeHtml(offer.code)}</code>` : '—'}</td>
      <td class="small">${escapeHtml(runs)}</td>
      <td class="num">${linked.size}</td>
      <td>${offer.active ? '<span class="badge badge-completed">Live</span>' : '<span class="badge badge-cancelled">Off</span>'}</td>
    </tr>`;
  }).join('');
  return `<div class="card">
    <div class="card-head">
      <h3>Discounts &amp; promotions</h3>
      <a class="btn btn-ghost btn-sm" href="#/website">Manage on Website</a>
    </div>
    <p class="small muted" style="margin:.2rem 0 .8rem">Link a discount to a service on the Services and Pricing tab. Offers themselves live under Website → Offers.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Discount</th><th>Value</th><th>Code</th><th>Runs</th><th class="num">Services</th><th>Status</th></tr></thead>
      <tbody>${body || '<tr><td colspan="6" class="empty">No discounts yet. Create one under Website → Offers.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

async function serviceModal(svc) {
  if (!state.staff.length) {
    try { state.staff = (await api('/api/admin/staff')).staff; } catch { /* leave empty */ }
  }
  if (!state.offers?.length) {
    try { state.offers = (await api('/api/admin/offers')).offers; } catch { /* leave empty */ }
  }

  const isEdit = !!(svc && svc.id);
  const s = svc || {
    name: '', category: state.categories?.[0]?.name || 'Hair', description: '',
    duration_min: 45, buffer_min: 10, price_pence: 4500, deposit_pence: 0,
    online_bookable: 1, widget_bookable: 1, internal_only: 0, fine_print: '',
    discount_offer_id: null, active: 1, staffIds: [],
  };
  const staff = state.staff.filter((m) => m.active);
  const catNames = Array.from(new Set([
    ...(state.categories || []).map((c) => c.name),
    s.category || 'Hair',
  ])).filter(Boolean);

  let options = (s.options || []).filter((o) => !o.synthetic).map((o) => ({
    name: o.name, durationMin: o.duration_min, pricePence: o.price_pence, salePricePence: o.sale_price_pence,
  }));
  if (!options.length) {
    options.push({ name: 'Standard', durationMin: s.duration_min || 45, pricePence: s.price_pence || 0, salePricePence: null });
  }
  const team = new Set(s.staffIds || []);
  const durations = [...new Set([15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240, ...options.map((o) => Number(o.durationMin))])]
    .filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const buffers = [0, 5, 10, 15, 20, 30, 45, 60];

  const modal = openModal({
    title: isEdit ? 'Edit service' : 'New service',
    wide: true,
    body: html`
      <div class="tabs svc-modal-tabs" role="tablist">
        <button class="tab" type="button" role="tab" aria-selected="true" data-svc-panel-btn="pricing">Services and Pricing</button>
        <button class="tab" type="button" role="tab" aria-selected="false" data-svc-panel-btn="description">Description</button>
        <button class="tab" type="button" role="tab" aria-selected="false" data-svc-panel-btn="fineprint">Fine print</button>
        <button class="tab" type="button" role="tab" aria-selected="false" data-svc-panel-btn="distribution">Distribution</button>
      </div>

      <div data-svc-panel="pricing">
        <div class="form-grid">
          <div class="field full"><label>Service title</label><input name="svcName" value="${raw(escapeHtml(s.name || ''))}" placeholder="e.g. Cut &amp; Blow Dry"></div>
          <div class="field">
            <label>Treatment type</label>
            <select name="svcCategory">
              ${catNames.map((c) => `<option value="${escapeHtml(c)}" ${c === s.category ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              <option value="__custom__">+ Create new category…</option>
            </select>
            <input name="svcNewCategory" class="hidden" placeholder="New category name" style="margin-top:.4rem">
          </div>
          <div class="field">
            <label>Discount</label>
            <select name="svcDiscount">
              <option value="">No discount</option>
              ${(state.offers || []).map((o) => `<option value="${escapeHtml(o.id)}" ${o.id === s.discount_offer_id ? 'selected' : ''}>${escapeHtml(o.title)}${o.active ? '' : ' (off)'}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="svc-block">
          <div class="svc-block-head">
            <h4>Team assignment</h4>
            <label class="check"><input type="checkbox" id="svcAllStaff" ${staff.length && team.size === staff.length ? 'checked' : ''}> Select all</label>
          </div>
          <div class="svc-team-grid">
            ${staff.length ? staff.map((m) => `<label class="check svc-team-item">
              <input type="checkbox" data-team="${escapeHtml(m.id)}" ${team.has(m.id) ? 'checked' : ''}>
              <span class="cal-avatar" style="--c:${escapeHtml(m.colour || '#4a2340')}">${escapeHtml(initials(m.name))}</span>
              <span>${escapeHtml(m.name)}</span>
            </label>`).join('') : '<span class="small muted">No active team members.</span>'}
          </div>
        </div>

        <div class="svc-block">
          <div class="svc-block-head">
            <h4>Pricing options</h4>
            <span class="small muted">The first row is the default booking price</span>
          </div>
          <div class="svc-pricing" id="svcPricingRows"></div>
          <button class="btn btn-ghost btn-sm" type="button" id="svcAddOption">+ Add pricing option</button>
        </div>

        <div class="form-grid" style="margin-top:.9rem">
          <div class="field">
            <label>Cleanup time</label>
            <select name="svcBuffer">
              ${buffers.map((b) => `<option value="${b}" ${Number(s.buffer_min) === b ? 'selected' : ''}>${b} min</option>`).join('')}
            </select>
          </div>
        </div>
      </div>

      <div data-svc-panel="description" class="hidden">
        <div class="field full">
          <label>Description</label>
          <textarea name="svcDescription" rows="7" placeholder="Customer-facing details shown on the website and booking flow">${raw(escapeHtml(s.description || ''))}</textarea>
        </div>
      </div>

      <div data-svc-panel="fineprint" class="hidden">
        <div class="field full">
          <label>Fine print</label>
          <textarea name="svcFinePrint" rows="7" placeholder="Preparation, aftercare or cancellation notes for the team">${raw(escapeHtml(s.fine_print || ''))}</textarea>
          <span class="small muted">Shown on the service page and included in confirmation details.</span>
        </div>
      </div>

      <div data-svc-panel="distribution" class="hidden">
        <div class="svc-block">
          <div class="svc-block-head"><h4>Where this service is bookable</h4></div>
          <div class="svc-toggle-list">
            <label class="check svc-toggle"><input type="checkbox" name="svcOnline" ${s.online_bookable ? 'checked' : ''}> <span><b>Online booking</b><small>Show on the public booking flow and website.</small></span></label>
            <label class="check svc-toggle"><input type="checkbox" name="svcWidget" ${s.widget_bookable ? 'checked' : ''}> <span><b>Booking widget</b><small>Offer through the embeddable widget and Treatwell-style channels.</small></span></label>
            <label class="check svc-toggle"><input type="checkbox" name="svcInternal" ${s.internal_only ? 'checked' : ''}> <span><b>Internal only</b><small>Hide from every public channel; desk and team can still book it.</small></span></label>
          </div>
        </div>
      </div>`,
    footer: `
      ${isEdit ? `<button class="btn ${s.active ? 'btn-danger' : 'btn-ghost'}" type="button" id="archiveService">${s.active ? 'Archive' : 'Restore'}</button>` : ''}
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveService">Save</button>`,
  });

  const pricingHost = modal.querySelector('#svcPricingRows');
  const durationSelect = (current) => durations.map((d) => `<option value="${d}" ${Number(current) === d ? 'selected' : ''}>${d} min</option>`).join('');

  const renderOptions = () => {
    pricingHost.innerHTML = options.map((option, index) => `<div class="svc-price-edit" data-option-row="${index}">
      <div class="field"><label>Pricing level name</label><input data-opt-name value="${escapeHtml(option.name || '')}" placeholder="e.g. Standard"></div>
      <div class="field"><label>Duration</label><select data-opt-duration>${durationSelect(option.durationMin)}</select></div>
      <div class="field"><label>Price (£)</label><input data-opt-price type="number" min="0" step="0.01" value="${(Number(option.pricePence) / 100).toFixed(2)}"></div>
      <div class="field"><label>Sale price (£)</label><input data-opt-sale type="number" min="0" step="0.01" value="${option.salePricePence === null || option.salePricePence === undefined ? '' : (Number(option.salePricePence) / 100).toFixed(2)}" placeholder="—"></div>
      <button class="icon-btn" type="button" data-opt-remove="${index}" ${options.length === 1 ? 'disabled' : ''} aria-label="Remove pricing option">×</button>
    </div>`).join('');
  };
  renderOptions();

  const collectOptions = () => {
    const rows = [...pricingHost.querySelectorAll('[data-option-row]')];
    if (rows.length) {
      options = rows.map((row) => {
        const saleRaw = row.querySelector('[data-opt-sale]').value;
        return {
          name: row.querySelector('[data-opt-name]').value.trim(),
          durationMin: Number(row.querySelector('[data-opt-duration]').value),
          pricePence: Math.round(Number(row.querySelector('[data-opt-price]').value || 0) * 100),
          salePricePence: saleRaw === '' ? null : Math.round(Number(saleRaw) * 100),
        };
      });
    }
    return options;
  };

  on(pricingHost, 'click', '[data-opt-remove]', (e, btn) => {
    if (options.length === 1) return;
    collectOptions();
    options.splice(Number(btn.dataset.optRemove), 1);
    renderOptions();
  });
  modal.querySelector('#svcAddOption').addEventListener('click', () => {
    collectOptions();
    options.push({ name: '', durationMin: 45, pricePence: 0, salePricePence: null });
    renderOptions();
    pricingHost.querySelector('[data-option-row]:last-child [data-opt-name]')?.focus();
  });

  const tabButtons = modal.querySelectorAll('[data-svc-panel-btn]');
  const panels = modal.querySelectorAll('[data-svc-panel]');
  tabButtons.forEach((btn) => btn.addEventListener('click', () => {
    tabButtons.forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
    panels.forEach((p) => p.classList.toggle('hidden', p.dataset.svcPanel !== btn.dataset.svcPanelBtn));
  }));

  const catSelect = modal.querySelector('[name="svcCategory"]');
  const newCatInput = modal.querySelector('[name="svcNewCategory"]');
  catSelect.addEventListener('change', () => {
    const custom = catSelect.value === '__custom__';
    newCatInput.classList.toggle('hidden', !custom);
    if (custom) newCatInput.focus();
  });

  const teamBoxes = [...modal.querySelectorAll('[data-team]')];
  const allStaff = modal.querySelector('#svcAllStaff');
  const syncAllStaff = () => {
    const checked = teamBoxes.filter((b) => b.checked).length;
    allStaff.checked = teamBoxes.length > 0 && checked === teamBoxes.length;
    allStaff.indeterminate = checked > 0 && checked < teamBoxes.length;
  };
  allStaff.addEventListener('change', () => {
    teamBoxes.forEach((b) => { b.checked = allStaff.checked; });
    syncAllStaff();
  });
  teamBoxes.forEach((b) => b.addEventListener('change', syncAllStaff));
  syncAllStaff();

  const onlineBox = modal.querySelector('[name="svcOnline"]');
  const widgetBox = modal.querySelector('[name="svcWidget"]');
  const internalBox = modal.querySelector('[name="svcInternal"]');
  internalBox.addEventListener('change', () => {
    if (internalBox.checked) {
      onlineBox.checked = false;
      widgetBox.checked = false;
    }
  });

  modal.querySelector('#saveService').addEventListener('click', async () => {
    const v = formValues(modal);
    const name = String(v.svcName || '').trim();
    if (!name) { toast('Give the service a title', 'bad'); return; }
    const category = v.svcCategory === '__custom__'
      ? String(v.svcNewCategory || '').trim()
      : String(v.svcCategory || '').trim();
    if (!category) { toast('Choose or create a treatment type', 'bad'); return; }

    const rows = [...pricingHost.querySelectorAll('[data-option-row]')].map((row) => {
      const optName = row.querySelector('[data-opt-name]').value.trim();
      const durationMin = Number(row.querySelector('[data-opt-duration]').value);
      const pricePence = Math.round(Number(row.querySelector('[data-opt-price]').value || 0) * 100);
      const saleRaw = row.querySelector('[data-opt-sale]').value;
      return {
        name: optName, durationMin, pricePence,
        salePricePence: saleRaw === '' ? null : Math.round(Number(saleRaw) * 100),
      };
    }).filter((o) => o.name || o.pricePence || o.durationMin);
    if (!rows.length) { toast('Add at least one pricing option', 'bad'); return; }
    if (rows.some((o) => !o.name)) { toast('Every pricing option needs a name', 'bad'); return; }
    if (rows.some((o) => !Number.isFinite(o.durationMin) || o.durationMin < 5)) { toast('Choose a duration for every pricing option', 'bad'); return; }

    const payload = {
      name,
      category,
      description: v.svcDescription || '',
      finePrint: v.svcFinePrint || '',
      bufferMin: Number(v.svcBuffer) || 0,
      discountOfferId: v.svcDiscount || '',
      onlineBookable: onlineBox.checked,
      widgetBookable: widgetBox.checked,
      internalOnly: internalBox.checked,
      options: rows,
      staffIds: teamBoxes.filter((b) => b.checked).map((b) => b.dataset.team),
    };
    const saveBtn = modal.querySelector('#saveService');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      if (isEdit) await api(`/api/admin/services/${s.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/services', { method: 'POST', body: payload });
      toast('Service saved');
      closeModal();
      services();
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  const archive = modal.querySelector('#archiveService');
  if (archive) {
    archive.addEventListener('click', async () => {
      const next = !s.active;
      if (!confirm(next ? `Restore "${s.name}" to the active menu?` : `Archive "${s.name}"? It stays in history but drops out of the active menu.`)) return;
      try {
        await api(`/api/admin/services/${s.id}`, { method: 'PATCH', body: { active: next } });
        toast(next ? 'Service restored' : 'Service archived');
        closeModal();
        services();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }
}

function categoriesModal() {
  const modal = openModal({
    title: 'Manage service categories',
    body: html`
      <div style="margin-bottom:1rem">
        <div class="row" style="gap:.5rem">
          <input id="catNameInput" placeholder="New category name (e.g. Facials, Massages)" style="flex:1">
          <button class="btn btn-sm" id="btnAddCat" type="button">+ Add category</button>
        </div>
      </div>
      <div class="table-wrap">
        <table style="width:100%">
          <thead>
            <tr>
              <th>Category</th>
              <th class="num">Services</th>
              <th class="num">Actions</th>
            </tr>
          </thead>
          <tbody id="catTableBody">
            ${(state.categories || []).map((c) => `
              <tr data-cat-id="${c.id}">
                <td><b class="cat-name">${escapeHtml(c.name)}</b></td>
                <td class="num">${c.service_count || 0}</td>
                <td class="num">
                  <button class="btn btn-ghost btn-xs" data-rename-cat="${c.id}" data-name="${escapeHtml(c.name)}">Rename</button>
                  <button class="btn btn-ghost btn-xs btn-danger" data-del-cat="${c.id}" data-name="${escapeHtml(c.name)}">Delete</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`,
    footer: `<button class="btn btn-ghost" type="button" data-close="1">Close</button>`,
  });

  const refreshCatTable = async () => {
    const { categories } = await api('/api/admin/categories');
    state.categories = categories;
    modal.querySelector('#catTableBody').innerHTML = categories.map((c) => `
      <tr data-cat-id="${c.id}">
        <td><b class="cat-name">${escapeHtml(c.name)}</b></td>
        <td class="num">${c.service_count || 0}</td>
        <td class="num">
          <button class="btn btn-ghost btn-xs" data-rename-cat="${c.id}" data-name="${escapeHtml(c.name)}">Rename</button>
          <button class="btn btn-ghost btn-xs btn-danger" data-del-cat="${c.id}" data-name="${escapeHtml(c.name)}">Delete</button>
        </td>
      </tr>`).join('');
  };

  modal.querySelector('#btnAddCat').addEventListener('click', async () => {
    const inp = modal.querySelector('#catNameInput');
    const name = inp.value.trim();
    if (!name) return;
    try {
      await api('/api/admin/categories', { method: 'POST', body: { name } });
      toast(`Category "${name}" added`);
      inp.value = '';
      await refreshCatTable();
      services();
    } catch (err) { toast(err.message, 'bad'); }
  });

  on(modal.querySelector('#catTableBody'), 'click', '[data-rename-cat]', async (e, btn) => {
    const id = btn.dataset.renameCat;
    const oldName = btn.dataset.name;
    const newName = prompt(`Rename category "${oldName}" to:`, oldName);
    if (!newName || newName.trim() === oldName) return;
    try {
      await api(`/api/admin/categories/${id}`, { method: 'PATCH', body: { name: newName.trim() } });
      toast('Category renamed');
      await refreshCatTable();
      services();
    } catch (err) { toast(err.message, 'bad'); }
  });

  on(modal.querySelector('#catTableBody'), 'click', '[data-del-cat]', async (e, btn) => {
    const id = btn.dataset.delCat;
    const name = btn.dataset.name;
    if (!confirm(`Delete category "${name}"? Any services currently under this category will be moved to "General".`)) return;
    try {
      await api(`/api/admin/categories/${id}`, { method: 'DELETE' });
      toast('Category deleted');
      await refreshCatTable();
      services();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function serviceImportModal(onDone) {
  const body = html`
    <div style="margin-bottom:1rem">
      <div class="row" style="gap:.5rem;margin-bottom:.8rem;flex-wrap:wrap">
        <a class="btn btn-ghost btn-sm" href="/api/admin/services/template.xls" download="services-template.xls" style="text-decoration:none">
          📊 Download Excel Template (.xls)
        </a>
        <a class="btn btn-ghost btn-sm" href="/api/admin/services/template.csv" download="services-template.csv" style="text-decoration:none">
          📄 Download CSV Template (.csv)
        </a>
      </div>
      <p class="small muted" style="margin:0 0 .8rem">
        Use the template to prepare your service list. Columns supported: <b>name</b> (required), <b>category</b>, <b>duration_min</b>, <b>buffer_min</b>, <b>price</b>, <b>deposit</b>, <b>description</b>, <b>online_bookable</b>.
      </p>
    </div>

    <div class="field full" style="margin-bottom:.8rem">
      <label for="serviceFile">Upload Excel (.csv / .xls / .xlsx) file</label>
      <input id="serviceFile" type="file" accept=".csv,.xls,.xlsx,text/csv,text/tab-separated-values,application/vnd.ms-excel">
    </div>

    <details style="margin-bottom:.8rem">
      <summary class="small muted" style="cursor:pointer">Or paste rows directly from Excel / spreadsheet</summary>
      <div class="field full" style="margin-top:.4rem">
        <textarea id="servicePaste" rows="5" placeholder="Copy cells from Excel and paste here (comma or tab-separated)..."></textarea>
      </div>
    </details>

    <div style="margin-bottom:.8rem">
      <label class="check small">
        <input type="checkbox" id="updateExistingServices" checked>
        Update existing services if matching name and category already exist
      </label>
    </div>

    <div id="serviceImportPreview" style="margin-bottom:.5rem"></div>
    <div id="serviceImportResult"></div>
  `;

  const footer = `
    <button class="btn btn-ghost" type="button" data-close="1">Close</button>
    <button class="btn" type="button" id="btnExecuteImport" disabled>Import services</button>
  `;

  openModal({
    title: 'Import services from Excel / CSV',
    body,
    footer,
    wide: true,
    onMount(modal) {
      const fileInput = modal.querySelector('#serviceFile');
      const pasteInput = modal.querySelector('#servicePaste');
      const updateCheck = modal.querySelector('#updateExistingServices');
      const importBtn = modal.querySelector('#btnExecuteImport');
      const preview = modal.querySelector('#serviceImportPreview');
      const result = modal.querySelector('#serviceImportResult');
      let currentText = '';

      function setContent(text, sourceDesc) {
        currentText = text || '';
        result.innerHTML = '';
        if (!currentText.trim()) {
          preview.innerHTML = '';
          importBtn.disabled = true;
          importBtn.textContent = 'Import services';
          return;
        }
        const lines = currentText.split(/\r?\n/).filter((l) => l.trim()).length;
        preview.innerHTML = `<p class="small muted">${sourceDesc || 'Data loaded'}: about ${Math.max(0, lines - 1)} service rows ready to import</p>`;
        importBtn.disabled = false;
        importBtn.textContent = 'Import services';
      }

      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        pasteInput.value = '';
        const text = await file.text();
        setContent(text, `${escapeHtml(file.name)} (${(file.size / 1024).toFixed(1)} KB)`);
      });

      pasteInput.addEventListener('input', () => {
        if (pasteInput.value.trim()) {
          fileInput.value = '';
          setContent(pasteInput.value, 'Pasted spreadsheet data');
        } else {
          setContent('', '');
        }
      });

      importBtn.addEventListener('click', async () => {
        if (!currentText.trim()) return;
        importBtn.disabled = true;
        importBtn.textContent = 'Importing…';
        try {
          const summary = await api('/api/admin/services/import', {
            method: 'POST',
            body: {
              csvText: currentText,
              updateExisting: updateCheck.checked,
            },
          });
          renderServiceImportResult(result, summary);
          importBtn.textContent = 'Import complete';
          toast(`Successfully imported ${summary.created + summary.updated} services!`);
          onDone?.();
        } catch (err) {
          result.innerHTML = `<p style="color:var(--bad,#dc2626);margin-top:.5rem">${escapeHtml(err.message)}</p>`;
          importBtn.disabled = false;
          importBtn.textContent = 'Try again';
        }
      });
    },
  });
}

function renderServiceImportResult(host, r) {
  const counts = [
    `<span class="badge badge-completed">${r.created} created</span>`,
    r.updated ? `<span class="badge" style="background:#e0f2fe;color:#0369a1">${r.updated} updated</span>` : '',
    r.skipped ? `<span class="badge badge-pending">${r.skipped} skipped</span>` : '',
    r.warningCount ? `<span class="badge badge-pending">${r.warningCount} warnings</span>` : '',
    r.errorCount ? `<span class="badge badge-cancelled">${r.errorCount} errors</span>` : '',
  ].filter(Boolean).join(' ');

  const listSection = (title, items, line) => (items && items.length
    ? `<h4 style="margin:.9rem 0 .35rem">${title}</h4><ul class="small" style="margin:0;padding-left:1.1rem">${items.map(line).join('')}</ul>`
    : '');

  host.innerHTML = html`
    <div class="row" style="gap:.35rem;flex-wrap:wrap;margin:.6rem 0">${counts}</div>
    ${listSection('Errors', r.errors, (e) => `<li>Row ${e.row}: ${escapeHtml(e.message)}</li>`)}
    ${listSection('Warnings', r.warnings, (w) => `<li>Row ${w.row}: ${escapeHtml(w.message)}</li>`)}
  `;
}

/* ══ team ═══════════════════════════════════════════════════════════════ */

async function team() {
  const [{ staff }, { services: svcRows }] = await Promise.all([
    api('/api/admin/staff'), api('/api/admin/services'),
  ]);
  state.staff = staff;
  state.services = svcRows;
  setHeader('Team', `${staff.filter((s) => s.active).length} active`, '<button class="btn btn-sm" id="addStaff">+ Add team member</button>');
  $('#addStaff').addEventListener('click', () => staffModal(null));

  $('#view').innerHTML = html`
    <div class="grid grid-3">
      ${staff.map((m) => html`
        <div class="card" style="border-top:4px solid ${m.colour}">
          <div class="row">
            <div style="width:44px;height:44px;border-radius:50%;background:${m.colour};color:#fff;display:grid;place-items:center;font-family:var(--serif)">${initials(m.name)}</div>
            <div>
              <b>${m.name}</b><br><span class="small muted">${m.title}${m.active ? '' : ' · inactive'}</span>
            </div>
            <span class="row-end"></span>
            <button class="btn btn-ghost btn-xs" data-staff="${m.id}">Edit</button>
            <button class="btn btn-ghost btn-xs btn-danger" data-del-staff="${m.id}" data-name="${escapeHtml(m.name)}" data-active="${m.active ? 1 : 0}" title="Remove team member">Remove</button>
          </div>
          <p class="small muted" style="margin:.7rem 0">${m.bio}</p>
          <div class="small"><b>${m.serviceIds.length}</b> services · <b>${m.commission_pct}%</b> commission · ${m.employment_type.replace('_', ' ')}</div>
          <div class="small muted" style="margin-top:.4rem">${m.user ? `Login: ${m.user.email}` : 'No login account'}</div>
        </div>`)}
    </div>`;

  on($('#view'), 'click', '[data-staff]', (e, btn) => staffModal(staff.find((m) => m.id === btn.dataset.staff)));
  on($('#view'), 'click', '[data-del-staff]', async (e, btn) => {
    e.stopPropagation();
    const id = btn.dataset.delStaff;
    const name = btn.dataset.name || 'this team member';
    if (!confirm(`Are you sure you want to permanently remove ${name} from the database?`)) return;
    try {
      const res = await api(`/api/admin/staff/${id}`, { method: 'DELETE' });
      toast(res.message || 'Team member removed');
      team();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

async function staffModal(member) {
  if (!state.services.length) {
    try { state.services = (await api('/api/admin/services')).services; } catch { /* leave empty */ }
  }
  const m = member || { name: '', title: 'Stylist', bio: '', phone: '', email: '', colour: '#8B5CF6', employment_type: 'full_time', commission_pct: 0, serviceIds: [] };
  const isOwner = state.user?.role === 'owner';
  const canEditAccess = !!(member && member.user && isOwner && member.user.id !== state.user?.id);
  const refresh = () => (state.view === 'rota' ? rota() : team());

  const modal = openModal({
    title: member ? 'Edit team member' : 'New team member',
    body: html`
      <div class="form-grid">
        <div class="field"><label>Name</label><input name="name" value="${m.name}"></div>
        <div class="field"><label>Job title</label><input name="title" value="${m.title}"></div>
        <div class="field"><label>Phone</label><input name="phone" value="${m.phone}"></div>
        <div class="field"><label>Email</label><input name="email" type="email" value="${m.email}"></div>
        <div class="field"><label>Colour</label><input name="colour" type="color" value="${m.colour}"></div>
        <div class="field"><label>Employment</label>
          <select name="employmentType">
            <option value="full_time" ${m.employment_type === 'full_time' ? 'selected' : ''}>Full time</option>
            <option value="part_time" ${m.employment_type === 'part_time' ? 'selected' : ''}>Part time</option>
            <option value="freelance" ${m.employment_type === 'freelance' ? 'selected' : ''}>Freelance</option>
          </select></div>
        <div class="field"><label>Commission %</label><input name="commissionPct" type="number" step="0.5" value="${m.commission_pct}"></div>
        <div class="field full"><label>Bio</label><textarea name="bio" rows="2">${m.bio}</textarea></div>
        <div class="field full"><label>Can perform</label>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:.3rem;max-height:200px;overflow:auto;border:1px solid var(--line);border-radius:9px;padding:.6rem">
            ${state.services.map((s) => `<label class="check"><input type="checkbox" name="svc_${s.id}" ${m.serviceIds.includes(s.id) ? 'checked' : ''}> ${escapeHtml(s.name)}</label>`).join('')}
          </div>
        </div>
        ${member ? `<div class="field full"><label class="check"><input type="checkbox" name="active" ${member.active ? 'checked' : ''}> Active (shows on website)</label></div>` : ''}
        ${member ? `<div class="field full svc-block">
          <div class="svc-block-head"><h4>Access &amp; permissions</h4></div>
          ${member.user ? `
            <div class="form-grid">
              <div class="field"><label>Login email</label><input value="${escapeHtml(member.user.email)}" disabled></div>
              <div class="field"><label>Access level</label>
                <select name="accessRole" ${canEditAccess ? '' : 'disabled'}>
                  ${[['owner', 'Owner'], ['manager', 'Manager'], ['reception', 'Reception'], ['staff', 'Basic']].map(([value, label]) => `<option value="${value}" ${member.user.role === value ? 'selected' : ''}>${label}</option>`).join('')}
                </select>
              </div>
              <div class="field full"><label class="check"><input type="checkbox" name="accessActive" ${member.user.active ? 'checked' : ''} ${canEditAccess ? '' : 'disabled'}> Can log in</label></div>
            </div>
            <p class="small muted" style="margin:.4rem 0 0">${isOwner
              ? (canEditAccess ? 'Access changes are audit-logged.' : 'You cannot change your own access level.')
              : 'Only the salon owner can change access levels.'}</p>
          ` : '<p class="small muted" style="margin:0">No login account is linked to this team member.</p>'}
        </div>` : ''}
      </div>`,
    footer: `
      ${member ? '<button class="btn btn-danger" type="button" id="deleteStaff">Remove</button>' : ''}
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveStaff">Save</button>`,
    wide: true,
  });

  const del = modal.querySelector('#deleteStaff');
  if (del) {
    del.addEventListener('click', async () => {
      if (!confirm(`Are you sure you want to permanently remove ${member.name} from the database?`)) return;
      try {
        const res = await api(`/api/admin/staff/${member.id}`, { method: 'DELETE' });
        toast(res.message || 'Team member removed');
        closeModal();
        refresh();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }

  modal.querySelector('#saveStaff').addEventListener('click', async () => {
    const v = formValues(modal);
    const serviceIds = state.services.filter((s) => v[`svc_${s.id}`]).map((s) => s.id);
    const payload = {
      name: v.name, title: v.title, phone: v.phone, email: v.email, bio: v.bio,
      colour: v.colour, employmentType: v.employmentType,
      commissionPct: Number(v.commissionPct) || 0, serviceIds,
      ...(member ? { active: v.active } : {}),
    };
    const saveBtn = modal.querySelector('#saveStaff');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      if (member) await api(`/api/admin/staff/${member.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/staff', { method: 'POST', body: payload });
      if (canEditAccess) {
        await api(`/api/admin/staff/${member.id}/access`, {
          method: 'PATCH', body: { role: v.accessRole, active: v.accessActive },
        });
      }
      toast('Team updated');
      closeModal();
      refresh();
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });
}

/* ══ rota ═══════════════════════════════════════════════════════════════ */

const ROTA_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function dmy(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = String(dateStr).split('-');
  return `${d}/${m}/${y}`;
}

function weekdayIndex(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay(); // 0 = Sunday
}

function shiftMinutes(shift) {
  const [sh, sm] = String(shift.start_time).split(':').map(Number);
  const [eh, em] = String(shift.end_time).split(':').map(Number);
  return Math.max(0, (eh * 60 + em) - (sh * 60 + sm) - (Number(shift.break_min) || 0));
}

function rotaShiftTag(shift, mixed) {
  if (shift.source === 'recurring') return { className: 'recurring', label: mixed ? 'Recurring' : '' };
  if (shift.source === 'pattern' || shift.source === 'copy') return { className: 'recurring', label: '' };
  if (mixed) return { className: 'custom', label: 'Custom' };
  return null;
}

function accessPills(member) {
  const user = member.user;
  const pills = [];
  if (!user) {
    pills.push('<span class="team-pill basic">No login</span>');
  } else {
    const tone = { owner: 'owner', manager: 'manager', reception: 'reception', staff: 'basic' }[user.role] || 'basic';
    const label = {
      owner: 'Owner access', manager: 'Manager access',
      reception: 'Reception access', staff: 'Basic access',
    }[user.role] || 'Basic access';
    pills.push(`<span class="team-pill ${tone}">${label}</span>`);
    pills.push(user.active
      ? '<span class="team-pill login">Can log in</span>'
      : '<span class="team-pill basic">Login off</span>');
  }
  if ((member.serviceIds || []).length) pills.push('<span class="team-pill services">Provides services</span>');
  if (!member.active) pills.push('<span class="team-pill basic">Inactive</span>');
  return pills.join('');
}

function teamDirectoryHtml(staff) {
  const activeCount = staff.filter((s) => s.active).length;
  const cards = staff.map((m) => `
    <article class="card team-card" data-team-open="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="Edit ${escapeHtml(m.name)}">
      <div class="row">
        <span class="avatar-lg" style="--c:${escapeHtml(m.colour || '#4a2340')}">${initials(m.name)}</span>
        <div>
          <b>${escapeHtml(m.name)}</b><br>
          <span class="small muted">${escapeHtml(m.title || '')}${m.employment_type ? ` · ${escapeHtml(String(m.employment_type).replace('_', ' '))}` : ''}</span>
        </div>
      </div>
      <div class="team-pills">${accessPills(m)}</div>
      <div class="small muted">${m.user ? escapeHtml(m.user.email) : 'No login account'}${m.phone ? ` · ${escapeHtml(m.phone)}` : ''}</div>
      <div class="small" style="margin-top:.35rem"><b>${(m.serviceIds || []).length}</b> services · <b>${Number(m.commission_pct) || 0}%</b> commission</div>
    </article>`).join('');

  return `<div class="card">
    <div class="card-head">
      <div><h3>Team directory</h3><span class="hint">${activeCount} active · ${staff.length} total</span></div>
      <span class="hint">Click a card to edit profile, access and services</span>
    </div>
    <div class="team-dir-grid">${cards || '<div class="empty">No team members yet.</div>'}</div>
  </div>`;
}

let rotaPop = null;

function closeRotaPopover() {
  if (!rotaPop) return;
  rotaPop.remove();
  rotaPop = null;
  document.removeEventListener('pointerdown', rotaPopOutside, true);
  document.removeEventListener('keydown', rotaPopKey, true);
  window.removeEventListener('resize', closeRotaPopover);
  window.removeEventListener('scroll', closeRotaPopover, true);
}

function rotaPopOutside(e) {
  if (rotaPop && !rotaPop.contains(e.target) && !e.target.closest('[data-rota-cell]')) closeRotaPopover();
}

function rotaPopKey(e) {
  if (e.key === 'Escape') closeRotaPopover();
}

function dayShiftsModal(member, date, shifts) {
  const modal = openModal({
    title: `${member.name} · ${dmy(date)}`,
    body: html`
      <div class="rota-day-list">
        ${shifts.map((s) => `
          <div class="rota-day-row">
            <div>
              <b>${escapeHtml(s.start_time)} - ${escapeHtml(s.end_time)}</b>
              <span>${Number(s.break_min) ? `${Number(s.break_min)}m break` : 'No break'}${s.notes ? ` · ${escapeHtml(s.notes)}` : ''}</span>
            </div>
            <button class="btn btn-ghost btn-xs" type="button" data-day-shift="${escapeHtml(s.id)}">Edit</button>
          </div>`).join('')}
      </div>`,
    footer: `<button class="btn btn-ghost" type="button" id="addShiftDay">+ Add shift</button><button class="btn" type="button" data-close="1">Close</button>`,
  });

  modal.querySelectorAll('[data-day-shift]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const shift = shifts.find((s) => s.id === btn.dataset.dayShift);
      closeModal();
      shiftModal(shift, member.id, date);
    });
  });
  modal.querySelector('#addShiftDay').addEventListener('click', () => {
    closeModal();
    shiftModal(null, member.id, date);
  });
}

function openRotaPopover(cell, member, date, shifts, off, closed) {
  closeRotaPopover();
  const dayName = ROTA_DAYS[(weekdayIndex(date) + 6) % 7];
  const total = (shifts.reduce((n, s) => n + shiftMinutes(s), 0) / 60).toFixed(1);
  const summary = shifts.length
    ? `${shifts.length} shift${shifts.length === 1 ? '' : 's'} · ${total} hrs`
    : off ? `${titleCase(off.type)} · ${titleCase(off.status)}`
      : closed ? 'Salon closed' : 'Not scheduled';

  const pop = document.createElement('div');
  pop.className = 'rota-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `${member.name}, ${dayName} actions`);
  pop.innerHTML = `
    <div class="rota-pop-head">
      <span class="cal-avatar" style="--c:${escapeHtml(member.colour || '#4a2340')}">${initials(member.name)}</span>
      <div><b>${escapeHtml(member.name)}</b><span>${dayName}, ${dmy(date)}</span></div>
      <button class="icon-btn" type="button" data-pop-close aria-label="Close">×</button>
    </div>
    <div class="rota-pop-summary">${escapeHtml(summary)}</div>
    <div class="rota-pop-actions">
      <button type="button" data-pop-action="edit"><b>Edit day</b><small>Change the start and end time for this day</small></button>
      <button type="button" data-pop-action="timeoff"><b>Add time off</b><small>Mark holiday, sick or training leave</small></button>
      <button type="button" data-pop-action="recurring"><b>New schedule</b><small>Repeat this shift every week</small></button>
    </div>`;
  document.body.appendChild(pop);
  rotaPop = pop;

  const rect = cell.getBoundingClientRect();
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
  let top = rect.bottom + 8;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  pop.querySelector('[data-pop-close]').addEventListener('click', closeRotaPopover);
  pop.querySelector('[data-pop-action="edit"]').addEventListener('click', () => {
    closeRotaPopover();
    if (shifts.length > 1) dayShiftsModal(member, date, shifts);
    else shiftModal(shifts[0] || null, member.id, date);
  });
  pop.querySelector('[data-pop-action="timeoff"]').addEventListener('click', () => {
    closeRotaPopover();
    timeOffModal(member.id, date);
  });
  pop.querySelector('[data-pop-action="recurring"]').addEventListener('click', () => {
    closeRotaPopover();
    recurringModal(member.id, date, shifts[0] || null);
  });

  document.addEventListener('pointerdown', rotaPopOutside, true);
  document.addEventListener('keydown', rotaPopKey, true);
  window.addEventListener('resize', closeRotaPopover);
  window.addEventListener('scroll', closeRotaPopover, true);
}

async function rota() {
  const [data, staffRes] = await Promise.all([
    api(`/api/admin/rota?week=${state.rotaWeek}`),
    api('/api/admin/staff'),
  ]);
  state.staff = staffRes.staff;
  if (!state.rotaTab) state.rotaTab = 'rota';
  const tab = state.rotaTab;
  const weekEnd = data.weekEnd || addDaysStr(data.weekStart, 6);
  const totalMinutes = data.grid.reduce(
    (sum, m) => sum + m.shifts.reduce((n, s) => n + shiftMinutes(s), 0), 0,
  );

  const headerActions = tab === 'team'
    ? '<button class="btn btn-sm" id="addStaffRota">+ Add team member</button>'
    : `<button class="btn btn-ghost btn-sm" type="button" data-week="-1" aria-label="Previous week">&lt;</button>
       <span class="rota-range" aria-live="polite">${dmy(data.weekStart)} - ${dmy(weekEnd)}</span>
       <button class="btn btn-ghost btn-sm" type="button" data-week="1" aria-label="Next week">&gt;</button>
       <button class="btn btn-ghost btn-sm" type="button" id="rotaToday">This week</button>
       <button class="btn btn-ghost btn-sm" type="button" id="copyWeek">Copy week</button>
       <button class="btn btn-ghost btn-sm" type="button" id="applyPattern">Apply pattern</button>`;

  setHeader(
    'Rota',
    tab === 'team'
      ? 'Profiles, access levels and assigned services'
      : `${data.grid.length} team members · ${(totalMinutes / 60).toFixed(1)} scheduled hours`,
    headerActions,
  );

  if (tab === 'team') {
    $('#addStaffRota').addEventListener('click', () => staffModal(null));
  } else {
    on($('#topbarActions'), 'click', '[data-week]', (e, btn) => {
      state.rotaWeek = addDaysStr(state.rotaWeek, Number(btn.dataset.week) * 7);
      rota();
    });
    $('#rotaToday').addEventListener('click', () => { state.rotaWeek = weekStartStr(todayStr()); rota(); });
    $('#copyWeek').addEventListener('click', async () => {
      try {
        const res = await api('/api/admin/rota/copy', {
          method: 'POST', body: { fromWeek: state.rotaWeek, toWeek: addDaysStr(state.rotaWeek, 7) },
        });
        toast(`Copied ${res.copied} shifts (${res.skipped} skipped)`);
        state.rotaWeek = addDaysStr(state.rotaWeek, 7);
        rota();
      } catch (err) { toast(err.message, 'bad'); }
    });
    $('#applyPattern').addEventListener('click', async () => {
      try {
        const res = await api('/api/admin/rota/template', { method: 'POST', body: { week: state.rotaWeek } });
        toast(`Created ${res.created} shifts from recent pattern`);
        rota();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }

  const tabsHtml = `<div class="tabs" id="rotaTabs">
    <button class="tab" type="button" role="tab" aria-selected="${tab === 'rota'}" data-rota-tab="rota">Rota</button>
    <button class="tab" type="button" role="tab" aria-selected="${tab === 'team'}" data-rota-tab="team">Team directory</button>
  </div>`;

  const hoursByDay = new Map((data.hours || []).map((h) => [Number(h.weekday), h]));
  const isClosed = (date) => {
    const row = hoursByDay.get(weekdayIndex(date));
    return !row || row.closed;
  };

  let bodyHtml = '';
  if (tab === 'team') {
    bodyHtml = teamDirectoryHtml(state.staff);
  } else {
    const openLabel = (date) => {
      const row = hoursByDay.get(weekdayIndex(date));
      if (!row || row.closed) return '<span class="rota2-open closed">Closed</span>';
      return `<span class="rota2-open">${escapeHtml(row.open_time)} - ${escapeHtml(row.close_time)}</span>`;
    };

    const head = `<thead><tr>
      <th scope="col" class="rota2-staff">Staff member</th>
      ${data.days.map((d, i) => `<th scope="col">${ROTA_DAYS[i]}<span>${shortDate(d)}</span></th>`).join('')}
    </tr></thead>`;

    const hoursRow = `<tr class="rota2-open-row">
      <th scope="row" class="rota2-staff">Salon opening hours</th>
      ${data.days.map((d) => `<td>${openLabel(d)}</td>`).join('')}
    </tr>`;

    const staffRows = data.grid.map((member) => {
      const memberMinutes = member.shifts.reduce((n, s) => n + shiftMinutes(s), 0);
      const total = (memberMinutes / 60).toFixed(1);
      const generatedCount = member.shifts.filter((s) => s.source !== 'manual').length;
      const mixed = generatedCount > 0 && generatedCount < member.shifts.length;
      const cells = data.days.map((date) => {
        const shifts = member.shifts
          .filter((s) => s.work_date === date)
          .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
        const off = member.timeOff.find((o) => o.start_date <= date && o.end_date >= date);
        const closed = isClosed(date);
        const shiftHtml = shifts.map((s) => {
          const tag = rotaShiftTag(s, mixed);
          return `<span class="rota2-shift${tag?.className ? ` ${tag.className}` : ''}" style="--c:${escapeHtml(member.colour || '#4a2340')}">
            <b>${escapeHtml(s.start_time)} - ${escapeHtml(s.end_time)}</b>
            <small>${s.break_min ? `${Number(s.break_min)}m break` : 'No break'}${tag?.label ? ` · ${tag.label}` : ''}</small>
          </span>`;
        }).join('');
        const offHtml = off
          ? `<span class="rota2-off">${escapeHtml(titleCase(off.type))}${off.status === 'pending' ? ' (pending)' : ''}</span>`
          : '';
        const empty = !shifts.length && !off
          ? `<span class="rota2-muted">${closed ? 'Salon closed' : 'Off'}</span>`
          : '';
        const dayName = ROTA_DAYS[(weekdayIndex(date) + 6) % 7];
        return `<td><button type="button" class="rota2-cell${shifts.length ? ' has-shift' : ''}${off ? ' has-off' : ''}"
          data-rota-cell data-staff="${escapeHtml(member.id)}" data-date="${date}"
          aria-label="${escapeHtml(member.name)}, ${dayName} ${dmy(date)}">${offHtml}${shiftHtml}${empty}</button></td>`;
      }).join('');

      return `<tr>
        <th scope="row" class="rota2-staff">
          <div class="rota2-who">
            <span class="avatar" style="--c:${escapeHtml(member.colour || '#4a2340')}">${initials(member.name)}</span>
            <div><b>${escapeHtml(member.name)}</b><span class="rota2-role">${escapeHtml(member.title || '')}</span></div>
          </div>
          <span class="rota2-hours-total"><b>${total} hrs/week</b></span>
        </th>
        ${cells}
      </tr>`;
    }).join('');

    bodyHtml = `
      ${(data.conflicts || []).length ? `<div class="card" style="border-left:4px solid var(--warn)">
        <div class="card-head"><h3>${data.conflicts.length} rota warning${data.conflicts.length === 1 ? '' : 's'}</h3><span class="hint">Fix before publishing</span></div>
        ${data.conflicts.map((c) => `<div class="conflict"><code>${escapeHtml(String(c.code).replace(/_/g, ' '))}</code><span><b>${escapeHtml(data.grid.find((g) => g.id === c.staffId)?.name || '')}</b> · ${escapeHtml(c.date)} — ${escapeHtml(c.detail)}</span></div>`).join('')}
      </div>` : ''}
      <div class="card rota-card">
        <div class="rota2-scroll">
          <table class="rota2">${head}<tbody>${hoursRow}${staffRows}</tbody></table>
        </div>
        ${data.grid.length ? '' : '<div class="empty">No active team members. Add someone in the Team directory.</div>'}
        <p class="small muted" style="margin:.7rem 0 0">Click a day cell to edit the shift, add time off or repeat the schedule. Shifts outside the salon hours are flagged as warnings.</p>
      </div>
      <div class="card">
        <div class="card-head"><h3>Time off</h3><button class="btn btn-ghost btn-sm" type="button" id="addTimeOff">+ Request time off</button></div>
        <div id="timeOffList" class="small muted">Loading…</div>
      </div>`;
  }

  $('#view').innerHTML = `<div id="rotaHost">${tabsHtml}${bodyHtml}</div>`;
  on($('#rotaHost'), 'click', '[data-rota-tab]', (e, btn) => {
    state.rotaTab = btn.dataset.rotaTab;
    rota();
  });

  if (tab === 'team') {
    on($('#rotaHost'), 'click', '[data-team-open]', (e, card) => {
      staffModal(state.staff.find((m) => m.id === card.dataset.teamOpen));
    });
    on($('#rotaHost'), 'keydown', '[data-team-open]', (e, card) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        staffModal(state.staff.find((m) => m.id === card.dataset.teamOpen));
      }
    });
    return;
  }

  on($('#rotaHost'), 'click', '[data-rota-cell]', (e, cell) => {
    const member = data.grid.find((m) => m.id === cell.dataset.staff);
    if (!member) return;
    const date = cell.dataset.date;
    const shifts = member.shifts
      .filter((s) => s.work_date === date)
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
    const off = member.timeOff.find((o) => o.start_date <= date && o.end_date >= date);
    openRotaPopover(cell, member, date, shifts, off, isClosed(date));
  });
  $('#addTimeOff').addEventListener('click', () => timeOffModal());
  loadTimeOff();
}

async function loadTimeOff() {
  try {
    const { timeOff } = await api('/api/admin/timeoff');
    $('#timeOffList').innerHTML = timeOff.length
      ? `<table><thead><tr><th>Team</th><th>From</th><th>To</th><th>Type</th><th>Status</th><th></th></tr></thead><tbody>${timeOff.map((t) => `
        <tr><td>${escapeHtml(t.staff_name)}</td><td>${t.start_date}</td><td>${t.end_date}</td><td>${t.type}</td>
        <td>${statusBadge(t.status)}</td>
        <td class="num">${t.status === 'pending' ? `<button class="btn btn-ghost btn-xs" data-approve="${t.id}">Approve</button>` : ''}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No time off booked.</div>';
    on($('#timeOffList'), 'click', '[data-approve]', async (e, btn) => {
      await api(`/api/admin/timeoff/${btn.dataset.approve}`, { method: 'PATCH', body: { status: 'approved' } });
      toast('Approved');
      loadTimeOff();
    });
  } catch { /* ignore */ }
}

function shiftModal(shift, staffId, date) {
  const s = shift || { start_time: '09:00', end_time: '17:00', break_min: 30, notes: '' };
  const modal = openModal({
    title: shift ? 'Edit shift' : `Add shift · ${shortDate(date)}`,
    body: html`
      <div class="form-grid">
        <div class="field"><label>Start</label><input name="start" type="time" value="${s.start_time}"></div>
        <div class="field"><label>End</label><input name="end" type="time" value="${s.end_time}"></div>
        <div class="field"><label>Break (min)</label><input name="breakMin" type="number" min="0" value="${s.break_min}"></div>
        <div class="field full"><label>Notes</label><input name="notes" value="${s.notes}"></div>
      </div>`,
    footer: `
      ${shift ? '<button class="btn btn-danger" type="button" id="deleteShift">Delete</button>' : ''}
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveShift">Save shift</button>`,
  });

  modal.querySelector('#saveShift').addEventListener('click', async () => {
    const v = formValues(modal);
    try {
      if (shift) await api(`/api/admin/rota/${shift.id}`, { method: 'PATCH', body: { start: v.start, end: v.end, breakMin: Number(v.breakMin), notes: v.notes } });
      else await api('/api/admin/rota', { method: 'POST', body: { staffId, date, start: v.start, end: v.end, breakMin: Number(v.breakMin), notes: v.notes } });
      toast('Shift saved');
      closeModal();
      rota();
    } catch (err) { toast(err.message, 'bad'); }
  });

  const del = modal.querySelector('#deleteShift');
  if (del) del.addEventListener('click', async () => {
    if (!confirm('Delete this shift?')) return;
    try {
      const res = await api(`/api/admin/rota/${shift.id}`, { method: 'DELETE' });
      toast(res.warnings || 'Shift deleted', res.warnings ? 'bad' : 'ok');
      closeModal();
      rota();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function timeOffModal(staffId, date) {
  const startDate = date || todayStr();
  const options = state.staff.filter((m) => m.active);
  const modal = openModal({
    title: 'Request time off',
    body: html`
      <div class="form-grid">
        <div class="field full"><label>Team member</label>
          <select name="staffId">${options.map((m) => `<option value="${m.id}" ${m.id === staffId ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}</select></div>
        <div class="field"><label>From</label><input name="startDate" type="date" value="${startDate}"></div>
        <div class="field"><label>To</label><input name="endDate" type="date" value="${startDate}"></div>
        <div class="field"><label>Type</label>
          <select name="type"><option value="holiday">Holiday</option><option value="sick">Sick</option><option value="training">Training</option><option value="unpaid">Unpaid</option></select></div>
        <div class="field full"><label>Reason</label><input name="reason"></div>
      </div>`,
    footer: `<button class="btn btn-ghost" type="button" data-close="1">Cancel</button><button class="btn" type="button" id="saveTimeOff">Save</button>`,
  });
  modal.querySelector('#saveTimeOff').addEventListener('click', async () => {
    const v = formValues(modal);
    try {
      const res = await api('/api/admin/timeoff', { method: 'POST', body: v });
      toast(res.clashingShifts?.length
        ? `${res.clashingShifts.length} shift${res.clashingShifts.length === 1 ? '' : 's'} clash with this leave`
        : 'Time off saved', res.clashingShifts?.length ? 'bad' : 'ok');
      closeModal();
      rota();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function recurringModal(staffId, date, shift) {
  const member = state.staff.find((m) => m.id === staffId);
  const base = shift || { start_time: '09:00', end_time: '17:00', break_min: 30 };
  const jsDay = weekdayIndex(date);
  const modal = openModal({
    title: 'New schedule',
    body: html`
      <p class="small muted" style="margin:0 0 .8rem">Repeat a weekly shift for ${escapeHtml(member?.name || 'this team member')}, starting the week of ${dmy(weekStartStr(date))}.</p>
      <div class="form-grid">
        <div class="field full"><label>Days</label>
          <div class="rota-days">
            ${ROTA_DAYS.map((day, i) => `<label class="check"><input type="checkbox" data-rec-day="${(i + 1) % 7}" ${jsDay === (i + 1) % 7 ? 'checked' : ''}> ${day.slice(0, 3)}</label>`).join('')}
          </div>
        </div>
        <div class="field"><label>Start</label><input name="start" type="time" value="${base.start_time}"></div>
        <div class="field"><label>End</label><input name="end" type="time" value="${base.end_time}"></div>
        <div class="field"><label>Break (min)</label><input name="breakMin" type="number" min="0" value="${base.break_min}"></div>
        <div class="field"><label>Repeat for</label>
          <select name="weeks">
            <option value="4">4 weeks</option>
            <option value="8">8 weeks</option>
            <option value="12">12 weeks</option>
            <option value="26">26 weeks</option>
          </select>
        </div>
        <div class="field full"><label>Notes</label><input name="notes" value="Recurring schedule"></div>
      </div>`,
    footer: `<button class="btn btn-ghost" type="button" data-close="1">Cancel</button><button class="btn" type="button" id="saveRecurring">Create schedule</button>`,
  });

  modal.querySelector('#saveRecurring').addEventListener('click', async () => {
    const v = formValues(modal);
    const weekdays = [...modal.querySelectorAll('[data-rec-day]')]
      .filter((box) => box.checked)
      .map((box) => Number(box.dataset.recDay));
    if (!weekdays.length) { toast('Choose at least one day', 'bad'); return; }
    const btn = modal.querySelector('#saveRecurring');
    btn.disabled = true;
    btn.textContent = 'Creating…';
    try {
      const res = await api('/api/admin/rota/recurring', {
        method: 'POST',
        body: {
          staffId, startDate: date, start: v.start, end: v.end,
          breakMin: Number(v.breakMin), weeks: Number(v.weeks), weekdays, notes: v.notes,
        },
      });
      toast(`Created ${res.created} shifts${res.skipped ? ` (${res.skipped} skipped)` : ''}`);
      closeModal();
      rota();
    } catch (err) {
      toast(err.message, 'bad');
      btn.disabled = false;
      btn.textContent = 'Create schedule';
    }
  });
}

/* ══ website ════════════════════════════════════════════════════════════ */

async function website() {
  const [site, offersRes, reviewsRes] = await Promise.all([
    api('/api/admin/site'), api('/api/admin/offers'), api('/api/admin/reviews'),
  ]);
  state.site = site;
  setHeader('Website', 'Content, notice bar, socials, reviews and offers', '<a class="btn btn-ghost btn-sm" href="/" target="_blank">View site ↗</a>');

  const c = site.content;
  const fields = [
    ['hero_kicker', 'Hero kicker'], ['hero_title', 'Hero headline (use <em> for italic)'],
    ['hero_sub', 'Hero paragraph'], ['about_title', 'About heading'], ['about_body', 'About paragraph'],
    ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email'],
    ['booking_policy', 'Booking policy'], ['footer_note', 'Footer note'],
  ];
  const socialFields = [
    ['instagram', 'Instagram handle or URL'], ['facebook', 'Facebook page or URL'],
    ['tiktok', 'TikTok handle or URL'], ['google', 'Google Business URL'],
    ['youtube', 'YouTube handle or URL'], ['whatsapp', 'WhatsApp number (digits)'],
  ];
  const n = site.notice;

  $('#view').innerHTML = html`
    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3>Site content</h3></div>
        <div class="form-grid">
          ${fields.map(([key, label]) => html`
            <div class="field ${key.includes('body') || key.includes('policy') || key.includes('sub') ? 'full' : ''}">
              <label>${label}</label>
              ${key.includes('body') || key.includes('policy')
                ? html`<textarea name="${key}" rows="3">${c[key] || ''}</textarea>`
                : html`<input name="${key}" value="${c[key] || ''}">`}
            </div>`)}
        </div>
        <button class="btn" style="margin-top:1rem" id="saveSite">Save content</button>
      </div>

      <div class="card">
        <div class="card-head"><h3>Opening hours</h3></div>
        <div id="hoursForm"></div>
        <button class="btn" style="margin-top:1rem" id="saveHours">Save hours</button>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3>Notice bar</h3><span class="hint">top of the website</span></div>
        <div class="form-grid">
          <div class="field"><label>Show the bar</label>
            <label class="check"><input type="checkbox" id="noticeActive" ${n.active ? 'checked' : ''}> Visible to visitors</label>
          </div>
          <div class="field"><label>Tone</label>
            <select id="noticeTone">
              <option value="gold" ${n.tone === 'gold' ? 'selected' : ''}>Gold</option>
              <option value="plum" ${n.tone === 'plum' ? 'selected' : ''}>Plum</option>
            </select>
          </div>
          <div class="field full"><label>Message</label><input id="noticeText" value="${n.text}"></div>
          <div class="field"><label>Link</label><input id="noticeLink" value="${n.link}" placeholder="#offers"></div>
          <div class="field"><label>Link label</label><input id="noticeLinkText" value="${n.linkText}" placeholder="See offers"></div>
        </div>
        <button class="btn" style="margin-top:1rem" id="saveNotice">Save notice</button>
      </div>

      <div class="card">
        <div class="card-head"><h3>Social media</h3><span class="hint">empty fields are hidden</span></div>
        <div class="form-grid">
          ${socialFields.map(([key, label]) => html`
            <div class="field"><label>${label}</label><input name="${key}" value="${c[key] || ''}"></div>`)}
        </div>
        <button class="btn" style="margin-top:1rem" id="saveSocials">Save social links</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>Google reviews</h3>
        <div class="row-end">
          <button class="btn btn-ghost btn-sm" id="syncReviews">Sync from Google</button>
          <button class="btn btn-sm" id="addReview">+ Add review</button>
        </div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Author</th><th>Rating</th><th>Review</th><th>Date</th><th>Shown</th><th></th></tr></thead>
        <tbody>${reviewsRes.reviews.map((r) => `
          <tr>
            <td><b>${escapeHtml(r.author)}</b><br><span class="small muted">${escapeHtml(r.source)}</span></td>
            <td class="stars-cell">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</td>
            <td class="small" style="max-width:380px">${escapeHtml(r.body)}</td>
            <td class="small">${r.reviewed_at || '—'}</td>
            <td>${r.featured ? '<span class="badge badge-completed">Yes</span>' : '<span class="badge badge-cancelled">Hidden</span>'}</td>
            <td class="num" style="white-space:nowrap">
              <button class="btn btn-ghost btn-xs" data-review="${r.id}">Edit</button>
              <button class="btn btn-ghost btn-xs" data-del-review="${r.id}">Delete</button>
            </td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty">No reviews yet.</td></tr>'}</tbody>
      </table></div>
      <p class="small muted" style="margin:.8rem 0 0">${reviewsRes.configured
        ? 'Google Places is configured — sync pulls the latest reviews.'
        : 'Curated reviews are used until you add GOOGLE_PLACES_API_KEY and a Google place ID in Settings.'}</p>
    </div>

    <div class="card">
      <div class="card-head"><h3>Offers &amp; promotions</h3><button class="btn btn-sm" id="addOffer">+ New offer</button></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Offer</th><th>Type</th><th>Code</th><th>Runs</th><th>Status</th><th></th></tr></thead>
        <tbody>${offersRes.offers.map((o) => `
          <tr>
            <td><b>${o.emoji} ${escapeHtml(o.title)}</b><br><span class="small muted">${escapeHtml(o.description)}</span></td>
            <td>${o.kind === 'percent' ? `${o.value}% off` : `${moneyShort(o.value * 100)} off`}</td>
            <td class="mono">${escapeHtml(o.code || '—')}</td>
            <td class="small">${o.starts_on || '—'} → ${o.ends_on || '—'}</td>
            <td>${o.active ? '<span class="badge badge-completed">Live</span>' : '<span class="badge badge-cancelled">Paused</span>'}</td>
            <td class="num"><button class="btn btn-ghost btn-xs" data-offer="${o.id}">Edit</button></td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty">No offers yet.</td></tr>'}</tbody>
      </table></div>
    </div>`;

  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  $('#hoursForm').innerHTML = site.hours
    .slice().sort((a, b) => (a.weekday === 0 ? 7 : a.weekday) - (b.weekday === 0 ? 7 : b.weekday))
    .map((h) => `
      <div class="row" style="margin-bottom:.4rem">
        <span style="width:92px" class="small">${days[h.weekday]}</span>
        <input type="time" name="open_${h.weekday}" value="${h.open_time || '09:00'}" ${h.closed ? 'disabled' : ''} style="border:1px solid var(--line);border-radius:8px;padding:.3rem">
        <input type="time" name="close_${h.weekday}" value="${h.close_time || '17:00'}" ${h.closed ? 'disabled' : ''} style="border:1px solid var(--line);border-radius:8px;padding:.3rem">
        <label class="check"><input type="checkbox" name="closed_${h.weekday}" ${h.closed ? 'checked' : ''}> Closed</label>
      </div>`).join('');

  $('#saveSite').addEventListener('click', async () => {
    const content = {};
    for (const [key] of fields) content[key] = $(`[name="${key}"]`, $('#view')).value;
    try {
      await api('/api/admin/site', { method: 'PATCH', body: { content } });
      toast('Website updated');
    } catch (err) { toast(err.message, 'bad'); }
  });

  $('#saveSocials').addEventListener('click', async () => {
    const content = {};
    for (const [key] of socialFields) content[key] = $(`[name="${key}"]`, $('#view')).value;
    try {
      await api('/api/admin/site', { method: 'PATCH', body: { content } });
      toast('Social links updated');
    } catch (err) { toast(err.message, 'bad'); }
  });

  $('#saveNotice').addEventListener('click', async () => {
    try {
      await api('/api/admin/notice', {
        method: 'PATCH',
        body: {
          active: $('#noticeActive').checked,
          tone: $('#noticeTone').value,
          text: $('#noticeText').value,
          link: $('#noticeLink').value,
          linkText: $('#noticeLinkText').value,
        },
      });
      toast('Notice bar updated');
    } catch (err) { toast(err.message, 'bad'); }
  });

  $('#saveHours').addEventListener('click', async () => {
    const hours = site.hours.map((h) => ({
      weekday: h.weekday,
      closed: $(`[name="closed_${h.weekday}"]`, $('#view')).checked,
      open: $(`[name="open_${h.weekday}"]`, $('#view')).value,
      close: $(`[name="close_${h.weekday}"]`, $('#view')).value,
    }));
    try {
      await api('/api/admin/hours', { method: 'PATCH', body: { hours } });
      toast('Hours updated');
      website();
    } catch (err) { toast(err.message, 'bad'); }
  });

  $('#addOffer').addEventListener('click', () => offerModal(null, offersRes.offers));
  on($('#view'), 'click', '[data-offer]', (e, btn) => offerModal(offersRes.offers.find((o) => o.id === btn.dataset.offer), offersRes.offers));

  $('#addReview').addEventListener('click', () => reviewModal(null));
  on($('#view'), 'click', '[data-review]', (e, btn) => reviewModal(reviewsRes.reviews.find((r) => r.id === btn.dataset.review)));
  on($('#view'), 'click', '[data-del-review]', async (e, btn) => {
    if (!confirm('Delete this review?')) return;
    try {
      await api(`/api/admin/reviews/${btn.dataset.delReview}`, { method: 'DELETE' });
      toast('Review deleted');
      website();
    } catch (err) { toast(err.message, 'bad'); }
  });
  $('#syncReviews').addEventListener('click', async () => {
    try {
      const r = await api('/api/admin/reviews/sync', { method: 'POST' });
      toast(r.configured ? `Synced ${r.synced} new review${r.synced === 1 ? '' : 's'}` : r.message);
      if (r.configured) website();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function reviewModal(review) {
  const r = review || { author: '', rating: 5, body: '', source: 'google', reviewed_at: todayStr(), featured: 1 };
  const modal = openModal({
    title: review ? 'Edit review' : 'Add review',
    body: html`
      <div class="form-grid">
        <div class="field"><label>Author</label><input name="author" value="${r.author}"></div>
        <div class="field"><label>Rating</label>
          <select name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${r.rating === n ? 'selected' : ''}>${n} star${n === 1 ? '' : 's'}</option>`).join('')}</select>
        </div>
        <div class="field full"><label>Review</label><textarea name="body" rows="4">${r.body}</textarea></div>
        <div class="field"><label>Date</label><input name="reviewedAt" type="date" value="${r.reviewed_at || ''}"></div>
        <div class="field"><label>Source</label><input name="source" value="${r.source}"></div>
        <div class="field full"><label class="check"><input type="checkbox" name="featured" ${r.featured ? 'checked' : ''}> Show on the website</label></div>
      </div>`,
    footer: `<button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveReview">Save review</button>`,
  });
  modal.querySelector('#saveReview').addEventListener('click', async () => {
    const v = formValues(modal);
    const payload = {
      author: v.author, rating: Number(v.rating), body: v.body,
      source: v.source, reviewedAt: v.reviewedAt || null, featured: v.featured,
    };
    try {
      if (review) await api(`/api/admin/reviews/${review.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/reviews', { method: 'POST', body: payload });
      toast('Review saved');
      closeModal();
      website();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function offerModal(offer, all) {
  const o = offer || { title: '', description: '', kind: 'percent', value: 10, code: '', starts_on: todayStr(), ends_on: addDaysStr(todayStr(), 30), emoji: '✨', active: 1, serviceIds: [] };
  const modal = openModal({
    title: offer ? 'Edit offer' : 'New offer',
    body: html`
      <div class="form-grid">
        <div class="field full"><label>Title</label><input name="title" value="${o.title}"></div>
        <div class="field full"><label>Description</label><textarea name="description" rows="2">${o.description}</textarea></div>
        <div class="field"><label>Type</label>
          <select name="kind">
            <option value="percent" ${o.kind === 'percent' ? 'selected' : ''}>Percent off</option>
            <option value="amount" ${o.kind === 'amount' ? 'selected' : ''}>Amount off (£)</option>
            <option value="freebie" ${o.kind === 'freebie' ? 'selected' : ''}>Freebie</option>
          </select></div>
        <div class="field"><label>Value</label><input name="value" type="number" step="0.01" value="${o.value}"></div>
        <div class="field"><label>Promo code</label><input name="code" value="${o.code}"></div>
        <div class="field"><label>Emoji</label><input name="emoji" value="${o.emoji}"></div>
        <div class="field"><label>Starts</label><input name="startsOn" type="date" value="${o.starts_on || ''}"></div>
        <div class="field"><label>Ends</label><input name="endsOn" type="date" value="${o.ends_on || ''}"></div>
        <div class="field full"><label class="check"><input type="checkbox" name="active" ${o.active ? 'checked' : ''}> Live on the website</label></div>
      </div>`,
    footer: `${offer ? '<button class="btn btn-danger" type="button" id="deleteOffer">Delete</button>' : ''}
      <button class="btn btn-ghost" type="button" data-close="1">Cancel</button>
      <button class="btn" type="button" id="saveOffer">Save offer</button>`,
  });

  modal.querySelector('#saveOffer').addEventListener('click', async () => {
    const v = formValues(modal);
    const payload = {
      title: v.title, description: v.description, kind: v.kind, value: Number(v.value),
      code: v.code, emoji: v.emoji, startsOn: v.startsOn || null, endsOn: v.endsOn || null, active: v.active,
    };
    try {
      if (offer) await api(`/api/admin/offers/${offer.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/offers', { method: 'POST', body: payload });
      toast('Offer saved');
      closeModal();
      website();
    } catch (err) { toast(err.message, 'bad'); }
  });

  const del = modal.querySelector('#deleteOffer');
  if (del) del.addEventListener('click', async () => {
    if (!confirm('Delete this offer?')) return;
    await api(`/api/admin/offers/${offer.id}`, { method: 'DELETE' });
    toast('Offer deleted');
    closeModal();
    website();
  });
}

/* ══ messages ═══════════════════════════════════════════════════════════ */

async function messages() {
  const [res, tplRes, segRes, offersRes] = await Promise.all([
    api('/api/admin/notifications?limit=150'),
    api('/api/admin/templates'),
    api('/api/admin/segments'),
    api('/api/admin/offers'),
  ]);
  setHeader('Messages', `WhatsApp outbox · ${res.mode === 'api' ? 'Cloud API' : 'click-to-send'}`);

  $('#view').innerHTML = html`
    <div class="card">
      <div class="tabs" id="msgTabs">
        <button class="tab" data-tab="outbox" aria-selected="true">Outbox</button>
        <button class="tab" data-tab="templates" aria-selected="false">Templates</button>
        <button class="tab" data-tab="broadcast" aria-selected="false">Broadcast</button>
      </div>
      <div id="msgPanel"></div>
    </div>`;

  const panels = {
    outbox: () => html`
      <div class="row" style="margin-bottom:.8rem">
        <select id="msgStatus" style="border:1px solid var(--line);border-radius:9px;padding:.4rem .6rem">
          <option value="">All messages</option><option value="queued">Queued</option><option value="sent">Sent</option><option value="failed">Failed</option>
        </select>
        <span class="small muted">${res.configured ? 'Cloud API credentials detected.' : 'No API credentials — messages open as WhatsApp links.'}</span>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>When</th><th>To</th><th>Message</th><th>Status</th><th></th></tr></thead>
        <tbody>${res.notifications.map((n) => `
          <tr>
            <td class="small">${new Date(n.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
            <td class="small"><b>${escapeHtml(n.first_name || '')} ${escapeHtml(n.last_name || '')}</b><br>${n.to_phone}</td>
            <td class="small" style="max-width:420px">${escapeHtml(n.body.slice(0, 150))}${n.body.length > 150 ? '…' : ''}<br>
              <span class="muted">${titleCase(n.template_key)}${n.reference ? ` · ${n.reference}` : ''}</span>
              ${n.last_error ? `<br><span style="color:var(--bad)">${escapeHtml(n.last_error)}</span>` : ''}</td>
            <td>${statusBadge(n.status)}</td>
            <td class="num">
              ${n.channel === 'internal' ? '' : `
                ${n.wa_link ? `<a class="btn btn-ghost btn-xs" href="${n.wa_link}" target="_blank" rel="noopener">WhatsApp ↗</a>` : ''}
                ${n.status !== 'sent' ? `<button class="btn btn-ghost btn-xs" data-mark="${n.id}">Mark sent</button>` : ''}
                ${n.status === 'failed' ? `<button class="btn btn-ghost btn-xs" data-retry="${n.id}">Retry</button>` : ''}`}
            </td>
          </tr>`).join('') || '<tr><td colspan="5" class="empty">Outbox is empty.</td></tr>'}</tbody>
      </table></div>`,

    templates: () => html`
      <p class="small muted" style="margin-top:0">Placeholders: {{first_name}}, {{service_list}}, {{date}}, {{time}}, {{staff_name}}, {{reference}}, {{salon_name}}, {{booking_url}}, {{offer_title}}. Unknown placeholders are left visible so typos are obvious.</p>
      ${tplRes.templates.map((t) => html`
        <div class="card" style="margin-bottom:.8rem;background:#fbf7f2">
          <div class="card-head"><h3>${t.name}</h3><span class="small muted mono">${t.key}</span></div>
          <textarea rows="3" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:.6rem" data-tpl="${t.key}">${t.body}</textarea>
          <button class="btn btn-sm" style="margin-top:.5rem" data-save-tpl="${t.key}">Save template</button>
        </div>`) }`,

    broadcast: () => html`
      <div class="form-grid">
        <div class="field"><label>Offer</label>
          <select name="offerId"><option value="">No specific offer</option>${offersRes.offers.map((o) => `<option value="${o.id}">${escapeHtml(o.title)}</option>`).join('')}</select></div>
        <div class="field"><label>Audience</label>
          <select name="segment">${segRes.map((s) => `<option value="${s.key}">${titleCase(s.key)} — ${s.size} clients</option>`).join('')}</select></div>
      </div>
      <p class="small muted">Only clients with WhatsApp and marketing consent are included. Messages queue in the outbox — nothing is sent until you release them.</p>
      <button class="btn" id="sendBroadcast">Queue broadcast</button>`,
  };

  const renderPanel = (tab) => {
    $('#msgPanel').innerHTML = panels[tab]();
    if (tab === 'outbox') {
      $('#msgStatus').addEventListener('change', async (e) => {
        const qs = e.target.value ? `?status=${e.target.value}` : '';
        const r = await api(`/api/admin/notifications${qs}`);
        res.notifications = r.notifications;
        renderPanel('outbox');
      });
      on($('#msgPanel'), 'click', '[data-mark]', async (e, btn) => {
        await api(`/api/admin/notifications/${btn.dataset.mark}/mark-sent`, { method: 'POST' });
        toast('Marked sent');
        messages();
      });
      on($('#msgPanel'), 'click', '[data-retry]', async (e, btn) => {
        await api(`/api/admin/notifications/${btn.dataset.retry}/retry`, { method: 'POST' });
        toast('Requeued');
        messages();
      });
    }
    if (tab === 'templates') {
      on($('#msgPanel'), 'click', '[data-save-tpl]', async (e, btn) => {
        const key = btn.dataset.saveTpl;
        const body = $(`[data-tpl="${key}"]`, $('#msgPanel')).value;
        await api(`/api/admin/templates/${key}`, { method: 'PUT', body: { body } });
        toast('Template saved');
      });
    }
    if (tab === 'broadcast') {
      $('#sendBroadcast').addEventListener('click', async () => {
        const offerId = $('[name="offerId"]', $('#msgPanel')).value || null;
        const segment = $('[name="segment"]', $('#msgPanel')).value;
        try {
          const r = await api('/api/admin/broadcast', { method: 'POST', body: { offerId, segment } });
          toast(`Queued ${r.queued} messages`);
          refreshMessageCount();
        } catch (err) { toast(err.message, 'bad'); }
      });
    }
  };

  renderPanel('outbox');
  on($('#msgTabs'), 'click', '.tab', (e, btn) => {
    $$('#msgTabs .tab').forEach((t) => t.setAttribute('aria-selected', String(t === btn)));
    renderPanel(btn.dataset.tab);
  });
}

/* ══ reports ════════════════════════════════════════════════════════════ */

async function reports() {
  const from = addDaysStr(todayStr(), -29);
  const to = todayStr();
  const data = await api(`/api/admin/reports?from=${from}&to=${to}`);
  setHeader('Reports', `${from} → ${to}`, '<button class="btn btn-ghost btn-sm" id="exportAppts">Export appointments</button>');
  $('#exportAppts').addEventListener('click', () => { window.location.href = `/api/admin/appointments/export.csv?from=${from}&to=${to}`; });

  const maxDay = Math.max(1, ...data.byDay.map((d) => d.revenuePence));
  $('#view').innerHTML = html`
    <div class="grid grid-4">
      <div class="kpi"><span>Revenue</span><b>${money(data.totals.revenuePence)}</b><small>${data.totals.completed} completed</small></div>
      <div class="kpi"><span>Average ticket</span><b>${money(data.totals.averagePence)}</b><small>per completed visit</small></div>
      <div class="kpi"><span>Utilisation</span><b>${data.totals.utilisation}%</b><small>of rostered time</small></div>
      <div class="kpi"><span>Lost</span><b>${data.totals.noShows + data.totals.cancelled}</b><small>${data.totals.noShows} no-show · ${data.totals.cancelled} cancelled</small></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Daily revenue</h3><span class="hint">last 30 days</span></div>
      <div class="bar-chart">
        ${data.byDay.map((d) => `<div style="height:${Math.max(2, Math.round((d.revenuePence / maxDay) * 100))}%" title="${d.date}: ${money(d.revenuePence)}"><span>${d.date.slice(8)}</span></div>`).join('')}
      </div>
      <div style="height:1.4rem"></div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3>By stylist</h3></div>
        <table><thead><tr><th>Team</th><th class="num">Visits</th><th class="num">Revenue</th></tr></thead>
          <tbody>${data.byStaff.map((s) => `<tr><td>${escapeHtml(s.name)}</td><td class="num">${s.visits}</td><td class="num">${money(s.revenue)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">No data</td></tr>'}</tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-head"><h3>Top services</h3></div>
        <table><thead><tr><th>Service</th><th class="num">Booked</th><th class="num">Revenue</th></tr></thead>
          <tbody>${data.byService.map((s) => `<tr><td>${escapeHtml(s.name)}</td><td class="num">${s.count}</td><td class="num">${money(s.revenue)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">No data</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Top clients</h3></div>
      <table><thead><tr><th>Client</th><th class="num">Visits</th><th class="num">Spend</th></tr></thead>
        <tbody>${data.topClients.map((c) => `<tr><td>${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}</td><td class="num">${c.visits}</td><td class="num">${money(c.spend)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">No data</td></tr>'}</tbody>
      </table>
    </div>`;
}

/* ══ settings ═══════════════════════════════════════════════════════════ */

async function settings() {
  const res = await api('/api/admin/settings');
  setHeader('Settings', 'Salon preferences', '');
  const s = res.settings;
  const groups = [
    ['Salon', [
      ['salon.name', 'Salon name'], ['salon.timezone', 'Timezone'], ['salon.currency', 'Currency'],
      ['salon.country_code', 'WhatsApp country code'],
    ]],
    ['Booking rules', [
      ['booking.slot_step_minutes', 'Slot step (minutes)'], ['booking.min_notice_minutes', 'Minimum notice (minutes)'],
      ['booking.horizon_days', 'Booking horizon (days)'], ['booking.cancellation_notice_hours', 'Cancellation notice (hours)'],
      ['booking.max_services', 'Max services per booking'],
    ]],
    ['WhatsApp', [
      ['whatsapp.mode', 'Mode (link or api)'], ['whatsapp.reminder_hours', 'Reminder lead time (hours)'],
      ['whatsapp.sender_name', 'Sender name'],
    ]],
    ['Loyalty, reviews & packages', [
      ['loyalty.points_per_pound', 'Points per £1'],
      ['packages.enabled', 'Packages online (1/0)'],
      ['reviews.headline', 'Reviews heading'],
      ['reviews.google_url', 'Google reviews link'],
      ['reviews.google_place_id', 'Google place ID'],
      ['reviews.min_rating', 'Minimum rating shown'],
    ]],
    ['Birthday treats', [
      ['birthday.enabled', 'Enabled (1/0)'],
      ['birthday.discount_pct', 'Discount (%)'],
      ['birthday.window_days', 'Days either side'],
    ]],
  ];

  $('#view').innerHTML = html`
    <div class="card" style="border-left:4px solid ${res.whatsappConfigured ? 'var(--ok)' : 'var(--warn)'}">
      <b>WhatsApp: ${res.whatsappMode === 'api' ? 'Cloud API connected' : 'click-to-send links'}</b>
      <p class="small muted" style="margin:.3rem 0 0">
        ${res.whatsappConfigured
          ? 'Credentials detected. Messages send automatically from the outbox.'
          : 'Add WHATSAPP_TOKEN and WHATSAPP_PHONE_ID to .env to send automatically. Until then the outbox opens wa.me links.'}
      </p>
    </div>

    ${groups.map(([title, items]) => html`
      <div class="card">
        <div class="card-head"><h3>${title}</h3></div>
        <div class="form-grid">
          ${items.map(([key, label]) => html`
            <div class="field"><label>${label}</label>
              <input name="${key}" value="${s[key] ?? ''}" ${['booking.auto_confirm'].includes(key) ? '' : ''}>
            </div>`)}
        </div>
      </div>`)}

    <div class="row">
      <button class="btn" id="saveSettings">Save settings</button>
      <span class="small muted">Only the owner can change settings.</span>
    </div>

    <div class="card">
      <div class="card-head"><h3>Recent activity</h3></div>
      <div id="auditList" class="small muted">Loading…</div>
    </div>`;

  $('#saveSettings').addEventListener('click', async () => {
    const body = {};
    for (const [, items] of groups) for (const [key] of items) body[key] = $(`[name="${key}"]`, $('#view')).value;
    try {
      await api('/api/admin/settings', { method: 'PATCH', body });
      toast('Settings saved');
    } catch (err) { toast(err.message, 'bad'); }
  });

  try {
    const { entries } = await api('/api/admin/audit?limit=25');
    $('#auditList').innerHTML = entries.map((a) => `
      <div class="conflict"><code>${a.action}</code><span><b>${escapeHtml(a.actor_name)}</b> · ${a.entity}${a.detail ? ` · ${escapeHtml(a.detail)}` : ''}<br>
        <span class="muted">${new Date(a.created_at).toLocaleString('en-GB')}</span></span></div>`).join('') || 'No activity yet.';
  } catch {
    $('#auditList').textContent = 'Audit log unavailable.';
  }
}

/* ══ Treatwell Integration ═════════════════════════════════════════════════════════ */

async function treatwell() {
  const res = await api('/api/admin/treatwell/status');
  setHeader('Treatwell Connect', 'Customer & booking imports from Treatwell', `
    <div style="display:flex;gap:.5rem;align-items:center">
      <label class="check"><input type="checkbox" id="twEnabled" ${res.enabled ? 'checked' : ''}> Enable integration</label>
      <button class="btn btn-sm" id="saveTwSettings">Save</button>
    </div>`);

  // Import history
  const importsHtml = res.imports.map((imp) => `
    <tr>
      <td>${shortDate(imp.created_at)}</td>
      <td>${imp.type}</td>
      <td>${imp.source}</td>
      <td>${imp.rows_total}</td>
      <td>${imp.rows_created}</td>
      <td>${imp.rows_updated}</td>
      <td>${imp.rows_skipped}</td>
      <td><span class="badge badge-${imp.status}">${imp.status}</span></td>
    </tr>`).join('');

  // Mappings
  const { mappings } = await api('/api/admin/treatwell/mappings');
  const pendingMappings = mappings.filter(m => m.status === 'pending');
  const confirmedMappings = mappings.filter(m => m.status === 'confirmed');
  const rejectedMappings = mappings.filter(m => m.status === 'rejected');

  const renderMappings = (list, showActions = true) => list.map((m) => `
    <tr>
      <td>${escapeHtml(m.first_name)} ${escapeHtml(m.last_name)}</td>
      <td>${escapeHtml(m.phone)}</td>
      <td>${escapeHtml(m.email || '')}</td>
      <td>${escapeHtml(m.treatwell_customer_id || '')}</td>
      <td>${escapeHtml(m.treatwell_email || '')}</td>
      <td>${Math.round(m.confidence * 100)}%</td>
      <td><span class="badge badge-${m.status}">${m.status}</span></td>
      ${showActions ? `
      <td>
        <button class="btn btn-ghost btn-sm" data-confirm="${m.id}">Confirm</button>
        <button class="btn btn-ghost btn-sm" data-reject="${m.id}">Reject</button>
      </td>` : ''}
    </tr>`).join('');

  $('#view').innerHTML = html`
    <div class="card" style="border-left:4px solid ${res.enabled ? 'var(--ok)' : 'var(--warn)'}">
      <b>Status: ${res.enabled ? 'Connected' : 'Not configured'}</b>
      <p class="small muted" style="margin:.3rem 0 0">
        ${res.lastSync ? `Last sync: ${longDate(res.lastSync)}` : 'No sync yet.'}
        ${res.apiUrl ? ` · API: ${res.apiUrl}` : ''}
      </p>
    </div>

    <div class="card">
      <div class="card-head"><h3>Import Customers</h3></div>
      <p class="small muted">Paste Treatwell customer export CSV (headers: first_name,last_name,email,phone,date_of_birth,address,notes)</p>
      <div class="field full"><textarea id="twCustomerCsv" rows="8" placeholder="first_name,last_name,email,phone,date_of_birth,address,notes&#10;John,Doe,john@example.com,07700900123,1990-01-15,123 Street,..."></textarea></div>
      <button class="btn" id="importCustomers">Import Customers</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>Import Bookings</h3></div>
      <p class="small muted">Paste Treatwell booking export CSV (headers: customer_email,customer_phone,service_name,staff_name,start_date,start_time,duration_minutes,status,notes)</p>
      <div class="field full"><textarea id="twBookingCsv" rows="8" placeholder="customer_email,customer_phone,service_name,staff_name,start_date,start_time,duration_minutes,status,notes&#10;john@example.com,,Cut & Finish,Anya Petrova,2026-01-20,10:00,45,confirmed,"></textarea></div>
      <button class="btn" id="importBookings">Import Bookings</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>Import History</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Type</th><th>Source</th><th>Total</th><th>Created</th><th>Updated</th><th>Skipped</th><th>Status</th></tr></thead>
          <tbody>${importsHtml || '<tr><td colspan="8" class="empty">No imports yet</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Customer Mappings (${pendingMappings.length} pending)</h3></div>
      <p class="small muted">Review potential duplicates. Confirm = link to existing client. Reject = create new client on next import.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Local Client</th><th>Phone</th><th>Email</th><th>Treatwell ID</th><th>Treatwell Email</th><th>Confidence</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="pendingMappings">${renderMappings(pendingMappings) || '<tr><td colspan="8" class="empty">No pending mappings</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <details>
      <summary>Confirmed mappings (${confirmedMappings.length})</summary>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Local Client</th><th>Phone</th><th>Email</th><th>Treatwell ID</th><th>Treatwell Email</th><th>Confidence</th><th>Status</th></tr></thead>
          <tbody>${renderMappings(confirmedMappings, false) || '<tr><td colspan="7" class="empty">None</td></tr>'}</tbody>
        </table>
      </div>
    </details>

    <details>
      <summary>Rejected mappings (${rejectedMappings.length})</summary>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Local Client</th><th>Phone</th><th>Email</th><th>Treatwell ID</th><th>Treatwell Email</th><th>Confidence</th><th>Status</th></tr></thead>
          <tbody>${renderMappings(rejectedMappings, false) || '<tr><td colspan="7" class="empty">None</td></tr>'}</tbody>
        </table>
      </div>
    </details>

    <div class="card">
      <div class="card-head"><h3>Manual Merge</h3></div>
      <p class="small muted">Merge two client records into one (keeps all history). Use when duplicates are found outside of imports.</p>
      <div class="field-grid">
        <div class="field"><label>Keep this client (ID)</label><input id="mergeKeepId" placeholder="cus_001"></div>
        <div class="field"><label>Merge this client (ID)</label><input id="mergeMergeId" placeholder="cus_002"></div>
      </div>
      <button class="btn btn-danger" id="mergeClients">Merge Clients</button>
    </div>`;

  // Event listeners
  $('#importCustomers').addEventListener('click', async () => {
    const csvText = $('#twCustomerCsv').value.trim();
    if (!csvText) return toast('Paste CSV data first', 'bad');
    $('#importCustomers').disabled = true;
    try {
      const res = await api('/api/admin/treatwell/import/customers', { method: 'POST', body: { csvText } });
      toast(`Imported: ${res.created} created, ${res.updated} updated, ${res.skipped} skipped`);
      location.reload();
    } catch (err) { toast(err.message, 'bad'); }
    finally { $('#importCustomers').disabled = false; }
  });

  $('#importBookings').addEventListener('click', async () => {
    const csvText = $('#twBookingCsv').value.trim();
    if (!csvText) return toast('Paste CSV data first', 'bad');
    $('#importBookings').disabled = true;
    try {
      const res = await api('/api/admin/treatwell/import/bookings', { method: 'POST', body: { csvText } });
      toast(`Imported: ${res.created} created, ${res.updated} updated, ${res.skipped} skipped`);
      location.reload();
    } catch (err) { toast(err.message, 'bad'); }
    finally { $('#importBookings').disabled = false; }
  });

  $('#saveTwSettings').addEventListener('click', async () => {
    const enabled = $('#twEnabled').checked ? '1' : '0';
    try {
      await api('/api/admin/treatwell/settings', { method: 'PATCH', body: { 'treatwell.enabled': enabled } });
      toast('Settings saved');
    } catch (err) { toast(err.message, 'bad'); }
  });

  // Mapping actions (event delegation)
  $('#pendingMappings').addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.confirm) {
      try {
        await api(`/api/admin/treatwell/mappings/${btn.dataset.confirm}/confirm`, { method: 'POST' });
        toast('Mapping confirmed');
        location.reload();
      } catch (err) { toast(err.message, 'bad'); }
    }
    if (btn.dataset.reject) {
      try {
        await api(`/api/admin/treatwell/mappings/${btn.dataset.reject}/reject`, { method: 'POST' });
        toast('Mapping rejected');
        location.reload();
      } catch (err) { toast(err.message, 'bad'); }
    }
  });

  $('#mergeClients').addEventListener('click', async () => {
    const keepId = $('#mergeKeepId').value.trim();
    const mergeId = $('#mergeMergeId').value.trim();
    if (!keepId || !mergeId) return toast('Both client IDs required', 'bad');
    if (keepId === mergeId) return toast('Cannot merge a client with themselves', 'bad');
    if (!confirm(`Merge ${mergeId} into ${keepId}? This cannot be undone.`)) return;
    try {
      await api('/api/admin/treatwell/mappings/merge', { method: 'POST', body: { keepId, mergeId } });
      toast('Clients merged');
      location.reload();
    } catch (err) { toast(err.message, 'bad'); }
  });
}
