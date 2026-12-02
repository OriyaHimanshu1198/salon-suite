import { q, q1, run, tx, audit } from './db.js';
import { ValidationError, id, nowIso } from './util.js';

/**
 * Service import for bulk Excel / CSV uploading.
 */

const HEADER_ALIASES = {
  name: ['name', 'service_name', 'service', 'title', 'treatment', 'service_title'],
  category: ['category', 'service_category', 'cat', 'group', 'section', 'type', 'department'],
  durationMin: ['duration', 'duration_min', 'duration_minutes', 'duration_m', 'time', 'time_min', 'length', 'minutes'],
  bufferMin: ['buffer', 'buffer_min', 'buffer_minutes', 'buffer_m', 'buffer_time', 'gap', 'rest'],
  price: ['price', 'price_gbp', 'cost', 'fee', 'rate', 'price_£', 'price(£)', 'price_pence'],
  deposit: ['deposit', 'deposit_gbp', 'deposit_£', 'deposit(£)', 'deposit_pence', 'advance'],
  description: ['description', 'desc', 'details', 'about', 'notes', 'info'],
  onlineBookable: ['online', 'online_bookable', 'bookable_online', 'bookable', 'show_online', 'website'],
};

const MAX_ROWS = 2000;
const clean = (value) => String(value ?? '').trim();
const normHeader = (value) => clean(value).replace(/^\uFEFF/, '').toLowerCase().replace(/[\s-]+/g, '_');

/**
 * Robust CSV/TSV parser supporting quotes, commas, tabs (Excel copy/paste), and semicolons.
 */
export function parseDelimited(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  if (!source.trim()) return [];

  // Detect delimiter: tab, semicolon, or comma
  const firstLine = source.split(/\r?\n/)[0] || '';
  let delimiter = ',';
  if ((firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length) {
    delimiter = '\t';
  } else if ((firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length) {
    delimiter = ';';
  }

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\r') {
      if (source[i + 1] !== '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      }
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => clean(cell) !== ''));
}

function buildHeaderMap(headers) {
  const found = new Map();
  headers.forEach((header, index) => {
    const key = normHeader(header);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (found.has(field)) continue;
      if (aliases.includes(key)) {
        found.set(field, index);
        return;
      }
    }
  });
  return found;
}

/** Parses monetary values like £45.00, 45.50, 45, or 4500 to pence. */
function parsePence(raw, defaultValue = 0) {
  const s = clean(raw).replace(/[£$€,\s]/g, '');
  if (!s) return defaultValue;
  const num = Number(s);
  if (Number.isNaN(num) || num < 0) return defaultValue;
  // If user entered decimals (e.g. 45.00), multiply by 100
  if (s.includes('.')) return Math.round(num * 100);
  // If raw number is over 500 without decimals, check if it's already in pence or integer pounds
  // Usually salon services are <= £500, but if e.g. 45, it means £45.00 (4500 pence)
  if (num > 500) return Math.round(num); // likely already pence
  return Math.round(num * 100);
}

/** Parses duration like 45, 45m, 1h, 1h 30m into minutes. */
function parseMinutes(raw, defaultValue = 45) {
  const s = clean(raw).toLowerCase();
  if (!s) return defaultValue;
  if (/^\d+$/.test(s)) return Math.max(5, Math.min(480, Number(s)));
  let total = 0;
  const hMatch = s.match(/(\d+)\s*h/);
  const mMatch = s.match(/(\d+)\s*m/);
  if (hMatch) total += Number(hMatch[1]) * 60;
  if (mMatch) total += Number(mMatch[1]);
  if (total > 0) return Math.max(5, Math.min(480, total));
  const digitsOnly = Number(s.replace(/\D/g, ''));
  return digitsOnly > 0 ? Math.max(5, Math.min(480, digitsOnly)) : defaultValue;
}

export function importServices({ csvText, actor, ip, updateExisting = true }) {
  if (!csvText || typeof csvText !== 'string') {
    throw new ValidationError({ csvText: 'File content is empty or invalid' });
  }

  const rows = parseDelimited(csvText);
  if (rows.length < 2) {
    throw new ValidationError({ csvText: 'File must contain a header row and at least one service row' });
  }

  if (rows.length - 1 > MAX_ROWS) {
    throw new ValidationError({ csvText: `File contains ${rows.length - 1} rows; maximum supported is ${MAX_ROWS}` });
  }

  const headers = rows[0];
  const headerMap = buildHeaderMap(headers);

  if (!headerMap.has('name')) {
    throw new ValidationError({
      csvText: 'Missing required column: "name" (or "service_name"). Found columns: ' + headers.map(clean).filter(Boolean).join(', '),
    });
  }

  const errors = [];
  const warnings = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;

  tx(() => {
    for (let i = 1; i < rows.length; i += 1) {
      const row = rows[i];
      const rowNum = i + 1;
      const getVal = (field) => {
        const idx = headerMap.get(field);
        return idx !== undefined && idx < row.length ? clean(row[idx]) : '';
      };

      const name = getVal('name');
      if (!name) {
        errors.push({ row: rowNum, message: 'Skipped: Service name is blank' });
        skipped += 1;
        continue;
      }

      if (name.length > 80) {
        errors.push({ row: rowNum, message: `Name "${name.slice(0, 30)}…" exceeds 80 characters` });
        skipped += 1;
        continue;
      }

      const category = getVal('category') || 'Hair';
      const durationMin = parseMinutes(getVal('durationMin'), 45);
      const bufferMin = parseMinutes(getVal('bufferMin'), 10);
      const pricePence = parsePence(getVal('price'), 4500);
      const depositPence = parsePence(getVal('deposit'), 0);
      const description = getVal('description').slice(0, 500);

      const rawOnline = getVal('onlineBookable').toLowerCase();
      const onlineBookable = ['0', 'no', 'false', 'n', 'off'].includes(rawOnline) ? 0 : 1;

      // Auto-register category in categories table if not existing
      run('INSERT OR IGNORE INTO categories (id, name, sort_order, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories), ?)', id('cat'), category, nowIso());

      // Check if service already exists with same name and category
      const existing = q1('SELECT * FROM services WHERE LOWER(name) = LOWER(?) AND LOWER(category) = LOWER(?)', name, category);

      if (existing) {
        if (updateExisting) {
          run(
            `UPDATE services SET duration_min = ?, buffer_min = ?, price_pence = ?, deposit_pence = ?, description = ?, online_bookable = ? WHERE id = ?`,
            durationMin, bufferMin, pricePence, depositPence, description, onlineBookable, existing.id,
          );
          updated += 1;
        } else {
          skipped += 1;
          warnings.push({ row: rowNum, message: `"${name}" in category "${category}" already exists (skipped)` });
        }
      } else {
        const sid = id('svc');
        run(
          `INSERT INTO services (id, name, category, description, duration_min, buffer_min, price_pence, deposit_pence, online_bookable, active, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 99, ?)`,
          sid, name, category, description, durationMin, bufferMin, pricePence, depositPence, onlineBookable, nowIso(),
        );
        created += 1;
      }
    }
  });

  audit({
    actor,
    action: 'services.import',
    entity: 'service',
    detail: `Bulk import: ${created} created, ${updated} updated, ${skipped} skipped`,
    ip,
  });

  return {
    total: rows.length - 1,
    created,
    updated,
    skipped,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings,
  };
}

/** Standard sample CSV template for Excel / Google Sheets / Text editors */
export function getServiceCsvTemplate() {
  return [
    'name,category,duration_min,buffer_min,price,deposit,description,online_bookable',
    'Cut & Blow Dry,Hair,45,10,48.00,10.00,"Full cut, wash and style with senior stylist",yes',
    'Balayage & Toner,Colour,120,15,135.00,25.00,"Hand-painted bespoke highlights and gloss toner",yes',
    'Deep Conditioning Mask,Treatments,30,5,35.00,0.00,"Intense moisture restorative mask with head massage",yes',
    'Luxury Gel Manicure,Nails,45,10,38.00,0.00,"Full nail shaping, cuticle work and gel polish",yes',
    'Precision Brow Shape & Tint,Brows,25,5,22.00,0.00,"Custom brow mapping, waxing and tint",yes',
  ].join('\r\n');
}

/** Excel XML Spreadsheet 2003 (.xls) template with styled headers that opens natively in Microsoft Excel */
export function getServiceExcelXmlTemplate() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Font ss:FontName="Calibri" ss:Size="11" ss:Color="#000000"/>
  </Style>
  <Style ss:ID="Header">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D1D5DB"/>
   </Borders>
   <Font ss:FontName="Calibri" ss:Size="11" ss:Color="#FFFFFF" ss:Bold="1"/>
   <Interior ss:Color="#4A2340" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Money">
   <NumberFormat ss:Format="£#,##0.00"/>
  </Style>
  <Style ss:ID="Number">
   <NumberFormat ss:Format="0"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Services">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="160"/>
   <Column ss:Width="100"/>
   <Column ss:Width="100"/>
   <Column ss:Width="100"/>
   <Column ss:Width="80"/>
   <Column ss:Width="80"/>
   <Column ss:Width="260"/>
   <Column ss:Width="100"/>
   <Row ss:Height="26">
    <Cell ss:StyleID="Header"><Data ss:Type="String">name</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">category</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">duration_min</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">buffer_min</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">price</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">deposit</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">description</Data></Cell>
    <Cell ss:StyleID="Header"><Data ss:Type="String">online_bookable</Data></Cell>
   </Row>
   <Row>
    <Cell><Data ss:Type="String">Cut &amp; Blow Dry</Data></Cell>
    <Cell><Data ss:Type="String">Hair</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">45</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">10</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">48.00</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">10.00</Data></Cell>
    <Cell><Data ss:Type="String">Full cut, wash and style with senior stylist</Data></Cell>
    <Cell><Data ss:Type="String">yes</Data></Cell>
   </Row>
   <Row>
    <Cell><Data ss:Type="String">Balayage &amp; Toner</Data></Cell>
    <Cell><Data ss:Type="String">Colour</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">120</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">15</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">135.00</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">25.00</Data></Cell>
    <Cell><Data ss:Type="String">Hand-painted bespoke highlights and gloss toner</Data></Cell>
    <Cell><Data ss:Type="String">yes</Data></Cell>
   </Row>
   <Row>
    <Cell><Data ss:Type="String">Deep Conditioning Mask</Data></Cell>
    <Cell><Data ss:Type="String">Treatments</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">30</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">5</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">35.00</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">0.00</Data></Cell>
    <Cell><Data ss:Type="String">Intense moisture restorative mask with head massage</Data></Cell>
    <Cell><Data ss:Type="String">yes</Data></Cell>
   </Row>
   <Row>
    <Cell><Data ss:Type="String">Luxury Gel Manicure</Data></Cell>
    <Cell><Data ss:Type="String">Nails</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">45</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">10</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">38.00</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">0.00</Data></Cell>
    <Cell><Data ss:Type="String">Full nail shaping, cuticle work and gel polish</Data></Cell>
    <Cell><Data ss:Type="String">yes</Data></Cell>
   </Row>
   <Row>
    <Cell><Data ss:Type="String">Precision Brow Shape &amp; Tint</Data></Cell>
    <Cell><Data ss:Type="String">Brows</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">25</Data></Cell>
    <Cell ss:StyleID="Number"><Data ss:Type="Number">5</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">22.00</Data></Cell>
    <Cell ss:StyleID="Money"><Data ss:Type="Number">0.00</Data></Cell>
    <Cell><Data ss:Type="String">Custom brow mapping, waxing and tint</Data></Cell>
    <Cell><Data ss:Type="String">yes</Data></Cell>
   </Row>
  </Table>
 </Worksheet>
</Workbook>`;
}
