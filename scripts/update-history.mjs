/**
 * Merges the latest CelesTrak GP CSV snapshot (public/data/active.csv) into a
 * rolling 7-day per-NORAD orbital history (public/data/history.json).
 *
 * Tracks low-LEO objects (perigee < 550 km) and space stations so the published
 * file stays compact (~150-300 KB gzipped) while giving every visitor real
 * measured decay rates (km/day) instead of noisy single-epoch BSTAR alone.
 *
 * Format per NORAD ID:
 *   satellites[noradId] = [ [epochSec, perigeeKm, meanMotion], ... ]
 */
import fs from 'node:fs';
import path from 'node:path';

const MU_EARTH = 398600.4418;
const R_EARTH = 6378.137;
const RETENTION_DAYS = 7;
const RETENTION_SEC = RETENTION_DAYS * 86400;
const MAX_POINTS_PER_SAT = 48;
const MIN_EPOCH_GAP_SEC = 600; // ignore duplicate epochs within 10 minutes
const MAX_TRACKED_PERIGEE_KM = 550;

const csvPath = path.resolve(process.argv[2] || 'public/data/active.csv');
const historyPath = path.resolve(process.argv[3] || 'public/data/history.json');

function meanMotionToPerigeeKm(meanMotion, ecc) {
  const nRadSec = (meanMotion * 2 * Math.PI) / 86400;
  const aKm = Math.cbrt(MU_EARTH / (nRadSec * nRadSec));
  return aKm * (1 - Math.max(0, ecc)) - R_EARTH;
}

function isStationName(name) {
  const u = (name || '').toUpperCase();
  return (
    u.includes('ISS') ||
    u.includes('ZARYA') ||
    u.includes('TIANGONG') ||
    u.includes('TIANHE') ||
    u.includes('CSS')
  );
}

function loadExistingHistory(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.satellites === 'object' && parsed.satellites !== null) {
      return parsed.satellites;
    }
  } catch (err) {
    console.warn(`Could not parse existing history (${err.message}); starting fresh.`);
  }
  return {};
}

if (!fs.existsSync(csvPath)) {
  console.log(`CSV not found at ${csvPath}; skipping history update.`);
  process.exit(0);
}

const csvText = fs.readFileSync(csvPath, 'utf8');
const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
if (lines.length < 2) {
  console.log('CSV has no data rows; skipping history update.');
  process.exit(0);
}

const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
const idx = Object.fromEntries(headers.map((h, i) => [h, i]));
const required = ['OBJECT_NAME', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'NORAD_CAT_ID'];
if (!required.every((k) => k in idx)) {
  console.warn('CSV missing required OMM GP columns; skipping history update.');
  process.exit(0);
}

const satellites = loadExistingHistory(historyPath);
const nowSec = Math.floor(Date.now() / 1000);
const cutoffSec = nowSec - RETENTION_SEC;
let appended = 0;
let considered = 0;

for (let i = 1; i < lines.length; i++) {
  const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  if (cols.length < headers.length) continue;

  const norad = String(parseInt(cols[idx.NORAD_CAT_ID], 10));
  if (!norad || norad === 'NaN') continue;

  const meanMotion = parseFloat(cols[idx.MEAN_MOTION]);
  const ecc = parseFloat(cols[idx.ECCENTRICITY]);
  if (!Number.isFinite(meanMotion) || meanMotion <= 0 || !Number.isFinite(ecc)) continue;

  const perigeeKm = meanMotionToPerigeeKm(meanMotion, ecc);
  const name = cols[idx.OBJECT_NAME];
  if (perigeeKm > MAX_TRACKED_PERIGEE_KM && !isStationName(name) && !satellites[norad]) {
    continue;
  }

  const epochStr = cols[idx.EPOCH].endsWith('Z') ? cols[idx.EPOCH] : `${cols[idx.EPOCH]}Z`;
  const epochMs = Date.parse(epochStr);
  if (!Number.isFinite(epochMs)) continue;
  const epochSec = Math.round(epochMs / 1000);

  considered++;
  const arr = Array.isArray(satellites[norad]) ? satellites[norad] : [];
  const last = arr[arr.length - 1];
  if (!last || epochSec - last[0] >= MIN_EPOCH_GAP_SEC) {
    arr.push([epochSec, Math.round(perigeeKm * 10) / 10, Math.round(meanMotion * 1e6) / 1e6]);
    satellites[norad] = arr;
    appended++;
  }
}

// Prune old entries beyond retention window and drop empty/high-only series
let keptSats = 0;
for (const key of Object.keys(satellites)) {
  const arr = satellites[key]
    .filter((pt) => Array.isArray(pt) && pt.length >= 3 && pt[0] >= cutoffSec)
    .sort((a, b) => a[0] - b[0]);
  const trimmed = arr.length > MAX_POINTS_PER_SAT ? arr.slice(arr.length - MAX_POINTS_PER_SAT) : arr;
  if (trimmed.length === 0) {
    delete satellites[key];
  } else {
    satellites[key] = trimmed;
    keptSats++;
  }
}

fs.mkdirSync(path.dirname(historyPath), { recursive: true });
const payload = {
  updatedAt: new Date(nowSec * 1000).toISOString(),
  retentionDays: RETENTION_DAYS,
  maxPerigeeKm: MAX_TRACKED_PERIGEE_KM,
  satellites,
};
fs.writeFileSync(historyPath, JSON.stringify(payload));
const sizeKb = (fs.statSync(historyPath).size / 1024).toFixed(1);
console.log(
  `Updated ${path.basename(historyPath)}: ${keptSats} satellites tracked, ${appended} new points (${considered} evaluated), ${sizeKb} KB`
);
