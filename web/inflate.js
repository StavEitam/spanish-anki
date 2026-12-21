// Raw DEFLATE decoder (RFC 1951), small and dependency-free, so song codes open on
// any browser, without relying on DecompressionStream.
const LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CLORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function table(lengths) {
  const counts = new Uint16Array(16), symbols = new Uint16Array(lengths.length);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  lengths.forEach((l, s) => { if (l) symbols[offs[l]++] = s; });
  return { counts, symbols };
}

export function inflateRaw(src) {
  let pos = 0, bit = 0, out = new Uint8Array(src.length * 6), n = 0;
  const need = (k) => { if (n + k > out.length) { const o = new Uint8Array(Math.max(out.length * 2, n + k)); o.set(out); out = o; } };
  const bits = (k) => {
    let v = 0;
    for (let i = 0; i < k; i++) {
      if (pos >= src.length) throw new Error("inflate: unexpected end");
      v |= ((src[pos] >> bit) & 1) << i;
      if (++bit === 8) { bit = 0; pos++; }
    }
    return v;
  };
  const decode = (t) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = t.counts[len];
      if (code - c < first) return t.symbols[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error("inflate: bad code");
  };
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      if (bit) { bit = 0; pos++; }
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      need(len); out.set(src.subarray(pos, pos + len), n); n += len; pos += len;
      continue;
    }
    let lit, dist;
    if (type === 1) {
      const l = new Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
      lit = table(l); dist = table(new Array(30).fill(5));
    } else if (type === 2) {
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      const cl = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) cl[CLORDER[i]] = bits(3);
      const ct = table(cl), lens = [];
      while (lens.length < hlit + hdist) {
        const sym = decode(ct);
        if (sym < 16) lens.push(sym);
        else if (sym === 16) { const p = lens[lens.length - 1]; for (let r = 3 + bits(2); r; r--) lens.push(p); }
        else if (sym === 17) for (let r = 3 + bits(3); r; r--) lens.push(0);
        else for (let r = 11 + bits(7); r; r--) lens.push(0);
      }
      lit = table(lens.slice(0, hlit)); dist = table(lens.slice(hlit));
    } else throw new Error("inflate: bad block");
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) { need(1); out[n++] = sym; }
      else if (sym === 256) break;
      else {
        const s = sym - 257, len = LBASE[s] + bits(LEXT[s]);
        const d = decode(dist), back = DBASE[d] + bits(DEXT[d]);
        need(len);
        for (let i = 0; i < len; i++, n++) out[n] = out[n - back];
      }
    }
  }
  return out.subarray(0, n);
}
