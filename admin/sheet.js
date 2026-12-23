// Reads a downloaded registrations sheet (.csv, .tsv or .xlsx) into a list of { header: value } rows.
// Used by /melonlusk in the browser; plain ES module, so it also runs under Node for testing.

// ---------- CSV ----------

export function parseCsv(input) {
  let text = String(input);
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  // the delimiter is whichever of , ; tab appears most in the header line (outside quotes)
  const head = text.split(/\r\n|\n|\r/, 1)[0];
  let delimiter = ',';
  let best = -1;
  for (const d of [',', ';', '\t']) {
    let n = 0;
    let q = false;
    for (const ch of head) { if (ch === '"') q = !q; else if (ch === d && !q) n++; }
    if (n > best) { best = n; delimiter = d; }
  }
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ---------- XLSX (a zip of XML files) ----------

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buffer) {
  const b = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not a valid Excel file');
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const files = new Map();
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10);
    const size = u32(b, p + 20);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = decoder.decode(b.subarray(p + 46, p + 46 + nameLen));
    files.set(name, { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.local + 30 + u16(b, f.local + 26) + u16(b, f.local + 28);
    const data = b.subarray(start, start + f.size);
    return decoder.decode(f.method === 0 ? data : await inflate(data));
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e.toLowerCase()] ?? m;
});
const textOf = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('');
const colIndex = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

export async function parseXlsx(buffer) {
  const read = await unzip(buffer);
  const book = await read('xl/workbook.xml');
  if (!book) throw new Error('This is not an Excel workbook');
  // the first sheet in the workbook, whatever its file is called
  const firstSheet = book.match(/<sheet\b[^>]*>/);
  const relId = firstSheet && firstSheet[0].match(/r:id="([^"]+)"/);
  const rels = (await read('xl/_rels/workbook.xml.rels')) || '';
  let target = 'worksheets/sheet1.xml';
  if (relId) {
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (new RegExp(`Id="${relId[1]}"`).test(m[0])) { const t = m[0].match(/Target="([^"]+)"/); if (t) target = t[1]; }
    }
  }
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const sheet = await read(path);
  if (!sheet) throw new Error('The first sheet of this workbook could not be read');
  const sharedXml = await read('xl/sharedStrings.xml');
  const shared = sharedXml ? [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''))) : [];
  const rows = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells = [];
    for (const cm of (rm[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = cm[1].match(/\br="([A-Z]+)\d+"/);
      const type = cm[1].match(/\bt="([^"]+)"/);
      const body = cm[2] || '';
      let value = '';
      if (type && type[1] === 'inlineStr') value = textOf(body);
      else {
        const v = body.match(/<v>([\s\S]*?)<\/v>/);
        if (v) value = type && type[1] === 's' ? (shared[Number(v[1])] ?? '') : unescapeXml(v[1]);
      }
      const at = ref ? colIndex(ref[1]) : cells.length;
      while (cells.length < at) cells.push('');
      cells[at] = value;
    }
    rows.push(cells);
  }
  return rows;
}

// ---------- rows -> objects ----------

// The first row that has anything in it is the header; every later non-empty row becomes { header: value }.
export function toObjects(grid) {
  const rows = grid.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (rows.length < 2) throw new Error('The file has a header row but no people in it');
  const used = new Map();
  const headers = rows[0].map((h, i) => {
    let name = String(h ?? '').trim() || `Column ${i + 1}`;
    const seen = used.get(name) ?? 0;
    used.set(name, seen + 1);
    return seen ? `${name} (${seen + 1})` : name;
  });
  return rows.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? '').trim()])));
}

// A File chosen in the browser (or any { name, arrayBuffer() }) -> rows.
export async function readSheet(file) {
  const name = String(file.name || '').toLowerCase();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (/\.xls$/.test(name) && !isZip) throw new Error('Old .xls files are not supported. In Excel, choose Save As and pick .xlsx or .csv, then try again.');
  const grid = isZip || /\.xlsx$/.test(name) ? await parseXlsx(buffer) : parseCsv(new TextDecoder('utf-8').decode(buffer));
  return toObjects(grid);
}
