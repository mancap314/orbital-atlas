/**
 * Pre-computes approximate close approaches (conjunctions) over the next 12 hours
 * from CelesTrak GP CSV snapshots (active.csv + optional debris.csv).
 *
 * Uses:
 *   1. 3D spatial hash grid (360 km cells) to avoid O(N^2) pairwise checks
 *   2. Hoots perigee/apogee altitude-shell overlap filter
 *   3. Velocity-based linearized TCA interpolation inside each timestep
 *   4. 12-iteration golden-section refinement for exact SGP4 miss distance
 *
 * Note: SGP4 GP elements carry ~1-5 km position uncertainty and no covariance,
 * so results are labeled as approximate close approaches, not collision probability.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as satellite from 'satellite.js';

const MU_EARTH = 398600.4418;
const R_EARTH = 6378.137;
const WINDOW_HOURS = 12;
const STEP_SEC = 45;
const CELL_KM = 420;
const INV_CELL = 1 / CELL_KM;
const LINEAR_CANDIDATE_KM = 45;
const MAX_MISS_KM = 15;
const MAX_RESULTS = 25;
const MIN_SAME_LAUNCH_REL_VEL_KMS = 0.5;
const TIME_BUDGET_MS = 22000;

const activeCsv = path.resolve(process.argv[2] || 'public/data/active.csv');
const debrisCsv = path.resolve(process.argv[3] || 'public/data/debris.csv');
const outPath = path.resolve(process.argv[4] || 'public/data/conjunctions.json');

function loadCsv(filePath, isDebris, seen) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const idx = Object.fromEntries(headers.map((h, i) => [h, i]));
  const required = ['OBJECT_NAME', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'NORAD_CAT_ID'];
  if (!required.every((k) => k in idx)) return [];

  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < headers.length) continue;

    const norad = parseInt(cols[idx.NORAD_CAT_ID], 10);
    if (!Number.isFinite(norad) || seen.has(norad)) continue;
    seen.add(norad);

    const meanMotion = parseFloat(cols[idx.MEAN_MOTION]);
    const ecc = parseFloat(cols[idx.ECCENTRICITY]);
    if (!Number.isFinite(meanMotion) || meanMotion <= 0 || !Number.isFinite(ecc)) continue;

    const omm = {
      OBJECT_NAME: cols[idx.OBJECT_NAME],
      OBJECT_ID: idx.OBJECT_ID !== undefined ? cols[idx.OBJECT_ID] : '',
      EPOCH: cols[idx.EPOCH],
      MEAN_MOTION: meanMotion,
      ECCENTRICITY: ecc,
      INCLINATION: parseFloat(cols[idx.INCLINATION]),
      RA_OF_ASC_NODE: parseFloat(cols[idx.RA_OF_ASC_NODE]),
      ARG_OF_PERICENTER: parseFloat(cols[idx.ARG_OF_PERICENTER]),
      MEAN_ANOMALY: parseFloat(cols[idx.MEAN_ANOMALY]),
      EPHEMERIS_TYPE: idx.EPHEMERIS_TYPE !== undefined ? parseInt(cols[idx.EPHEMERIS_TYPE], 10) || 0 : 0,
      CLASSIFICATION_TYPE: idx.CLASSIFICATION_TYPE !== undefined ? cols[idx.CLASSIFICATION_TYPE] || 'U' : 'U',
      NORAD_CAT_ID: norad,
      ELEMENT_SET_NO: idx.ELEMENT_SET_NO !== undefined ? parseInt(cols[idx.ELEMENT_SET_NO], 10) || 999 : 999,
      REV_AT_EPOCH: idx.REV_AT_EPOCH !== undefined ? parseInt(cols[idx.REV_AT_EPOCH], 10) || 0 : 0,
      BSTAR: idx.BSTAR !== undefined ? parseFloat(cols[idx.BSTAR]) || 0 : 0,
      MEAN_MOTION_DOT: idx.MEAN_MOTION_DOT !== undefined ? parseFloat(cols[idx.MEAN_MOTION_DOT]) || 0 : 0,
      MEAN_MOTION_DDOT: idx.MEAN_MOTION_DDOT !== undefined ? parseFloat(cols[idx.MEAN_MOTION_DDOT]) || 0 : 0,
    };

    try {
      const satrec = satellite.json2satrec(omm);
      if (!satrec || satrec.error) continue;
      const nRadSec = (meanMotion * 2 * Math.PI) / 86400;
      const aKm = Math.cbrt(MU_EARTH / (nRadSec * nRadSec));
      const perigeeR = aKm * (1 - Math.max(0, ecc));
      const apogeeR = aKm * (1 + Math.max(0, ecc));
      items.push({
        norad,
        name: String(omm.OBJECT_NAME || `SAT-${norad}`).trim(),
        launchId: String(omm.OBJECT_ID || '').trim().slice(0, 8),
        isDebris,
        perigeeR,
        apogeeR,
        satrec,
      });
    } catch {
      // skip invalid OMM
    }
  }
  return items;
}

function refineTca(satA, satB, centerMs, halfWindowMs) {
  const phi = 0.6180339887498949;
  let a = centerMs - halfWindowMs;
  let b = centerMs + halfWindowMs;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);

  const distAt = (tMs) => {
    const dt = new Date(tMs);
    const p1 = satellite.propagate(satA, dt);
    const p2 = satellite.propagate(satB, dt);
    if (!p1?.position || !p2?.position) return Infinity;
    const dx = p1.position.x - p2.position.x;
    const dy = p1.position.y - p2.position.y;
    const dz = p1.position.z - p2.position.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };

  let fc = distAt(c);
  let fd = distAt(d);
  for (let i = 0; i < 12; i++) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - phi * (b - a);
      fc = distAt(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + phi * (b - a);
      fd = distAt(d);
    }
  }
  const tcaMs = Math.round((a + b) * 0.5);
  const dt = new Date(tcaMs);
  const p1 = satellite.propagate(satA, dt);
  const p2 = satellite.propagate(satB, dt);
  if (!p1?.position || !p2?.position || !p1?.velocity || !p2?.velocity) return null;

  const dx = p1.position.x - p2.position.x;
  const dy = p1.position.y - p2.position.y;
  const dz = p1.position.z - p2.position.z;
  const missKm = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const dvx = p1.velocity.x - p2.velocity.x;
  const dvy = p1.velocity.y - p2.velocity.y;
  const dvz = p1.velocity.z - p2.velocity.z;
  const relVelKmS = Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz);
  const rKm = Math.sqrt(
    p1.position.x * p1.position.x + p1.position.y * p1.position.y + p1.position.z * p1.position.z
  );
  return { tcaMs, missKm, relVelKmS, altKm: rKm - R_EARTH };
}

function hashCell(ix, iy, iz) {
  return ((ix + 2048) * 4194304) + ((iy + 2048) * 1024) + (iz + 2048);
}

const tStartWall = Date.now();
const seenNorad = new Set();
const active = loadCsv(activeCsv, false, seenNorad);
const debris = loadCsv(debrisCsv, true, seenNorad);
const objects = [...active, ...debris];

if (objects.length < 2) {
  console.log('Not enough objects to screen conjunctions; skipping.');
  process.exit(0);
}

const n = objects.length;
const px = new Float64Array(n);
const py = new Float64Array(n);
const pz = new Float64Array(n);
const vx = new Float64Array(n);
const vy = new Float64Array(n);
const vz = new Float64Array(n);
const valid = new Uint8Array(n);

const startMs = Date.now();
const totalSteps = Math.floor((WINDOW_HOURS * 3600) / STEP_SEC);
const halfStepSec = STEP_SEC * 0.6;
const bestByPair = new Map();
let stepsDone = 0;

for (let s = 0; s <= totalSteps; s++) {
  if (Date.now() - tStartWall > TIME_BUDGET_MS) break;
  stepsDone++;

  const tMs = startMs + s * STEP_SEC * 1000;
  const simDate = new Date(tMs);
  const grid = new Map();

  for (let i = 0; i < n; i++) {
    const pv = satellite.propagate(objects[i].satrec, simDate);
    if (!pv?.position || !pv?.velocity || !Number.isFinite(pv.position.x)) {
      valid[i] = 0;
      continue;
    }
    const x = pv.position.x;
    const y = pv.position.y;
    const z = pv.position.z;
    px[i] = x;
    py[i] = y;
    pz[i] = z;
    vx[i] = pv.velocity.x;
    vy[i] = pv.velocity.y;
    vz[i] = pv.velocity.z;
    valid[i] = 1;

    const key = hashCell(Math.floor(x * INV_CELL), Math.floor(y * INV_CELL), Math.floor(z * INV_CELL));
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }

  for (let i = 0; i < n; i++) {
    if (!valid[i]) continue;
    const oi = objects[i];
    const cx = Math.floor(px[i] * INV_CELL);
    const cy = Math.floor(py[i] * INV_CELL);
    const cz = Math.floor(pz[i] * INV_CELL);

    for (let dxC = -1; dxC <= 1; dxC++) {
      for (let dyC = -1; dyC <= 1; dyC++) {
        for (let dzC = -1; dzC <= 1; dzC++) {
          const bucket = grid.get(hashCell(cx + dxC, cy + dyC, cz + dzC));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const j = bucket[k];
            if (j <= i) continue;
            const oj = objects[j];

            // Skip debris-vs-debris pairs so active satellites remain the focus
            if (oi.isDebris && oj.isDebris) continue;

            // Hoots perigee/apogee shell overlap filter
            if (oi.perigeeR > oj.apogeeR + 30 || oj.perigeeR > oi.apogeeR + 30) continue;

            const rx = px[j] - px[i];
            const ry = py[j] - py[i];
            const rz = pz[j] - pz[i];
            const rvx = vx[j] - vx[i];
            const rvy = vy[j] - vy[i];
            const rvz = vz[j] - vz[i];

            const rv2 = rvx * rvx + rvy * rvy + rvz * rvz;
            if (rv2 < 1e-6) continue;

            // Skip co-flying docked / same-launch batch mates
            if (oi.launchId && oi.launchId === oj.launchId && rv2 < MIN_SAME_LAUNCH_REL_VEL_KMS * MIN_SAME_LAUNCH_REL_VEL_KMS) {
              continue;
            }

            let dtLin = -(rx * rvx + ry * rvy + rz * rvz) / rv2;
            if (dtLin < -halfStepSec || dtLin > halfStepSec) continue;

            const mx = rx + rvx * dtLin;
            const my = ry + rvy * dtLin;
            const mz = rz + rvz * dtLin;
            const linDistSq = mx * mx + my * my + mz * mz;
            if (linDistSq > LINEAR_CANDIDATE_KM * LINEAR_CANDIDATE_KM) continue;

            const refined = refineTca(oi.satrec, oj.satrec, tMs + dtLin * 1000, 12000);
            if (!refined || refined.missKm > MAX_MISS_KM) continue;
            if (oi.launchId && oi.launchId === oj.launchId && refined.relVelKmS < MIN_SAME_LAUNCH_REL_VEL_KMS) {
              continue;
            }

            // Always put active satellite first (or lower NORAD ID first)
            const aFirst = !oi.isDebris && oj.isDebris ? true : oi.isDebris && !oj.isDebris ? false : oi.norad < oj.norad;
            const a = aFirst ? oi : oj;
            const b = aFirst ? oj : oi;
            const pairKey = `${Math.min(a.norad, b.norad)}-${Math.max(a.norad, b.norad)}`;
            const existing = bestByPair.get(pairKey);
            if (!existing || refined.missKm < existing.missKm) {
              bestByPair.set(pairKey, {
                noradA: a.norad,
                nameA: a.name,
                noradB: b.norad,
                nameB: b.name,
                debrisB: b.isDebris,
                tcaMs: refined.tcaMs,
                tcaIso: new Date(refined.tcaMs).toISOString(),
                missKm: Math.round(refined.missKm * 100) / 100,
                relVelKmS: Math.round(refined.relVelKmS * 100) / 100,
                altKm: Math.round(refined.altKm),
              });
            }
          }
        }
      }
    }
  }
}

const results = Array.from(bestByPair.values())
  .sort((a, b) => a.missKm - b.missKm)
  .slice(0, MAX_RESULTS);

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const payload = {
  generatedAt: new Date().toISOString(),
  windowHours: Math.round((stepsDone * STEP_SEC) / 360) / 10,
  screenedObjects: n,
  activeCount: active.length,
  debrisCount: debris.length,
  note: 'Approximate SGP4 screening from CelesTrak GP elements (~1-5 km uncertainty; not official collision probability).',
  conjunctions: results,
};
fs.writeFileSync(outPath, JSON.stringify(payload));
const elapsedSec = ((Date.now() - tStartWall) / 1000).toFixed(1);
console.log(
  `Screened ${n} objects across ${payload.windowHours}h in ${elapsedSec}s: found ${bestByPair.size} pairs < ${MAX_MISS_KM} km, saved top ${results.length} to ${path.basename(outPath)}`
);
