// Fastest Nested JSON Flattener to Dotted CSV — make.fun entry.
// Reads one JSON array of objects from /input/<id>.in (MAKEFUN_INPUT_DIR)
// and writes the dotted-column CSV table to /output/<id>.out
// (MAKEFUN_OUTPUT_DIR). Node 22 stdlib only. Deterministic: no clock,
// no randomness, no network. Byte-exact per RULES.txt:
//   - columns = every dotted path, sorted by JS default sort (UTF-16 units)
//   - arrays kept as compact JSON.stringify text, never flattened
//   - null/missing -> empty cell; empty object names no column
//   - quote a field iff it holds , " LF or CR; double inner quotes
//   - LF after every line including the last; header always written
//
// Speed design: flatten once into per-row sparse arrays indexed by a
// first-seen column id (integer indexing, no string-key lookups at emit),
// then emit each row by walking only its own cells in sorted-column order
// and filling the gaps with comma runs — wide sparse tables cost per
// field, not per column.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const inName = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + '/' + inName, 'utf8'));

// Column id per dotted name (first-seen order). Null-prototype object so
// keys like __proto__ / constructor are ordinary data keys.
const colId = Object.create(null);
const colNames = [];
// Per-row sparse cell arrays (index = column id) + list of ids present.
const flat = new Array(rows.length);
const rowIds = new Array(rows.length);

for (let r = 0; r < rows.length; r++) {
  const cells = [];
  const ids = [];
  flat[r] = cells;
  rowIds[r] = ids;
  // Explicit stack of [object, prefix] pairs. Builds each dotted name
  // once, at the level that introduces it.
  const stack = [rows[r], ''];
  while (stack.length) {
    const prefix = stack.pop();
    const obj = stack.pop();
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = obj[k];
      const name = prefix ? prefix + '.' + k : k;
      if (v !== null && typeof v === 'object') {
        if (Array.isArray(v)) {
          let id = colId[name];
          if (id === undefined) {
            id = colNames.length;
            colId[name] = id;
            colNames.push(name);
          }
          cells[id] = JSON.stringify(v);
          ids.push(id);
        } else {
          stack.push(v, name);
        }
      } else {
        let id = colId[name];
        if (id === undefined) {
          id = colNames.length;
          colId[name] = id;
          colNames.push(name);
        }
        cells[id] =
          v === null
            ? ''
            : typeof v === 'string'
              ? v
              : typeof v === 'number'
                ? String(v)
                : v
                  ? 'true'
                  : 'false';
        ids.push(id);
      }
    }
  }
}

// Sorted column order (JS default sort = UTF-16 code units, per RULES).
const order = colNames
  .map((name, id) => [name, id])
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  .map((p) => p[1]);
// sorted position of each first-seen column id.
const posOf = new Array(colNames.length);
for (let i = 0; i < order.length; i++) posOf[order[i]] = i;
const n = colNames.length;

// Quote iff the field holds , " LF or CR; double any inner quotes.
const NEEDQ = /[",\n\r]/;
function esc(s) {
  if (!NEEDQ.test(s)) return s;
  return '"' + s.split('"').join('""') + '"';
}

const lines = new Array(rows.length + 1);
let h = '';
for (let i = 0; i < n; i++) {
  if (i) h += ',';
  h += esc(colNames[order[i]]);
}
lines[0] = h;

for (let r = 0; r < rows.length; r++) {
  const cells = flat[r];
  const ids = rowIds[r];
  if (ids.length === 0) {
    // Row with no fields: a line of empty cells.
    lines[r + 1] = n <= 1 ? '' : ','.repeat(n - 1);
    continue;
  }
  // Sort this row's column ids into sorted-column order.
  if (ids.length > 1) ids.sort((a, b) => posOf[a] - posOf[b]);
  const parts = [];
  let pos = 0;
  for (let j = 0; j < ids.length; j++) {
    const sp = posOf[ids[j]];
    // Commas before this value: sp empty cells ahead of the first value,
    // else one separator per column stepped over (incl. the separator
    // from the previous value).
    const gap = j === 0 ? sp : sp - pos + 1;
    if (gap > 0) parts.push(','.repeat(gap));
    parts.push(esc(cells[ids[j]]));
    pos = sp + 1;
  }
  if (pos < n) parts.push(','.repeat(n - pos));
  lines[r + 1] = parts.join('');
}

const outName = inName.endsWith('.in')
  ? inName.slice(0, -3) + '.out'
  : inName + '.out';
writeFileSync(outDir + '/' + outName, lines.join('\n') + '\n');
