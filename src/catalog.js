import * as satellite from 'satellite.js';

export const CATEGORY_META = {
  stations: { label: 'Space Stations', color: 0xf47264, hex: '#f47264', size: 2.1 },
  leo: { label: 'LEO Comms', color: 0x58c4dc, hex: '#58c4dc', size: 0.92 },
  gnss: { label: 'GNSS / MEO', color: 0xf2c14e, hex: '#f2c14e', size: 1.45 },
  geo: { label: 'GEO Belt', color: 0x7dd3a8, hex: '#7dd3a8', size: 1.4 },
  science: { label: 'Science & EO', color: 0xe6edf5, hex: '#e6edf5', size: 1.25 },
  debris: { label: 'Debris', color: 0xb08a94, hex: '#b08a94', size: 0.62 },
};

const MU_EARTH = 398600.4418;
const R_EARTH = 6378.137;

function altitudeToMeanMotion(altKm) {
  const a = R_EARTH + altKm;
  const periodSec = 2 * Math.PI * Math.sqrt((a * a * a) / MU_EARTH);
  return 86400 / periodSec;
}

function meanMotionToSemiMajorAxisKm(meanMotion) {
  const nRadSec = (meanMotion * 2 * Math.PI) / 86400;
  return Math.cbrt(MU_EARTH / (nRadSec * nRadSec));
}

export function isDecayingOrbit({ category, perigeeKm, meanAltKm, bstar }) {
  if (category === 'debris') return false;
  if (category === 'stations') return perigeeKm < 340;
  return perigeeKm < 385 || (meanAltKm < 430 && Math.abs(bstar) >= 0.0006);
}

function makeOmmRecord({
  name,
  cospar,
  norad,
  epochIso,
  altKm,
  meanMotion,
  ecc = 0.0002,
  inc,
  raan,
  argp = 0,
  ma = 0,
  bstar = 0.00004,
}) {
  return {
    OBJECT_NAME: name,
    OBJECT_ID: cospar,
    EPOCH: epochIso,
    MEAN_MOTION: meanMotion ?? altitudeToMeanMotion(altKm),
    ECCENTRICITY: ecc,
    INCLINATION: inc,
    RA_OF_ASC_NODE: ((raan % 360) + 360) % 360,
    ARG_OF_PERICENTER: ((argp % 360) + 360) % 360,
    MEAN_ANOMALY: ((ma % 360) + 360) % 360,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: norad,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 12000,
    BSTAR: bstar,
    MEAN_MOTION_DOT: 0.000012,
    MEAN_MOTION_DDOT: 0,
  };
}

export function classifySatellite(name, meanMotion, ecc) {
  const upper = (name || '').toUpperCase();
  if (
    upper.includes('ISS') ||
    upper.includes('ZARYA') ||
    upper.includes('TIANGONG') ||
    upper.includes('TIANHE') ||
    upper.includes('CSS')
  ) {
    return 'stations';
  }
  if (
    upper.includes('GPS') ||
    upper.includes('NAVSTAR') ||
    upper.includes('GALILEO') ||
    upper.includes('GSAT') ||
    upper.includes('GLONASS') ||
    upper.includes('BEIDOU')
  ) {
    return 'gnss';
  }
  if (meanMotion >= 0.92 && meanMotion <= 1.08 && ecc < 0.05) {
    return 'geo';
  }
  if (meanMotion >= 1.5 && meanMotion <= 2.5 && ecc < 0.05) {
    return 'gnss';
  }
  if (
    upper.includes('STARLINK') ||
    upper.includes('ONEWEB') ||
    upper.includes('IRIDIUM') ||
    upper.includes('KUIPER') ||
    upper.includes('QIANFAN') ||
    upper.includes('ORBCOMM') ||
    upper.includes('GLOBALSTAR')
  ) {
    return 'leo';
  }
  if (
    upper.includes('HST') ||
    upper.includes('HUBBLE') ||
    upper.includes('NOAA') ||
    upper.includes('SENTINEL') ||
    upper.includes('LANDSAT') ||
    upper.includes('TERRA') ||
    upper.includes('AQUA') ||
    upper.includes('METOP') ||
    upper.includes('SWOT') ||
    upper.includes('JASON') ||
    upper.includes('CRYOSAT') ||
    upper.includes('SUOMI') ||
    upper.includes('FLOCK') ||
    upper.includes('EO-')
  ) {
    return 'science';
  }
  return meanMotion > 11.2 ? 'leo' : 'science';
}

function buildMetadataEntry(omm, explicitCategory = null) {
  const meanMotion = Number(omm.MEAN_MOTION);
  const ecc = Number(omm.ECCENTRICITY);
  if (!Number.isFinite(meanMotion) || meanMotion <= 0) return null;
  const category = explicitCategory || classifySatellite(omm.OBJECT_NAME, meanMotion, ecc);
  const aKm = meanMotionToSemiMajorAxisKm(meanMotion);
  const meanAltKm = aKm - R_EARTH;
  const perigeeKm = aKm * (1 - Math.max(0, ecc)) - R_EARTH;
  const bstar = Number(omm.BSTAR) || 0;
  const isDecaying = isDecayingOrbit({ category, perigeeKm, meanAltKm, bstar });
  return {
    name: String(omm.OBJECT_NAME || `SAT-${omm.NORAD_CAT_ID}`).trim(),
    cospar: String(omm.OBJECT_ID || '—').trim(),
    norad: Number(omm.NORAD_CAT_ID),
    category,
    inclinationDeg: Number(omm.INCLINATION),
    eccentricity: ecc,
    meanMotion,
    periodMin: 1440 / meanMotion,
    meanAltKm,
    perigeeKm,
    bstar,
    isDecaying,
    omm,
  };
}

/**
 * Generates a realistic 10,000+ active-satellite SGP4 catalog representing
 * real orbital regimes: Space Stations, Science/EO, GNSS MEO, Clarke GEO belt,
 * and LEO broadband mega-constellations (Starlink Gen1/Gen2, Kuiper, OneWeb, Qianfan, Iridium).
 */
export function generateSeedCatalog(referenceDate = new Date()) {
  const epochIso = referenceDate.toISOString().replace('Z', '000');
  const entries = [];
  const push = (omm, cat) => {
    const e = buildMetadataEntry(omm, cat);
    if (e) entries.push(e);
  };

  // 1. Space Stations (6)
  const stations = [
    { name: 'ISS (ZARYA)', cospar: '1998-067A', norad: 25544, altKm: 418, inc: 51.6416, raan: 215.4, argp: 118.2, ma: 42.0, ecc: 0.00062, bstar: 0.000105 },
    { name: 'CSS (TIANGONG)', cospar: '2021-035A', norad: 48274, altKm: 391, inc: 41.474, raan: 84.2, argp: 204.5, ma: 195.0, ecc: 0.00048, bstar: 0.00012 },
    { name: 'CREW DRAGON-9', cospar: '2024-175A', norad: 61452, altKm: 421, inc: 51.642, raan: 216.1, argp: 117.8, ma: 41.2, ecc: 0.0006, bstar: 0.0001 },
    { name: 'SHENZHOU-19', cospar: '2024-196A', norad: 61685, altKm: 393, inc: 41.475, raan: 84.8, argp: 203.9, ma: 194.4, ecc: 0.0005, bstar: 0.00011 },
    { name: 'PROGRESS MS-29', cospar: '2024-212A', norad: 61904, altKm: 419, inc: 51.64, raan: 215.8, argp: 118.0, ma: 43.1, ecc: 0.00061, bstar: 0.0001 },
    { name: 'CYGNUS NG-21', cospar: '2024-139A', norad: 60388, altKm: 416, inc: 51.64, raan: 214.9, argp: 118.6, ma: 40.5, ecc: 0.00058, bstar: 0.00011 },
  ];
  for (const s of stations) push(makeOmmRecord({ ...s, epochIso }), 'stations');

  // 2. Science & Earth Observation (520)
  const scienceList = [
    { name: 'HST (HUBBLE)', cospar: '1990-037B', norad: 20580, altKm: 522, inc: 28.469, raan: 142.3, argp: 72.1, ma: 288.0, ecc: 0.00028 },
    { name: 'NOAA-20 (JPSS-1)', cospar: '2017-073A', norad: 43013, altKm: 827, inc: 98.74, raan: 298.5, argp: 68.4, ma: 112.0, ecc: 0.00015 },
    { name: 'NOAA-21 (JPSS-2)', cospar: '2022-150A', norad: 54234, altKm: 828, inc: 98.73, raan: 298.5, argp: 71.2, ma: 292.0, ecc: 0.00014 },
    { name: 'SUOMI NPP', cospar: '2011-061A', norad: 37849, altKm: 829, inc: 98.71, raan: 298.2, argp: 65.0, ma: 202.0, ecc: 0.00016 },
    { name: 'TERRA', cospar: '1999-068A', norad: 25994, altKm: 697, inc: 98.18, raan: 48.2, argp: 90.1, ma: 15.0, ecc: 0.00012 },
    { name: 'AQUA', cospar: '2002-022A', norad: 27424, altKm: 702, inc: 98.22, raan: 312.6, argp: 86.4, ma: 185.0, ecc: 0.00013 },
    { name: 'LANDSAT 9', cospar: '2021-088A', norad: 49260, altKm: 705, inc: 98.21, raan: 52.8, argp: 88.2, ma: 135.0, ecc: 0.00011 },
    { name: 'LANDSAT 8', cospar: '2013-008A', norad: 39084, altKm: 705, inc: 98.22, raan: 52.8, argp: 89.4, ma: 315.0, ecc: 0.00012 },
    { name: 'SENTINEL-2A', cospar: '2015-028A', norad: 40697, altKm: 786, inc: 98.57, raan: 64.0, argp: 91.0, ma: 45.0, ecc: 0.00013 },
    { name: 'SENTINEL-2B', cospar: '2017-013A', norad: 42063, altKm: 786, inc: 98.57, raan: 64.0, argp: 91.0, ma: 225.0, ecc: 0.00013 },
    { name: 'SENTINEL-1A', cospar: '2014-016A', norad: 39634, altKm: 693, inc: 98.18, raan: 356.0, argp: 90.0, ma: 70.0, ecc: 0.00014 },
    { name: 'SENTINEL-3A', cospar: '2016-011A', norad: 41335, altKm: 808, inc: 98.65, raan: 59.5, argp: 88.0, ma: 158.0, ecc: 0.00012 },
    { name: 'SENTINEL-6A', cospar: '2020-086A', norad: 46984, altKm: 1336, inc: 66.04, raan: 175.4, argp: 270.0, ma: 94.0, ecc: 0.00075 },
    { name: 'JASON-3', cospar: '2016-002A', norad: 41240, altKm: 1336, inc: 66.04, raan: 175.4, argp: 270.0, ma: 274.0, ecc: 0.00074 },
    { name: 'SWOT', cospar: '2022-173A', norad: 54754, altKm: 891, inc: 77.6, raan: 122.0, argp: 90.0, ma: 310.0, ecc: 0.0002 },
    { name: 'METOP-C', cospar: '2018-087A', norad: 43689, altKm: 827, inc: 98.7, raan: 38.4, argp: 84.0, ma: 244.0, ecc: 0.00015 },
    { name: 'CRYOSAT-2', cospar: '2010-013A', norad: 36508, altKm: 720, inc: 92.02, raan: 192.0, argp: 90.0, ma: 120.0, ecc: 0.0012 },
    { name: 'ICESAT-2', cospar: '2018-070A', norad: 43613, altKm: 496, inc: 92.0, raan: 22.0, argp: 90.0, ma: 256.0, ecc: 0.0002 },
    { name: 'GRACE-FO 1', cospar: '2018-047A', norad: 43476, altKm: 490, inc: 89.0, raan: 108.0, argp: 90.0, ma: 12.0, ecc: 0.0015 },
    { name: 'GRACE-FO 2', cospar: '2018-047B', norad: 43477, altKm: 490, inc: 89.0, raan: 108.0, argp: 90.0, ma: 14.0, ecc: 0.0015 },
  ];
  for (const s of scienceList) push(makeOmmRecord({ ...s, epochIso }), 'science');

  // Sun-Synchronous EO constellations (Planet Flock / Spire / Weather CubeSats — 500 satellites)
  for (let i = 0; i < 500; i++) {
    const plane = i % 16;
    const altKm = 485 + (plane % 5) * 68 + (i % 7) * 9;
    const prefix = i < 240 ? 'FLOCK 4Y' : i < 400 ? 'LEMUR-2' : 'EO-SSO';
    push(
      makeOmmRecord({
        name: `${prefix}-${String(i + 1).padStart(3, '0')}`,
        cospar: `2024-${String(10 + (i % 190)).padStart(3, '0')}A`,
        norad: 56000 + i,
        epochIso,
        altKm,
        inc: 97.35 + (altKm - 480) * 0.0036,
        raan: plane * 22.5 + (i % 3) * 4.2,
        argp: 90,
        ma: ((i * 37.9) + plane * 11.3) % 360,
        ecc: 0.00022,
      }),
      'science'
    );
  }

  // 3. GNSS / MEO Constellations (138)
  let gnssId = 40001;
  for (let p = 0; p < 6; p++) {
    for (let s = 0; s < 5; s++) {
      const prn = p * 5 + s + 1;
      push(
        makeOmmRecord({
          name: `GPS BIII-${String(prn).padStart(2, '0')} (PRN ${String(prn).padStart(2, '0')})`,
          cospar: `2020-${String(prn).padStart(3, '0')}A`,
          norad: gnssId++,
          epochIso,
          meanMotion: 2.00563,
          inc: 55.2,
          raan: p * 60 + 18,
          argp: 24,
          ma: s * 72 + p * 17,
          ecc: 0.004,
          bstar: 0,
        }),
        'gnss'
      );
    }
  }
  for (let p = 0; p < 3; p++) {
    for (let s = 0; s < 10; s++) {
      const idx = p * 10 + s + 1;
      push(
        makeOmmRecord({
          name: `GALILEO-${String(idx).padStart(2, '0')} (GSAT02${String(idx).padStart(2, '0')})`,
          cospar: `2021-${String(idx).padStart(3, '0')}B`,
          norad: gnssId++,
          epochIso,
          meanMotion: 1.70475,
          inc: 56.0,
          raan: p * 120 + 77,
          argp: 30,
          ma: s * 36 + p * 13.3,
          ecc: 0.0003,
          bstar: 0,
        }),
        'gnss'
      );
    }
  }
  for (let p = 0; p < 3; p++) {
    for (let s = 0; s < 8; s++) {
      const idx = p * 8 + s + 1;
      push(
        makeOmmRecord({
          name: `GLONASS-K ${String(idx).padStart(2, '0')}`,
          cospar: `2019-${String(idx).padStart(3, '0')}A`,
          norad: gnssId++,
          epochIso,
          meanMotion: 2.13102,
          inc: 64.8,
          raan: p * 120 + 35,
          argp: 15,
          ma: s * 45 + p * 15,
          ecc: 0.001,
          bstar: 0,
        }),
        'gnss'
      );
    }
  }
  for (let p = 0; p < 3; p++) {
    for (let s = 0; s < 10; s++) {
      const idx = p * 10 + s + 1;
      push(
        makeOmmRecord({
          name: `BEIDOU-3 M${idx}`,
          cospar: `2022-${String(idx).padStart(3, '0')}C`,
          norad: gnssId++,
          epochIso,
          meanMotion: 1.86231,
          inc: 55.0,
          raan: p * 120 + 100,
          argp: 0,
          ma: s * 36 + p * 15,
          ecc: 0.0005,
          bstar: 0,
        }),
        'gnss'
      );
    }
  }
  // O3b mPOWER Equatorial MEO (24 satellites at 8,062 km)
  for (let i = 0; i < 24; i++) {
    push(
      makeOmmRecord({
        name: `O3B MPOWER-${String(i + 1).padStart(2, '0')}`,
        cospar: `2023-${String(140 + i).padStart(3, '0')}A`,
        norad: gnssId++,
        epochIso,
        altKm: 8062,
        inc: 0.06,
        raan: (i / 24) * 360,
        argp: 0,
        ma: 0,
        ecc: 0.0002,
        bstar: 0,
      }),
      'gnss'
    );
  }

  // 4. Geostationary Belt (~460 satellites)
  const gmstDeg = (satellite.gstime(referenceDate) * 180) / Math.PI;
  const namedGeo = [
    { name: 'GOES-18 (WEST)', cospar: '2022-021A', norad: 51850, lonDeg: -137.0, inc: 0.04 },
    { name: 'GOES-16 (EAST)', cospar: '2016-071A', norad: 41866, lonDeg: -75.2, inc: 0.05 },
    { name: 'METEOSAT-12 (MTG-I1)', cospar: '2022-170C', norad: 54743, lonDeg: 0.0, inc: 0.12 },
    { name: 'METEOSAT-11', cospar: '2015-034A', norad: 40732, lonDeg: 9.5, inc: 1.2 },
    { name: 'HIMAWARI-9', cospar: '2016-064A', norad: 41836, lonDeg: 140.7, inc: 0.06 },
    { name: 'INSAT-3DS', cospar: '2024-033A', norad: 58991, lonDeg: 82.0, inc: 0.08 },
    { name: 'FENGYUN-4B', cospar: '2021-047A', norad: 48808, lonDeg: 105.0, inc: 0.1 },
    { name: 'SES-17', cospar: '2021-095B', norad: 49333, lonDeg: -67.1, inc: 0.05 },
    { name: 'ASTRA 1P', cospar: '2024-114A', norad: 60098, lonDeg: 19.2, inc: 0.03 },
    { name: 'EUTELSAT HOTBIRD 13F', cospar: '2022-134A', norad: 54048, lonDeg: 13.0, inc: 0.04 },
    { name: 'INTELSAT 40E', cospar: '2023-052A', norad: 56174, lonDeg: -91.0, inc: 0.05 },
    { name: 'VIASAT-3 AMERICAS', cospar: '2023-060A', norad: 56370, lonDeg: -88.9, inc: 0.08 },
  ];
  for (const g of namedGeo) {
    push(
      makeOmmRecord({
        name: g.name,
        cospar: g.cospar,
        norad: g.norad,
        epochIso,
        meanMotion: 1.002708,
        inc: g.inc,
        raan: gmstDeg + g.lonDeg,
        argp: 0,
        ma: 0,
        ecc: 0.0002,
        bstar: 0,
      }),
      'geo'
    );
  }

  for (let i = 0; i < 450; i++) {
    const lonDeg = -180 + (i / 450) * 360 + ((i * 7) % 5) * 0.15;
    const inc = i % 6 === 0 ? 2.1 + (i % 5) * 1.4 : 0.05 + (i % 4) * 0.06;
    const argp = (i * 29) % 360;
    push(
      makeOmmRecord({
        name: `GEO-COMMS-${String(i + 1).padStart(3, '0')}`,
        cospar: `2021-${String(200 + (i % 250)).padStart(3, '0')}A`,
        norad: 51000 + i,
        epochIso,
        meanMotion: 1.002708,
        inc,
        raan: gmstDeg + lonDeg,
        argp,
        ma: (360 - argp) % 360,
        ecc: 0.00025,
        bstar: 0,
      }),
      'geo'
    );
  }

  // 5. LEO Mega-Constellations (~9,120 satellites -> total catalog ~10,250 active satellites!)
  let leoId = 70000;

  const addWalkerShell = ({ prefix, planes, perPlane, altKm, inc, raanSpan = 360, raanOffset = 0, phaseStep = 11.2, altSpread = 3 }) => {
    let count = 0;
    for (let p = 0; p < planes; p++) {
      for (let s = 0; s < perPlane; s++) {
        count++;
        push(
          makeOmmRecord({
            name: `${prefix}-${String(count).padStart(4, '0')}`,
            cospar: `2024-${String((p % 90) + 1).padStart(3, '0')}A`,
            norad: leoId++,
            epochIso,
            altKm: altKm + (p % 3) * altSpread,
            inc,
            raan: raanOffset + (p / planes) * raanSpan,
            argp: 90,
            ma: (s / perPlane) * 360 + p * phaseStep,
            ecc: 0.00014,
          }),
          'leo'
        );
      }
    }
  };

  // Starlink Gen1 Shell 1 (53.05 deg, 550 km): 72 x 22 = 1,584
  addWalkerShell({ prefix: 'STARLINK-G1', planes: 72, perPlane: 22, altKm: 550, inc: 53.05, phaseStep: 5.0 });
  // Starlink Gen1 Shell 4 (53.22 deg, 540 km): 72 x 22 = 1,584
  addWalkerShell({ prefix: 'STARLINK-G4', planes: 72, perPlane: 22, altKm: 540, inc: 53.22, raanOffset: 2.5, phaseStep: 7.5 });
  // Starlink Gen2 Shell (43.0 deg, 530 km): 60 x 36 = 2,160
  addWalkerShell({ prefix: 'STARLINK-G2', planes: 60, perPlane: 36, altKm: 530, inc: 43.0, raanOffset: 4.0, phaseStep: 9.0 });
  // Starlink Gen2 Low Shell (33.0 deg, 480 km): 36 x 28 = 1,008
  addWalkerShell({ prefix: 'STARLINK-33', planes: 36, perPlane: 28, altKm: 480, inc: 33.0, raanOffset: 8.0, phaseStep: 12.0 });
  // Starlink High-Inclination (70.0 deg, 570 km): 36 x 20 = 720
  addWalkerShell({ prefix: 'STARLINK-70', planes: 36, perPlane: 20, altKm: 570, inc: 70.0, phaseStep: 10.0 });
  // Starlink Polar Shell (97.6 deg, 560 km): 12 x 30 = 360
  addWalkerShell({ prefix: 'STARLINK-POLAR', planes: 12, perPlane: 30, altKm: 560, inc: 97.6, phaseStep: 15.0 });
  // Project Kuiper Shell (51.9 deg, 630 km): 34 x 24 = 816
  addWalkerShell({ prefix: 'KUIPER', planes: 34, perPlane: 24, altKm: 630, inc: 51.9, raanOffset: 11.0, phaseStep: 8.5 });
  // OneWeb Polar Shell (87.9 deg, 1,200 km): 18 x 36 = 648
  addWalkerShell({ prefix: 'ONEWEB', planes: 18, perPlane: 36, altKm: 1200, inc: 87.9, raanSpan: 180, phaseStep: 13.5, altSpread: 5 });
  // Qianfan / G60 Shell (89.0 deg, 1,070 km): 12 x 16 = 192
  addWalkerShell({ prefix: 'QIANFAN', planes: 12, perPlane: 16, altKm: 1070, inc: 89.0, raanSpan: 180, raanOffset: 7.5, phaseStep: 17.0 });
  // Iridium NEXT (86.4 deg, 780 km): 6 x 11 = 66
  addWalkerShell({ prefix: 'IRIDIUM', planes: 6, perPlane: 11, altKm: 780, inc: 86.4, raanSpan: 189.6, phaseStep: 16.3, altSpread: 2 });

  // Lowering / deorbiting LEO satellites (270–375 km, elevated atmospheric drag BSTAR)
  for (let i = 0; i < 120; i++) {
    const altKm = 272 + (i % 21) * 5;
    const bstar = 0.0009 + ((380 - altKm) / 110) * 0.0038;
    push(
      makeOmmRecord({
        name: `STARLINK-DEORBIT-${String(i + 1).padStart(3, '0')}`,
        cospar: `2021-${String(10 + (i % 80)).padStart(3, '0')}A`,
        norad: leoId++,
        epochIso,
        altKm,
        inc: i % 3 === 0 ? 43.0 : 53.2,
        raan: (i * 19.7) % 360,
        argp: (i * 23.1) % 360,
        ma: (i * 41.3) % 360,
        ecc: 0.00045 + (i % 5) * 0.00025,
        bstar,
      }),
      'leo'
    );
  }

  return entries;
}

/**
 * Parses an official CelesTrak GP CSV file (FORMAT=csv) into catalog metadata + OMM records.
 */
export function parseCelesTrakCsv(csvText, maxCount = 15000, explicitCategory = null) {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const idx = Object.fromEntries(headers.map((h, i) => [h, i]));

  const required = ['OBJECT_NAME', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'NORAD_CAT_ID'];
  if (!required.every((k) => k in idx)) {
    throw new Error('CSV is missing required CelesTrak OMM GP columns.');
  }

  const entries = [];
  const seenNorad = new Set();
  const limit = Math.min(lines.length, maxCount + 1);
  for (let i = 1; i < limit; i++) {
    const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < headers.length) continue;

    const noradId = parseInt(cols[idx.NORAD_CAT_ID], 10);
    if (Number.isFinite(noradId)) {
      if (seenNorad.has(noradId)) continue;
      seenNorad.add(noradId);
    }

    const omm = {
      OBJECT_NAME: cols[idx.OBJECT_NAME],
      OBJECT_ID: idx.OBJECT_ID !== undefined ? cols[idx.OBJECT_ID] : '',
      EPOCH: cols[idx.EPOCH],
      MEAN_MOTION: parseFloat(cols[idx.MEAN_MOTION]),
      ECCENTRICITY: parseFloat(cols[idx.ECCENTRICITY]),
      INCLINATION: parseFloat(cols[idx.INCLINATION]),
      RA_OF_ASC_NODE: parseFloat(cols[idx.RA_OF_ASC_NODE]),
      ARG_OF_PERICENTER: parseFloat(cols[idx.ARG_OF_PERICENTER]),
      MEAN_ANOMALY: parseFloat(cols[idx.MEAN_ANOMALY]),
      EPHEMERIS_TYPE: idx.EPHEMERIS_TYPE !== undefined ? parseInt(cols[idx.EPHEMERIS_TYPE], 10) || 0 : 0,
      CLASSIFICATION_TYPE: idx.CLASSIFICATION_TYPE !== undefined ? cols[idx.CLASSIFICATION_TYPE] || 'U' : 'U',
      NORAD_CAT_ID: noradId,
      ELEMENT_SET_NO: idx.ELEMENT_SET_NO !== undefined ? parseInt(cols[idx.ELEMENT_SET_NO], 10) || 999 : 999,
      REV_AT_EPOCH: idx.REV_AT_EPOCH !== undefined ? parseInt(cols[idx.REV_AT_EPOCH], 10) || 0 : 0,
      BSTAR: idx.BSTAR !== undefined ? parseFloat(cols[idx.BSTAR]) || 0 : 0,
      MEAN_MOTION_DOT: idx.MEAN_MOTION_DOT !== undefined ? parseFloat(cols[idx.MEAN_MOTION_DOT]) || 0 : 0,
      MEAN_MOTION_DDOT: idx.MEAN_MOTION_DDOT !== undefined ? parseFloat(cols[idx.MEAN_MOTION_DDOT]) || 0 : 0,
    };

    const entry = buildMetadataEntry(omm, explicitCategory);
    if (entry) {
      if (explicitCategory === 'debris') entry.isDebris = true;
      entries.push(entry);
    }
  }
  return entries;
}

export async function fetchStaticSnapshot() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('./data/active.csv', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const csv = await res.text();
    const entries = parseCelesTrakCsv(csv);
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

export async function fetchLiveCelesTrak(group = 'active') {
  const endpoints = [
    ...(group === 'active' ? ['./data/active.csv'] : []),
    `/api/celestrak?group=${encodeURIComponent(group)}`,
    `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=csv`,
  ];

  let lastError = 'Unreachable';
  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const csv = await res.text();
      const entries = parseCelesTrakCsv(csv);
      if (entries.length > 0) return entries;
    } catch (err) {
      lastError = err?.name === 'AbortError' ? 'Connection timed out' : err?.message || 'Fetch error';
    }
  }
  throw new Error(lastError);
}

/**
 * Fetches the rolling 7-day per-NORAD orbital history generated by GitHub Actions.
 */
export async function fetchOrbitHistory() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('./data/history.json', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.satellites === 'object' ? data : null;
  } catch {
    return null;
  }
}

/**
 * Computes least-squares perigee decay rate (km/day) from compact history tuples:
 *   [ [epochSec, perigeeKm, meanMotion], ... ]
 */
export function computeDecayTrend(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const spanDays = (last[0] - first[0]) / 86400;
  if (spanDays < 0.2) return null; // need at least ~5 hours to estimate a rate

  const t0 = first[0];
  let sumT = 0;
  let sumY = 0;
  let sumTT = 0;
  let sumTY = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const t = (points[i][0] - t0) / 86400;
    const y = points[i][1];
    sumT += t;
    sumY += y;
    sumTT += t * t;
    sumTY += t * y;
  }
  const denom = n * sumTT - sumT * sumT;
  const kmPerDay = denom > 1e-9 ? (n * sumTY - sumT * sumY) / denom : 0;

  return {
    kmPerDay,
    spanDays,
    deltaKm: last[1] - first[1],
    firstPerigeeKm: first[1],
    lastPerigeeKm: last[1],
    deltaMeanMotion: last[2] - first[2],
    points,
  };
}

/**
 * Applies rolling history trends to a catalog in place, replacing the noisy
 * single-epoch BSTAR heuristic with measured perigee decay rates once enough
 * epochs exist.
 */
export function applyOrbitHistory(catalog, history) {
  const map = history?.satellites;
  if (!map || !Array.isArray(catalog)) return 0;

  let matched = 0;
  for (const sat of catalog) {
    const pts = map[String(sat.norad)];
    if (!Array.isArray(pts) || pts.length === 0) {
      sat.trend = null;
      sat.historyCount = 0;
      continue;
    }
    matched++;
    sat.historyCount = pts.length;
    const trend = computeDecayTrend(pts);
    sat.trend = trend;

    if (trend && trend.spanDays >= 0.25) {
      if (sat.category === 'stations') {
        sat.isDecaying = sat.perigeeKm < 340 || trend.kmPerDay <= -1.0;
      } else if (trend.kmPerDay >= 0.35 && sat.perigeeKm >= 385) {
        // Actively raising orbit — ignore noisy BSTAR spikes
        sat.isDecaying = false;
      } else {
        sat.isDecaying = sat.perigeeKm < 385 || trend.kmPerDay <= -0.5;
      }
    }
  }
  return matched;
}

const DEBRIS_GROUPS = [
  'fengyun-1c-debris',
  'cosmos-2251-debris',
  'iridium-33-debris',
  'cosmos-1408-debris',
];

/**
 * Generates a lightweight offline fallback representing the 4 major tracked
 * LEO fragmentation debris clouds if CelesTrak debris snapshots are unavailable.
 */
export function generateDebrisSeedCatalog(referenceDate = new Date()) {
  const epochIso = referenceDate.toISOString().replace('Z', '000');
  const clouds = [
    { prefix: 'FENGYUN 1C DEB', cospar: '1999-025', count: 1400, altKm: 850, altSpread: 260, inc: 98.9, incSpread: 2.2, startId: 90001 },
    { prefix: 'COSMOS 2251 DEB', cospar: '1993-036', count: 650, altKm: 790, altSpread: 220, inc: 74.0, incSpread: 1.8, startId: 92001 },
    { prefix: 'IRIDIUM 33 DEB', cospar: '1997-051', count: 220, altKm: 780, altSpread: 140, inc: 86.4, incSpread: 1.2, startId: 93001 },
    { prefix: 'COSMOS 1408 DEB', cospar: '1982-092', count: 180, altKm: 490, altSpread: 120, inc: 82.6, incSpread: 1.0, startId: 94001 },
  ];
  const entries = [];
  for (const c of clouds) {
    for (let i = 0; i < c.count; i++) {
      const s1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
      const r1 = s1 - Math.floor(s1) - 0.5;
      const s2 = Math.sin((i + 1) * 78.233) * 43758.5453;
      const r2 = s2 - Math.floor(s2) - 0.5;
      const altKm = Math.max(300, c.altKm + r1 * c.altSpread);
      const omm = makeOmmRecord({
        name: `${c.prefix}`,
        cospar: `${c.cospar}${String.fromCharCode(65 + (i % 26))}`,
        norad: c.startId + i,
        epochIso,
        altKm,
        inc: c.inc + r2 * c.incSpread,
        raan: (i * 137.508) % 360,
        argp: (i * 53.7) % 360,
        ma: (i * 97.3) % 360,
        ecc: Math.abs(r1) * 0.04,
        bstar: 0.00025 + Math.abs(r2) * 0.0012,
      });
      const entry = buildMetadataEntry(omm, 'debris');
      if (entry) {
        entry.isDebris = true;
        entries.push(entry);
      }
    }
  }
  return entries;
}

/**
 * Lazily fetches CelesTrak fragmentation debris clouds (only called when user
 * enables "Show Debris"). Tries the static GitHub Pages snapshot first, then
 * local Vite dev proxy, then direct CelesTrak, with offline fallback.
 */
export async function fetchDebrisCatalog() {
  // 1. Static merged snapshot built by GitHub Actions
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch('./data/debris.csv', { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const csv = await res.text();
      const entries = parseCelesTrakCsv(csv, 12000, 'debris');
      if (entries.length > 0) return { entries, source: 'snapshot' };
    }
  } catch {
    // fall through
  }

  // 2. Local dev proxy or direct CelesTrak (parallel)
  const merged = [];
  const seen = new Set();
  await Promise.all(
    DEBRIS_GROUPS.map(async (grp) => {
      for (const url of [
        `/api/celestrak?group=${encodeURIComponent(grp)}`,
        `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(grp)}&FORMAT=csv`,
      ]) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 7000);
          const res = await fetch(url, { signal: controller.signal });
          clearTimeout(timer);
          if (!res.ok) continue;
          const csv = await res.text();
          const parsed = parseCelesTrakCsv(csv, 6000, 'debris');
          for (const e of parsed) {
            if (!seen.has(e.norad)) {
              seen.add(e.norad);
              merged.push(e);
            }
          }
          break;
        } catch {
          // try next endpoint
        }
      }
    })
  );

  if (merged.length > 0) return { entries: merged, source: 'live' };
  return { entries: generateDebrisSeedCatalog(), source: 'seed' };
}

/**
 * Fetches pre-computed upcoming close approaches (approximate SGP4 screening)
 * generated every 4 hours by GitHub Actions.
 */
export async function fetchConjunctions() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('./data/conjunctions.json', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return data && Array.isArray(data.conjunctions) ? data : null;
  } catch {
    return null;
  }
}
