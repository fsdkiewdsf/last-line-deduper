// Last-Line Deduper: keep the last occurrence of each distinct line, in
// order of those last occurrences. Byte-exact: the file is handled as raw
// bytes, so a BOM or any other byte is preserved and lines are split only
// on LF.
//
// Method: walk the buffer backwards line by line, hashing each line's bytes
// (in reverse order, as they are met) into an open-addressing table. A table
// hit is always confirmed by comparing every byte, so hash collisions only
// cost a probe, never correctness. Kept lines are copied together at the
// tail of the buffer (the write pointer never moves before the current
// line's start, so unprocessed input is untouched, and table entries point
// at the compacted copies, which later copies never overwrite). The answer
// is the tail slice, already in forward order.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const names = readdirSync(inDir);
let name = "";
for (let i = 0; i < names.length; i++) {
  if (names[i].endsWith(".in")) {
    name = names[i];
    break;
  }
}
const buf = readFileSync(inDir + "/" + name);
const n = buf.length;
const outName = outDir + "/" + name.slice(0, -3) + ".out";

if (n === 0) {
  writeFileSync(outName, buf);
} else {
  // Hash table of kept lines: entry = start index + 1 of the line's
  // compacted copy, 0 = empty slot.
  let cap = 1024;
  while (cap * 6 < n) cap <<= 1;
  let mask = cap - 1;
  let table = new Int32Array(cap);
  let count = 0;

  let writePos = n; // kept lines accumulate in buf[writePos..n]
  let lineEnd = n - 1; // index of the LF ending the current line
  let h = 0x811c9dc5 | 0; // FNV offset basis, signed

  for (let i = n - 2; i >= -1; i--) {
    if (i >= 0 && buf[i] !== 10) {
      h = Math.imul(h ^ buf[i], 16777619);
      continue;
    }
    // Current line is buf[s..lineEnd), LF at lineEnd.
    const s = i + 1;
    const len = lineEnd - s;
    let idx = (h ^ (h >>> 16)) & mask;
    for (;;) {
      const t = table[idx];
      if (t === 0) {
        // First sighting from the back = last occurrence: keep it.
        writePos -= len + 1;
        // Short lines (the common case) copy faster by hand than through
        // Buffer.copy's call overhead; long lines go through memmove.
        if (len <= 32) {
          for (let k = len; k >= 0; k--) buf[writePos + k] = buf[s + k];
        } else if (writePos !== s) {
          buf.copy(buf, writePos, s, lineEnd + 1);
        }
        table[idx] = writePos + 1;
        count++;
        if (count * 10 > cap * 7) {
          // Grow and rehash from the compacted copies.
          const old = table;
          cap <<= 1;
          mask = cap - 1;
          table = new Int32Array(cap);
          for (let j = 0; j < old.length; j++) {
            const e = old[j];
            if (e === 0) continue;
            const ts = e - 1;
            let eol = ts;
            while (buf[eol] !== 10) eol++;
            let hh = 0x811c9dc5 | 0;
            for (let k = eol - 1; k >= ts; k--) {
              hh = Math.imul(hh ^ buf[k], 16777619);
            }
            let ni = (hh ^ (hh >>> 16)) & mask;
            while (table[ni] !== 0) ni = (ni + 1) & mask;
            table[ni] = e;
          }
        }
        break;
      }
      const ts = t - 1;
      // Cheap length filter: a same-length kept line has its LF at ts+len.
      // (A different-length line can pass by coincidence; the full byte
      // comparison below is what decides.)
      if (buf[ts + len] === 10) {
        // Compare from the end: lines sharing a long prefix (identifiers,
        // log lines) then differ within the first few bytes checked.
        let k = len - 1;
        while (k >= 0 && buf[s + k] === buf[ts + k]) k--;
        if (k < 0) break; // duplicate: drop this earlier copy
      }
      idx = (idx + 1) & mask;
    }
    lineEnd = i;
    h = 0x811c9dc5 | 0;
  }

  writeFileSync(outName, buf.subarray(writePos, n));
}
