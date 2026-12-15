import * as satellite from 'satellite.js';

const EARTH_RADIUS_KM = 6371.0;
const KM_TO_SCENE = 1 / EARTH_RADIUS_KM;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

let satrecs = [];

function evaluateLookAngles(satrec, date, observerGd) {
  const pv = satellite.propagate(satrec, date);
  if (!pv || !pv.position) return null;
  const gmst = satellite.gstime(date);
  const ecf = satellite.eciToEcf(pv.position, gmst);
  const look = satellite.ecfToLookAngles(observerGd, ecf);
  return {
    azimuthDeg: ((look.azimuth * RAD_TO_DEG) % 360 + 360) % 360,
    elevationDeg: look.elevation * RAD_TO_DEG,
    rangeKm: look.rangeSat,
  };
}

function refineCrossing(satrec, t0Ms, t1Ms, observerGd, minElevDeg) {
  let lo = t0Ms;
  let hi = t1Ms;
  const startAbove = (evaluateLookAngles(satrec, new Date(lo), observerGd)?.elevationDeg ?? -90) >= minElevDeg;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) * 0.5;
    const elev = evaluateLookAngles(satrec, new Date(mid), observerGd)?.elevationDeg ?? -90;
    if ((elev >= minElevDeg) === startAbove) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

function predictUpcomingPasses({ index, observer, startTimeMs, hours = 24, minElevDeg = 10, maxPasses = 5 }) {
  const satrec = satrecs[index];
  if (!satrec) return { passes: [], continuous: false };

  const observerGd = {
    longitude: observer.lon * DEG_TO_RAD,
    latitude: observer.lat * DEG_TO_RAD,
    height: (observer.altKm || 0.4),
  };

  // Check if geostationary/always-visible or never-visible at current time
  const startLook = evaluateLookAngles(satrec, new Date(startTimeMs), observerGd);
  const stepMs = 30 * 1000;
  const endTimeMs = startTimeMs + hours * 3600 * 1000;

  const passes = [];
  let inPass = false;
  let currentPass = null;
  let prevTimeMs = startTimeMs;
  let prevElev = startLook ? startLook.elevationDeg : -90;

  if (prevElev >= minElevDeg) {
    inPass = true;
    currentPass = {
      aosMs: startTimeMs,
      aosAzDeg: startLook.azimuthDeg,
      maxElevDeg: prevElev,
      maxTimeMs: startTimeMs,
      maxAzDeg: startLook.azimuthDeg,
      minRangeKm: startLook.rangeKm,
      inProgress: true,
    };
  }

  for (let t = startTimeMs + stepMs; t <= endTimeMs; t += stepMs) {
    const look = evaluateLookAngles(satrec, new Date(t), observerGd);
    if (!look) continue;
    const elev = look.elevationDeg;

    if (!inPass && elev >= minElevDeg) {
      const aosMs = refineCrossing(satrec, prevTimeMs, t, observerGd, minElevDeg);
      const aosLook = evaluateLookAngles(satrec, new Date(aosMs), observerGd) || look;
      inPass = true;
      currentPass = {
        aosMs,
        aosAzDeg: aosLook.azimuthDeg,
        maxElevDeg: elev,
        maxTimeMs: t,
        maxAzDeg: look.azimuthDeg,
        minRangeKm: look.rangeKm,
        inProgress: false,
      };
    } else if (inPass && elev >= minElevDeg) {
      if (elev > currentPass.maxElevDeg) {
        currentPass.maxElevDeg = elev;
        currentPass.maxTimeMs = t;
        currentPass.maxAzDeg = look.azimuthDeg;
        currentPass.minRangeKm = look.rangeKm;
      }
    } else if (inPass && elev < minElevDeg) {
      const losMs = refineCrossing(satrec, prevTimeMs, t, observerGd, minElevDeg);
      const losLook = evaluateLookAngles(satrec, new Date(losMs), observerGd) || look;
      // Refine max elevation around maxTimeMs in 5s increments
      for (let dt = -25000; dt <= 25000; dt += 5000) {
        const probe = evaluateLookAngles(satrec, new Date(currentPass.maxTimeMs + dt), observerGd);
        if (probe && probe.elevationDeg > currentPass.maxElevDeg) {
          currentPass.maxElevDeg = probe.elevationDeg;
          currentPass.maxTimeMs = currentPass.maxTimeMs + dt;
          currentPass.maxAzDeg = probe.azimuthDeg;
          currentPass.minRangeKm = probe.rangeKm;
        }
      }
      currentPass.losMs = losMs;
      currentPass.losAzDeg = losLook.azimuthDeg;
      currentPass.durationSec = Math.max(0, Math.round((losMs - currentPass.aosMs) / 1000));
      passes.push(currentPass);
      inPass = false;
      currentPass = null;
      if (passes.length >= maxPasses) break;
    }

    prevTimeMs = t;
    prevElev = elev;
  }

  // Handle continuous visibility (e.g. visible GEO satellite)
  if (inPass && currentPass && passes.length === 0 && currentPass.inProgress) {
    return {
      continuous: true,
      passes: [
        {
          ...currentPass,
          losMs: endTimeMs,
          losAzDeg: currentPass.maxAzDeg,
          durationSec: Math.round((endTimeMs - currentPass.aosMs) / 1000),
        },
      ],
    };
  }

  return { passes, continuous: false };
}

self.onmessage = (event) => {
  const msg = event.data;

  if (msg.type === 'init') {
    const omms = msg.omms || [];
    satrecs = new Array(omms.length);
    let valid = 0;
    for (let i = 0; i < omms.length; i++) {
      try {
        const rec = satellite.json2satrec(omms[i]);
        satrecs[i] = rec && !rec.error ? rec : null;
        if (satrecs[i]) valid++;
      } catch {
        satrecs[i] = null;
      }
    }
    self.postMessage({ type: 'ready', count: omms.length, valid });
    return;
  }

  if (msg.type === 'propagate') {
    const t0 = performance.now();
    const { simTimeMs, frame } = msg;
    const simDate = new Date(simTimeMs);
    const gmst = satellite.gstime(simDate);
    const n = satrecs.length;

    const positions = new Float32Array(n * 3);
    const validFlags = new Uint8Array(n);
    const isEcef = frame === 'ecef';

    for (let i = 0; i < n; i++) {
      const rec = satrecs[i];
      if (!rec) continue;
      const pv = satellite.propagate(rec, simDate);
      if (!pv || !pv.position) continue;
      const posKm = isEcef ? satellite.eciToEcf(pv.position, gmst) : pv.position;
      if (!Number.isFinite(posKm.x)) continue;

      const base = i * 3;
      positions[base] = posKm.x * KM_TO_SCENE;
      positions[base + 1] = posKm.z * KM_TO_SCENE;
      positions[base + 2] = -posKm.y * KM_TO_SCENE;
      validFlags[i] = 1;
    }

    const propagateMs = performance.now() - t0;
    self.postMessage(
      {
        type: 'positions',
        simTimeMs,
        positions,
        validFlags,
        propagateMs,
      },
      [positions.buffer, validFlags.buffer]
    );
    return;
  }

  if (msg.type === 'predictPasses') {
    const result = predictUpcomingPasses(msg);
    self.postMessage({
      type: 'passes',
      requestId: msg.requestId,
      index: msg.index,
      ...result,
    });
  }
};
