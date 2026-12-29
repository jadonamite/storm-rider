// Minimal GRIB2 reader for NOMADS grib-filter cut-outs: lat/lon grids (template 3.0),
// product templates 4.0 and 4.8, simple packing (template 5.0), no bitmap.

const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const u16 = (b, o) => (b[o] << 8) + b[o + 1];
const s16 = (b, o) => { const v = u16(b, o); return v & 0x8000 ? -(v & 0x7fff) : v; };
const s32 = (b, o) => { const v = u32(b, o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };

function f32(b, o) {
  return new DataView(b.buffer, b.byteOffset + o, 4).getFloat32(0, false);
}

function unpackSimple(b, o, n, nbits, R, E, D) {
  const out = new Float64Array(n);
  const scaleE = Math.pow(2, E), scaleD = Math.pow(10, -D);
  if (nbits === 0) { out.fill(R * scaleD); return out; }
  let bit = 0;
  for (let i = 0; i < n; i++) {
    let x = 0;
    for (let k = 0; k < nbits; k++, bit++) {
      x = x * 2 + ((b[o + (bit >> 3)] >> (7 - (bit & 7))) & 1);
    }
    out[i] = (R + x * scaleE) * scaleD;
  }
  return out;
}

// Returns one record per message: { discipline, category, number, start, end, grid, values }.
// start/end are forecast hours (end equals start for instantaneous fields).
export function readGrib(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const msgs = [];
  let p = 0;
  while (p + 16 <= b.length) {
    if (!(b[p] === 0x47 && b[p + 1] === 0x52 && b[p + 2] === 0x49 && b[p + 3] === 0x42)) { p++; continue; }
    const discipline = b[p + 6];
    const total = u32(b, p + 12); // low 32 bits of the 64-bit length are enough here
    const endMsg = p + total;
    let q = p + 16;
    let grid = null, prod = null, pack = null, values = null;
    while (q + 5 <= endMsg) {
      if (b[q] === 0x37 && b[q + 1] === 0x37 && b[q + 2] === 0x37 && b[q + 3] === 0x37) break;
      const len = u32(b, q), num = b[q + 4];
      if (num === 3) {
        const tpl = u16(b, q + 12);
        if (tpl !== 0) throw new Error(`grid template ${tpl} not supported`);
        grid = {
          ni: u32(b, q + 30), nj: u32(b, q + 34),
          la1: s32(b, q + 46) / 1e6, lo1: s32(b, q + 50) / 1e6,
          la2: s32(b, q + 55) / 1e6, lo2: s32(b, q + 59) / 1e6,
          di: u32(b, q + 63) / 1e6, dj: u32(b, q + 67) / 1e6,
          scan: b[q + 71],
        };
      } else if (num === 4) {
        const tpl = u16(b, q + 7);
        const start = u32(b, q + 18);
        let end = start;
        if (tpl === 8) end = start + u32(b, q + 49);
        else if (tpl !== 0) throw new Error(`product template ${tpl} not supported`);
        if (b[q + 17] !== 1) throw new Error(`time unit ${b[q + 17]} not hours`);
        prod = { category: b[q + 9], number: b[q + 10], start, end };
      } else if (num === 5) {
        const tpl = u16(b, q + 9);
        if (tpl !== 0) throw new Error(`packing template ${tpl} not supported`);
        pack = { n: u32(b, q + 5), R: f32(b, q + 11), E: s16(b, q + 15), D: s16(b, q + 17), nbits: b[q + 19] };
      } else if (num === 6) {
        if (b[q + 5] !== 255) throw new Error("bitmaps not supported");
      } else if (num === 7) {
        values = unpackSimple(b, q + 5, pack.n, pack.nbits, pack.R, pack.E, pack.D);
        msgs.push({ discipline, ...prod, grid, values });
      }
      q += len;
    }
    p = endMsg;
  }
  return msgs;
}

// Value at the grid point nearest to lat/lon (lon in 0..360).
export function nearest(msg, lat, lon) {
  const g = msg.grid;
  const j = Math.round(Math.abs(lat - g.la1) / g.dj);
  let dlon = lon - g.lo1;
  if (dlon < 0) dlon += 360;
  const i = Math.round(dlon / g.di);
  const jj = Math.min(Math.max(j, 0), g.nj - 1), ii = Math.min(Math.max(i, 0), g.ni - 1);
  return msg.values[jj * g.ni + ii];
}

export function maxOf(msg) {
  let m = -Infinity;
  for (const v of msg.values) if (v > m) m = v;
  return m;
}
