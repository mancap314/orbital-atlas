import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as satellite from 'satellite.js';
import { createEarthSystem, createStarfield, EARTH_RADIUS_KM } from './earth.js';
import { createSpacecraftRig } from './models.js';
import {
  CATEGORY_META,
  generateSeedCatalog,
  parseCelesTrakCsv,
  fetchLiveCelesTrak,
  fetchStaticSnapshot,
  fetchOrbitHistory,
  applyOrbitHistory,
  fetchDebrisCatalog,
  fetchConjunctions,
} from './catalog.js';

const KM_TO_SCENE = 1 / EARTH_RADIUS_KM;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function kmToScene(posKm, target) {
  target.set(
    posKm.x * KM_TO_SCENE,
    posKm.z * KM_TO_SCENE,
    -posKm.y * KM_TO_SCENE
  );
  return target;
}

// Convert geodetic lat/lon (deg) to Earth-local Three.js unit vector
function latLonToLocalUnit(latDeg, lonDeg, target) {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const cosLat = Math.cos(lat);
  target.set(
    cosLat * Math.cos(lon),
    Math.sin(lat),
    -cosLat * Math.sin(lon)
  );
  return target;
}

// Convert Earth-local unit vector back to lat/lon (deg)
function localUnitToLatLon(vec) {
  const n = vec.clone().normalize();
  const lat = Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)) * RAD_TO_DEG;
  const lon = Math.atan2(-n.z, n.x) * RAD_TO_DEG;
  return { lat, lon };
}

const STATION_PRESETS = {
  zurich: { name: 'Zurich, CH', lat: 47.3769, lon: 8.5417, altKm: 0.408 },
  geneva: { name: 'Geneva, CH', lat: 46.233, lon: 6.0557, altKm: 0.43 },
  canaveral: { name: 'Cape Canaveral, US', lat: 28.3922, lon: -80.6077, altKm: 0.01 },
  kourou: { name: 'ESA Kourou, GF', lat: 5.236, lon: -52.7686, altKm: 0.02 },
  tokyo: { name: 'Tokyo, JP', lat: 35.6762, lon: 139.6503, altKm: 0.04 },
  sydney: { name: 'Sydney, AU', lat: -33.8688, lon: 151.2093, altKm: 0.02 },
};

// --- Scene, Camera, Renderer ---
const viewport = document.getElementById('viewport');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020409);

const DEFAULT_CAMERA_DIST = 3.65;
const isMobileViewport = () => window.innerWidth <= 760;

function getDefaultCameraDist() {
  const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
  return Math.max(DEFAULT_CAMERA_DIST, 3.1 / Math.max(aspect, 0.4));
}

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.002,
  400
);

function applyCameraFraming() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  // Shift the optical center slightly downward so Earth sits a bit higher above the bottom HUD
  const vShift = isMobileViewport() ? 0.03 : 0.055;
  camera.setViewOffset(w, h, 0, Math.round(h * vShift), w, h);
  camera.updateProjectionMatrix();
}
applyCameraFraming();

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  logarithmicDepthBuffer: true,
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
viewport.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 1.12;
controls.maxDistance = 24.0;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.9;

// --- Earth, Atmosphere, Starfield, 3D Spacecraft Rig ---
const earthSystem = createEarthSystem({
  maxTextureSize: renderer.capabilities.maxTextureSize,
});
scene.add(earthSystem.earthGroup);

const starfield = createStarfield(4500, 160);
scene.add(starfield);

const spacecraftRig = createSpacecraftRig();
scene.add(spacecraftRig.rig);
scene.add(spacecraftRig.sunLight);
scene.add(spacecraftRig.earthshineLight);

// Subtle GEO Clarke belt reference ring
function createGeoReferenceRing() {
  const geoRadius = (EARTH_RADIUS_KM + 35786) * KM_TO_SCENE;
  const segs = 180;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * geoRadius, 0, Math.sin(a) * geoRadius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color: 0x7dd3a8,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
  });
  return new THREE.Line(geo, mat);
}
scene.add(createGeoReferenceRing());

// --- Ground Station Marker, Horizon Footprint Ring, and Live LOS Beam ---
const stationGroup = new THREE.Group();
earthSystem.earthGroup.add(stationGroup);

const stationBeacon = new THREE.Mesh(
  new THREE.SphereGeometry(0.013, 14, 14),
  new THREE.MeshBasicMaterial({ color: 0xf2c14e })
);
stationGroup.add(stationBeacon);

const stationRingGeo = new THREE.BufferGeometry();
const stationRingMat = new THREE.LineBasicMaterial({
  color: 0xf2c14e,
  transparent: true,
  opacity: 0.52,
  depthWrite: false,
});
const stationHorizonRing = new THREE.LineLoop(stationRingGeo, stationRingMat);
stationGroup.add(stationHorizonRing);

const losLineGeo = new THREE.BufferGeometry();
const losLineMat = new THREE.LineBasicMaterial({
  color: 0x7dd3a8,
  transparent: true,
  opacity: 0.85,
  depthWrite: false,
});
const losBeam = new THREE.Line(losLineGeo, losLineMat);
losBeam.visible = false;
scene.add(losBeam);

function updateGroundStationGeometry(latDeg, lonDeg, satAltKm = 420, minElevDeg = 10) {
  const normal = latLonToLocalUnit(latDeg, lonDeg, new THREE.Vector3());
  stationBeacon.position.copy(normal).multiplyScalar(1.005);

  // Earth central angle lambda for satellite visibility above minElevDeg
  const alt = Math.max(satAltKm || 420, 200);
  const elRad = minElevDeg * DEG_TO_RAD;
  const ratio = (EARTH_RADIUS_KM / (EARTH_RADIUS_KM + alt)) * Math.cos(elRad);
  const centralAngle = Math.acos(THREE.MathUtils.clamp(ratio, -1, 1)) - elRad;

  const ref = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, normal).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();

  const segs = 96;
  const pts = [];
  const r = 1.004;
  const cosA = Math.cos(centralAngle);
  const sinA = Math.sin(centralAngle);
  for (let i = 0; i < segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    const pt = new THREE.Vector3()
      .addScaledVector(normal, cosA)
      .addScaledVector(u, sinA * Math.cos(theta))
      .addScaledVector(v, sinA * Math.sin(theta))
      .multiplyScalar(r);
    pts.push(pt);
  }
  stationRingGeo.setFromPoints(pts);
}

// --- Application State ---
const state = {
  catalog: [],
  activeCatalog: [],
  debrisCatalog: null,
  showDebris: false,
  baseStatusLabel: '',
  orbitHistory: null,
  conjunctionsData: null,
  activeConjunction: null,
  activeCategory: 'all',
  maxAltKm: Infinity,
  frame: 'eci',
  simTimeMs: Date.now(),
  speed: 50,
  paused: false,
  selectedIndex: -1,
  selectedNorad: null,
  selectedSatrec: null,
  hoveredIndex: -1,
  followSelected: false,
  inspect3D: false,
  showOrbitPath: true,
  observer: { ...STATION_PRESETS.zurich },
  workerReady: false,
  workerBusy: false,
  passRequestId: 0,
};

// --- Dedicated SGP4 Web Worker ---
const propagatorWorker = new Worker(new URL('./propagator.worker.js', import.meta.url), {
  type: 'module',
});

const statWorkerEl = document.getElementById('stat-worker');
let satPoints = null;
let satPositions = null;
let satVisibility = null;
let satSelectedAttr = null;
let satValidFlags = null;

propagatorWorker.onmessage = (event) => {
  const msg = event.data;

  if (msg.type === 'ready') {
    state.workerReady = true;
    state.workerBusy = false;
    requestWorkerPropagate();
    if (state.selectedIndex >= 0) {
      requestPassPredictions();
    }
    return;
  }

  if (msg.type === 'positions') {
    state.workerBusy = false;
    if (!satPoints || msg.positions.length !== satPositions.length) return;
    satPositions.set(msg.positions);
    satValidFlags = msg.validFlags;

    // Keep selected satellite locked to the live main-thread position for zero-jitter 3D model tracking
    if (state.selectedIndex >= 0 && state.selectedSatrec) {
      updateSelectedSatelliteRealtime(new Date(state.simTimeMs));
    }

    satPoints.geometry.attributes.position.needsUpdate = true;
    statWorkerEl.textContent = `Worker ${msg.propagateMs.toFixed(1)}ms`;
    return;
  }

  if (msg.type === 'passes') {
    if (msg.requestId !== state.passRequestId) return;
    renderPassList(msg.passes, msg.continuous);
  }
};

function requestWorkerPropagate() {
  if (!state.workerReady || state.workerBusy || state.catalog.length === 0) return;
  state.workerBusy = true;
  propagatorWorker.postMessage({
    type: 'propagate',
    simTimeMs: state.simTimeMs,
    frame: state.frame,
  });
}

// --- GPU Satellite Swarm Points ---
function buildSatellitePoints(catalog) {
  if (satPoints) {
    scene.remove(satPoints);
    satPoints.geometry.dispose();
    satPoints.material.dispose();
  }

  const n = catalog.length;
  satPositions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const sizes = new Float32Array(n);
  satVisibility = new Float32Array(n);
  satSelectedAttr = new Float32Array(n);
  satValidFlags = new Uint8Array(n);

  const tmpColor = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const sat = catalog[i];
    const meta = CATEGORY_META[sat.category] || CATEGORY_META.leo;
    const hex = sat.isDebris ? 0xb08a94 : sat.isDecaying ? 0xfb923c : meta.color;
    tmpColor.setHex(hex);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
    sizes[i] = sat.isDebris ? meta.size : sat.isDecaying ? Math.max(meta.size, 1.15) : meta.size;
    satVisibility[i] = 1.0;
    satSelectedAttr[i] = 0.0;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(satPositions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aVisible', new THREE.BufferAttribute(satVisibility, 1));
  geometry.setAttribute('aSelected', new THREE.BufferAttribute(satSelectedAttr, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aVisible;
      attribute float aSelected;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vVisible;
      varying float vSelected;

      void main() {
        vColor = color;
        vVisible = aVisible;
        vSelected = aSelected;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(-mvPosition.z, 0.12);
        float baseSize = aSize * (aSelected > 0.5 ? 2.5 : 1.0);
        gl_PointSize = clamp(baseSize * (8.75 / pow(dist, 0.48)) * uPixelRatio, 1.54 * uPixelRatio, 15.4 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vVisible;
      varying float vSelected;

      void main() {
        if (vVisible < 0.5) discard;
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;

        float core = smoothstep(0.24, 0.04, d);
        float halo = smoothstep(0.5, 0.1, d) * 0.55;
        vec3 col = mix(vColor, vec3(1.0), core * 0.65);

        if (vSelected > 0.5) {
          float ring = smoothstep(0.49, 0.44, d) * smoothstep(0.35, 0.4, d);
          col = mix(col, vec3(1.0, 0.96, 0.85), ring);
          gl_FragColor = vec4(col, clamp(core + halo + ring * 0.95, 0.0, 1.0));
        } else {
          gl_FragColor = vec4(col, clamp(core + halo * 0.65, 0.0, 0.88));
        }
      }
    `,
  });

  satPoints = new THREE.Points(geometry, material);
  satPoints.frustumCulled = false;
  scene.add(satPoints);
}

// --- Selected Satellite Orbit Trajectory & Nadir Beam ---
const orbitLineGeo = new THREE.BufferGeometry();
const orbitLineMat = new THREE.LineBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.92,
  depthWrite: false,
});
const orbitLine = new THREE.Line(orbitLineGeo, orbitLineMat);
orbitLine.visible = false;
scene.add(orbitLine);

const nadirGeo = new THREE.BufferGeometry();
const nadirMat = new THREE.LineBasicMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.45,
  depthWrite: false,
});
const nadirLine = new THREE.Line(nadirGeo, nadirMat);
nadirLine.visible = false;
scene.add(nadirLine);

const nadirDot = new THREE.Mesh(
  new THREE.SphereGeometry(0.011, 14, 14),
  new THREE.MeshBasicMaterial({ color: 0xf47264 })
);
nadirDot.visible = false;
scene.add(nadirDot);

// --- Active Conjunction (Close Approach) 3D Overlay ---
const conjLineGeo = new THREE.BufferGeometry();
const conjLine = new THREE.Line(
  conjLineGeo,
  new THREE.LineBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.95, depthWrite: false })
);
conjLine.visible = false;
scene.add(conjLine);

const conjOrbitGeoB = new THREE.BufferGeometry();
const conjOrbitB = new THREE.Line(
  conjOrbitGeoB,
  new THREE.LineBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.75, depthWrite: false })
);
conjOrbitB.visible = false;
scene.add(conjOrbitB);

const conjMarkerB = new THREE.Mesh(
  new THREE.SphereGeometry(0.012, 14, 14),
  new THREE.MeshBasicMaterial({ color: 0xc084fc })
);
conjMarkerB.visible = false;
scene.add(conjMarkerB);
const _conjPosB = new THREE.Vector3();

function clearActiveConjunction() {
  state.activeConjunction = null;
  conjLine.visible = false;
  conjOrbitB.visible = false;
  conjMarkerB.visible = false;
}

function rebuildPartnerOrbit(simDate) {
  const ac = state.activeConjunction;
  if (!ac?.satrecB) {
    conjOrbitB.visible = false;
    return;
  }
  const periodMin = Math.min(Math.max(ac.satB.periodMin || 95, 85), 1440);
  const samples = 180;
  const positions = new Float32Array((samples + 1) * 3);
  const tmpVec = new THREE.Vector3();
  const startOffsetMs = -periodMin * 0.25 * 60000;
  const totalSpanMs = periodMin * 60000;
  let validCount = 0;

  for (let i = 0; i <= samples; i++) {
    const t = new Date(simDate.getTime() + startOffsetMs + (i / samples) * totalSpanMs);
    const pv = satellite.propagate(ac.satrecB, t);
    if (!pv?.position) continue;
    const posKm = state.frame === 'ecef' ? satellite.eciToEcf(pv.position, satellite.gstime(t)) : pv.position;
    kmToScene(posKm, tmpVec);
    positions[validCount * 3] = tmpVec.x;
    positions[validCount * 3 + 1] = tmpVec.y;
    positions[validCount * 3 + 2] = tmpVec.z;
    validCount++;
  }
  if (validCount < 2) {
    conjOrbitB.visible = false;
    return;
  }
  conjOrbitGeoB.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, validCount * 3), 3));
  conjOrbitGeoB.setDrawRange(0, validCount);
  conjOrbitGeoB.computeBoundingSphere();
  conjOrbitB.visible = true;
}

function updateActiveConjunctionVisuals(simDate) {
  const ac = state.activeConjunction;
  if (!ac?.satrecB || state.selectedIndex < 0 || !state.selectedSatrec) {
    conjLine.visible = false;
    conjMarkerB.visible = false;
    return;
  }
  const pvB = satellite.propagate(ac.satrecB, simDate);
  if (!pvB?.position) {
    conjLine.visible = false;
    conjMarkerB.visible = false;
    return;
  }
  const posKmB = state.frame === 'ecef' ? satellite.eciToEcf(pvB.position, satellite.gstime(simDate)) : pvB.position;
  kmToScene(posKmB, _conjPosB);
  conjMarkerB.position.copy(_conjPosB);
  const scale = THREE.MathUtils.clamp(camera.position.distanceTo(_conjPosB) * 0.04, 0.2, 1.0);
  conjMarkerB.scale.setScalar(scale);
  conjMarkerB.visible = true;
  conjLineGeo.setFromPoints([_selPos, _conjPosB]);
  conjLine.visible = true;
}

let lastOrbitRebuildMs = 0;

function rebuildOrbitTrajectory(simDate) {
  const idx = state.selectedIndex;
  const satrec = state.selectedSatrec;
  if (idx < 0 || !satrec || !state.showOrbitPath) {
    orbitLine.visible = false;
    return;
  }

  const sat = state.catalog[idx];
  const periodMin = Math.min(Math.max(sat.periodMin || 95, 85), 1440);
  const samples = 180;
  const positions = new Float32Array((samples + 1) * 3);
  const colors = new Float32Array((samples + 1) * 3);
  const baseCol = new THREE.Color((CATEGORY_META[sat.category] || CATEGORY_META.leo).color);
  const tmpVec = new THREE.Vector3();

  const startOffsetMs = -periodMin * 0.25 * 60000;
  const totalSpanMs = periodMin * 60000;
  let validCount = 0;

  for (let i = 0; i <= samples; i++) {
    const frac = i / samples;
    const t = new Date(simDate.getTime() + startOffsetMs + frac * totalSpanMs);
    const pv = satellite.propagate(satrec, t);
    if (!pv || !pv.position) continue;

    let posKm = pv.position;
    if (state.frame === 'ecef') {
      posKm = satellite.eciToEcf(posKm, satellite.gstime(t));
    }
    kmToScene(posKm, tmpVec);
    positions[validCount * 3] = tmpVec.x;
    positions[validCount * 3 + 1] = tmpVec.y;
    positions[validCount * 3 + 2] = tmpVec.z;

    const distFromNow = Math.abs(frac - 0.25);
    const intensity = frac < 0.25 ? 0.35 + 0.55 * (1 - distFromNow * 4) : 0.95 - 0.58 * (frac - 0.25);
    colors[validCount * 3] = baseCol.r * Math.max(0.24, intensity);
    colors[validCount * 3 + 1] = baseCol.g * Math.max(0.24, intensity);
    colors[validCount * 3 + 2] = baseCol.b * Math.max(0.24, intensity);
    validCount++;
  }

  if (validCount < 2) {
    orbitLine.visible = false;
    return;
  }

  orbitLineGeo.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, validCount * 3), 3));
  orbitLineGeo.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, validCount * 3), 3));
  orbitLineGeo.setDrawRange(0, validCount);
  orbitLineGeo.computeBoundingSphere();
  orbitLine.visible = true;
  lastOrbitRebuildMs = simDate.getTime();
}

// --- Real-Time Selected Satellite State (60 FPS smooth 3D model + telemetry + LOS) ---
const _selPos = new THREE.Vector3();
const _selVel = new THREE.Vector3();
const _sunVec = new THREE.Vector3();
const _stationWorld = new THREE.Vector3();

const inspectorEl = document.getElementById('inspector');
const inspCategory = document.getElementById('insp-category');
const inspName = document.getElementById('insp-name');
const inspMeta = document.getElementById('insp-meta');
const inspAlt = document.getElementById('insp-alt');
const inspVel = document.getElementById('insp-vel');
const inspLat = document.getElementById('insp-lat');
const inspLon = document.getElementById('insp-lon');
const inspInc = document.getElementById('insp-inc');
const inspPeriod = document.getElementById('insp-period');
const btnInspect3D = document.getElementById('btn-inspect-3d');
const btnFollow = document.getElementById('btn-follow');
const btnGroundTrack = document.getElementById('btn-ground-track');
const lookEl = document.getElementById('look-el');
const lookAz = document.getElementById('look-az');
const lookRng = document.getElementById('look-rng');
const losStatus = document.getElementById('los-status');
const passStationTitle = document.getElementById('pass-station-title');
const passListEl = document.getElementById('pass-list');

function updateSelectedSatelliteRealtime(simDate) {
  const idx = state.selectedIndex;
  const satrec = state.selectedSatrec;
  if (idx < 0 || !satrec) {
    spacecraftRig.rig.visible = false;
    nadirLine.visible = false;
    nadirDot.visible = false;
    losBeam.visible = false;
    return;
  }

  const pv = satellite.propagate(satrec, simDate);
  if (!pv || !pv.position || !pv.velocity) return;

  const gmst = satellite.gstime(simDate);
  const posKm = state.frame === 'ecef' ? satellite.eciToEcf(pv.position, gmst) : pv.position;
  const velKm = state.frame === 'ecef' ? satellite.eciToEcf(pv.velocity, gmst) : pv.velocity;
  kmToScene(posKm, _selPos);
  kmToScene(velKm, _selVel);

  // Sync point buffer entry with exact frame position
  if (satPositions) {
    satPositions[idx * 3] = _selPos.x;
    satPositions[idx * 3 + 1] = _selPos.y;
    satPositions[idx * 3 + 2] = _selPos.z;
  }

  // Update 3D Spacecraft Model (visible when zoomed close or inspecting)
  const sat = state.catalog[idx];
  spacecraftRig.setCategory(sat.category);
  spacecraftRig.update({
    position: _selPos,
    velocityDir: _selVel,
    cameraPos: camera.position,
    forceVisible: state.inspect3D,
  });

  // Update nadir drop beam
  const surfacePt = _selPos.clone().normalize().multiplyScalar(1.003);
  nadirGeo.setFromPoints([surfacePt, _selPos]);
  nadirLine.visible = true;
  nadirDot.position.copy(surfacePt);
  nadirDot.visible = !state.inspect3D;
  const nadirScale = THREE.MathUtils.clamp(camera.position.distanceTo(surfacePt) * 0.18, 0.25, 1.0);
  nadirDot.scale.setScalar(nadirScale);
  const catColor = (CATEGORY_META[sat.category] || CATEGORY_META.leo).color;
  nadirDot.material.color.setHex(catColor);
  nadirMat.color.setHex(catColor);

  // Geodetic telemetry
  const geo = satellite.eciToGeodetic(pv.position, gmst);
  const lat = satellite.degreesLat(geo.latitude);
  const lon = satellite.degreesLong(geo.longitude);
  const altKm = geo.height;
  const speedKms = Math.sqrt(
    pv.velocity.x * pv.velocity.x +
    pv.velocity.y * pv.velocity.y +
    pv.velocity.z * pv.velocity.z
  );

  inspAlt.textContent = `${altKm.toFixed(1)} km`;
  inspVel.textContent = `${speedKms.toFixed(2)} km/s`;
  inspLat.textContent = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}`;
  inspLon.textContent = `${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
  inspInc.textContent = `${sat.inclinationDeg.toFixed(2)}°`;
  inspPeriod.textContent = `${sat.periodMin.toFixed(1)} min`;

  // Ground-station real-time Look Angles & LOS Radio Link Beam
  const observerGd = {
    longitude: state.observer.lon * DEG_TO_RAD,
    latitude: state.observer.lat * DEG_TO_RAD,
    height: state.observer.altKm || 0.4,
  };
  const ecfPos = satellite.eciToEcf(pv.position, gmst);
  const look = satellite.ecfToLookAngles(observerGd, ecfPos);
  const elDeg = look.elevation * RAD_TO_DEG;
  const azDeg = ((look.azimuth * RAD_TO_DEG) % 360 + 360) % 360;

  lookEl.textContent = `${elDeg.toFixed(1)}°`;
  lookAz.textContent = `${azDeg.toFixed(0)}°`;
  lookRng.textContent = `${Math.round(look.rangeSat).toLocaleString()} km`;

  const isVisible = elDeg >= 0;
  losStatus.textContent = isVisible ? 'IN VIEW' : 'BELOW HORIZON';
  losStatus.classList.toggle('visible', isVisible);

  if (isVisible) {
    stationBeacon.getWorldPosition(_stationWorld);
    losLineGeo.setFromPoints([_stationWorld, _selPos]);
    losBeam.visible = true;
  } else {
    losBeam.visible = false;
  }

  // Periodically refresh orbit trail
  const dtOrbit = Math.abs(simDate.getTime() - lastOrbitRebuildMs);
  if (state.showOrbitPath && (dtOrbit > 45000 || (state.frame === 'ecef' && dtOrbit > 6000))) {
    rebuildOrbitTrajectory(simDate);
  }
}

function updateEarthAndSun(simDate) {
  const gmst = satellite.gstime(simDate);
  const jd = satellite.jday(simDate);
  const { rsun } = satellite.sunPos(jd);

  if (state.frame === 'eci') {
    earthSystem.earthGroup.rotation.y = gmst;
    _sunVec.set(rsun.x, rsun.z, -rsun.y).normalize();
  } else {
    earthSystem.earthGroup.rotation.y = 0;
    const sunEcf = satellite.eciToEcf(rsun, gmst);
    _sunVec.set(sunEcf.x, sunEcf.z, -sunEcf.y).normalize();
  }

  earthSystem.setSunDirection(_sunVec);
  spacecraftRig.setSunDirection(_sunVec);
  earthSystem.cloudMesh.rotation.y = (simDate.getTime() * 0.0000018) % (Math.PI * 2);
}

// --- Ground Station Pass Predictions (via Web Worker) ---
function requestPassPredictions() {
  if (!state.workerReady || state.selectedIndex < 0) return;
  state.passRequestId++;
  passStationTitle.textContent = `PASSES · ${state.observer.name.toUpperCase()}`;
  passListEl.innerHTML = `<div class="pass-empty">Computing 24h passes...</div>`;

  propagatorWorker.postMessage({
    type: 'predictPasses',
    requestId: state.passRequestId,
    index: state.selectedIndex,
    observer: state.observer,
    startTimeMs: state.simTimeMs,
    hours: 24,
    minElevDeg: 10,
    maxPasses: 4,
  });
}

function formatPassClock(ms) {
  const d = new Date(ms);
  return d.toISOString().slice(11, 16) + ' UTC';
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

function renderPassList(passes, continuous) {
  if (continuous && passes.length > 0) {
    const p = passes[0];
    passListEl.innerHTML = `
      <div class="pass-card">
        <div class="pass-card-info">
          <span class="pass-time">Continuous Visibility (GEO)</span>
          <span class="pass-meta">El ${p.maxElevDeg.toFixed(1)}° · Az ${p.maxAzDeg.toFixed(0)}° · ${Math.round(p.minRangeKm).toLocaleString()} km</span>
        </div>
      </div>`;
    return;
  }

  if (!passes || passes.length === 0) {
    passListEl.innerHTML = `<div class="pass-empty">No passes ≥10° elevation in next 24h</div>`;
    return;
  }

  passListEl.innerHTML = passes
    .map(
      (p) => `
      <div class="pass-card">
        <div class="pass-card-info">
          <span class="pass-time">${p.inProgress ? 'NOW' : formatPassClock(p.aosMs)} → ${formatPassClock(p.losMs)}</span>
          <span class="pass-meta">Max ${p.maxElevDeg.toFixed(0)}° · ${formatDuration(p.durationSec)} · Az ${p.aosAzDeg.toFixed(0)}°→${p.losAzDeg.toFixed(0)}°</span>
        </div>
        <button class="pass-jump-btn" data-jump-ms="${Math.round(p.maxTimeMs)}" title="Jump clock to max elevation of this pass">Jump</button>
      </div>`
    )
    .join('');
}

passListEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.pass-jump-btn');
  if (!btn) return;
  const targetMs = Number(btn.dataset.jumpMs);
  state.simTimeMs = targetMs;
  state.speed = 1;
  state.paused = false;
  document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b.dataset.speed === '1'));
  updateRateBadge();
  updateEarthAndSun(new Date(state.simTimeMs));
  updateSelectedSatelliteRealtime(new Date(state.simTimeMs));
  rebuildOrbitTrajectory(new Date(state.simTimeMs));
  requestWorkerPropagate();
  focusGroundStation(2.25);
});

const trendSectionEl = document.getElementById('trend-section');
const trendRateEl = document.getElementById('trend-rate');
const trendSparklineEl = document.getElementById('trend-sparkline');
const trendMetaEl = document.getElementById('trend-meta');

function renderOrbitTrend(sat) {
  if (!sat || !sat.trend || sat.trend.points.length < 2) {
    trendSectionEl.classList.add('hidden');
    return;
  }

  const { kmPerDay, spanDays, deltaKm, firstPerigeeKm, lastPerigeeKm, deltaMeanMotion, points } = sat.trend;
  const sign = kmPerDay > 0.005 ? '+' : '';
  trendRateEl.textContent = `${sign}${kmPerDay.toFixed(2)} km/d`;
  trendRateEl.className = 'trend-pill';
  let stroke = '#8ea1b8';
  if (kmPerDay <= -0.5) {
    trendRateEl.classList.add('decaying');
    stroke = '#fb923c';
  } else if (kmPerDay >= 0.35) {
    trendRateEl.classList.add('raising');
    stroke = '#7dd3a8';
  }

  const w = 220;
  const h = 34;
  const padX = 4;
  const padY = 5;
  const tMin = points[0][0];
  const tSpan = Math.max(points[points.length - 1][0] - tMin, 1);
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of points) {
    if (p[1] < yMin) yMin = p[1];
    if (p[1] > yMax) yMax = p[1];
  }
  const ySpan = Math.max(yMax - yMin, 0.5);

  const coords = points.map((p) => {
    const x = padX + ((p[0] - tMin) / tSpan) * (w - padX * 2);
    const y = h - padY - ((p[1] - yMin) / ySpan) * (h - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const lastCoord = coords[coords.length - 1].split(',');
  const areaCoords = `${padX},${h} ${coords.join(' ')} ${(w - padX).toFixed(1)},${h}`;

  trendSparklineEl.innerHTML = `
    <polygon points="${areaCoords}" fill="${stroke}" fill-opacity="0.14" />
    <polyline points="${coords.join(' ')}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />
    <circle cx="${lastCoord[0]}" cy="${lastCoord[1]}" r="2.4" fill="${stroke}" />
  `;

  const dSign = deltaKm > 0 ? '+' : '';
  const mmSign = deltaMeanMotion > 0 ? '+' : '';
  trendMetaEl.textContent = `${firstPerigeeKm.toFixed(1)}→${lastPerigeeKm.toFixed(1)} km (${dSign}${deltaKm.toFixed(1)}) · ${spanDays.toFixed(1)}d · Δn ${mmSign}${deltaMeanMotion.toFixed(4)}`;
  trendSectionEl.classList.remove('hidden');
}

function updateInspectorBadge(sat) {
  const meta = CATEGORY_META[sat.category] || CATEGORY_META.leo;
  if (sat.trend && sat.trend.kmPerDay <= -0.5) {
    inspCategory.textContent = `${meta.label} · DECAYING (${sat.trend.kmPerDay.toFixed(1)} km/d)`;
    inspCategory.style.color = '#fb923c';
  } else if (sat.trend && sat.trend.kmPerDay >= 0.35) {
    inspCategory.textContent = `${meta.label} · RAISING (+${sat.trend.kmPerDay.toFixed(1)} km/d)`;
    inspCategory.style.color = '#7dd3a8';
  } else if (sat.isDecaying) {
    inspCategory.textContent = `${meta.label} · DECAYING (B* ${sat.bstar.toExponential(1)})`;
    inspCategory.style.color = '#fb923c';
  } else {
    inspCategory.textContent = meta.label;
    inspCategory.style.color = meta.hex;
  }
}

function refreshSatelliteColors() {
  if (!satPoints) return;
  const colorAttr = satPoints.geometry.attributes.color;
  const sizeAttr = satPoints.geometry.attributes.aSize;
  const tmpColor = new THREE.Color();
  for (let i = 0; i < state.catalog.length; i++) {
    const sat = state.catalog[i];
    const meta = CATEGORY_META[sat.category] || CATEGORY_META.leo;
    const hex = sat.isDebris ? 0xb08a94 : sat.isDecaying ? 0xfb923c : meta.color;
    tmpColor.setHex(hex);
    colorAttr.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
    sizeAttr.setX(i, sat.isDebris ? meta.size : sat.isDecaying ? Math.max(meta.size, 1.15) : meta.size);
  }
  colorAttr.needsUpdate = true;
  sizeAttr.needsUpdate = true;
}

// --- Category & Altitude Filtering ---
function sliderToMaxAltKm(val) {
  if (val >= 100) return Infinity;
  if (val <= 40) return Math.round(200 + (val / 40) * 400); // 200–600 km (fine LEO/decay control)
  if (val <= 70) return Math.round(600 + ((val - 40) / 30) * 1400); // 600–2,000 km
  if (val <= 90) return Math.round(2000 + ((val - 70) / 20) * 23000); // 2,000–25,000 km (MEO)
  return Math.round(25000 + ((val - 90) / 9) * 17000); // 25,000–42,000 km (GEO)
}

function applyCategoryFilter(cat = state.activeCategory) {
  state.activeCategory = cat;
  const maxAlt = state.maxAltKm;
  let visibleCount = 0;
  for (let i = 0; i < state.catalog.length; i++) {
    const sat = state.catalog[i];
    const catMatch = cat === 'all' || (cat === 'decaying' ? Boolean(sat.isDecaying) : sat.category === cat);
    const altMatch = !Number.isFinite(maxAlt) || (sat.perigeeKm <= maxAlt || sat.meanAltKm <= maxAlt);
    const match = catMatch && altMatch;
    satVisibility[i] = match ? 1.0 : 0.0;
    if (match) visibleCount++;
  }
  if (satPoints) {
    satPoints.geometry.attributes.aVisible.needsUpdate = true;
  }
  document.getElementById('stat-tracked').textContent = `${visibleCount.toLocaleString()} tracked`;
}

function updateCategoryCounts() {
  const counts = { all: state.catalog.length, stations: 0, leo: 0, gnss: 0, geo: 0, science: 0, decaying: 0, debris: 0 };
  for (const s of state.catalog) {
    if (counts[s.category] !== undefined) counts[s.category]++;
    if (s.isDecaying) counts.decaying++;
  }
  for (const [key, val] of Object.entries(counts)) {
    const el = document.querySelector(`[data-count="${key}"]`);
    if (el) el.textContent = val.toLocaleString();
  }
}

// --- Camera Navigation & Fly-To ---
let flyAnim = null;

function startCameraFly(endPos, endTarget = new THREE.Vector3(0, 0, 0), duration = 850) {
  flyAnim = {
    startPos: camera.position.clone(),
    endPos: endPos.clone(),
    startTarget: controls.target.clone(),
    endTarget: endTarget.clone(),
    startTime: performance.now(),
    duration,
  };
}

function getSunlitDefaultCameraPos(distance = getDefaultCameraDist()) {
  // Position camera on the sunlit side slightly north & oblique so continents + twilight terminator both shine
  const sun = _sunVec.clone().normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(up, sun);
  if (side.lengthSq() < 0.01) side.set(1, 0, 0);
  side.normalize();

  return sun
    .clone()
    .multiplyScalar(distance * 0.82)
    .addScaledVector(side, distance * 0.44)
    .addScaledVector(up, distance * 0.36)
    .normalize()
    .multiplyScalar(distance);
}

function flyCameraToSatellite(idx, closeUp3D = false) {
  if (idx < 0 || idx >= state.catalog.length) return;
  updateSelectedSatelliteRealtime(new Date(state.simTimeMs));
  const satPos = _selPos.clone();

  if (closeUp3D) {
    // Dramatic close-up right next to the 3D spacecraft with Earth curving in the background
    const zenith = satPos.clone().normalize();
    const vel = _selVel.lengthSq() > 1e-6 ? _selVel.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const side = new THREE.Vector3().crossVectors(zenith, vel).normalize();
    const offset = zenith
      .clone()
      .multiplyScalar(0.055)
      .addScaledVector(vel, 0.095)
      .addScaledVector(side, 0.075);
    const camPos = satPos.clone().add(offset);
    controls.minDistance = 0.04;
    startCameraFly(camPos, satPos, 950);
    return;
  }

  controls.minDistance = 1.12;
  const r = satPos.length();
  const desiredCamDist = Math.max(2.35, Math.min(r * 2.15, 11.5));
  const dir = satPos.clone().normalize();
  const side = new THREE.Vector3(0, 1, 0).cross(dir);
  if (side.lengthSq() < 0.01) side.set(1, 0, 0);
  side.normalize();

  const endPos = dir
    .clone()
    .multiplyScalar(desiredCamDist)
    .addScaledVector(side, desiredCamDist * 0.24)
    .add(new THREE.Vector3(0, desiredCamDist * 0.16, 0));

  startCameraFly(endPos, new THREE.Vector3(0, 0, 0), 850);
}

function focusGroundStation(dist = 2.65) {
  state.followSelected = false;
  state.inspect3D = false;
  syncFollowButtons();
  controls.minDistance = 1.12;
  earthSystem.earthGroup.updateMatrixWorld(true);
  stationBeacon.getWorldPosition(_stationWorld);
  const endPos = _stationWorld.clone().normalize().multiplyScalar(dist);
  startCameraFly(endPos, new THREE.Vector3(0, 0, 0), 850);
}

function syncFollowButtons() {
  btnFollow.classList.toggle('active', state.followSelected && !state.inspect3D);
  btnFollow.textContent = state.followSelected && !state.inspect3D ? 'Following' : 'Follow';
  btnInspect3D.classList.toggle('active', state.inspect3D);
  btnInspect3D.textContent = state.inspect3D ? 'Exit 3D' : 'Inspect 3D';
}

function selectSatellite(idx, { fly = false, inspect3D = false } = {}) {
  if (state.selectedIndex >= 0 && state.selectedIndex < state.catalog.length) {
    satSelectedAttr[state.selectedIndex] = 0.0;
  }

  state.selectedIndex = idx;
  if (idx < 0 || idx >= state.catalog.length) {
    clearActiveConjunction();
    state.selectedNorad = null;
    state.selectedSatrec = null;
    state.followSelected = false;
    state.inspect3D = false;
    syncFollowButtons();
    controls.minDistance = 1.12;
    inspectorEl.classList.add('hidden');
    trendSectionEl.classList.add('hidden');
    orbitLine.visible = false;
    nadirLine.visible = false;
    nadirDot.visible = false;
    losBeam.visible = false;
    spacecraftRig.rig.visible = false;
    if (satPoints) satPoints.geometry.attributes.aSelected.needsUpdate = true;
    return;
  }

  if (satVisibility[idx] < 0.5) {
    state.maxAltKm = Infinity;
    altSlider.value = '100';
    altFilterValue.textContent = 'All';
    setActiveCategoryChip('all');
  }

  satSelectedAttr[idx] = 1.0;
  if (satPoints) satPoints.geometry.attributes.aSelected.needsUpdate = true;

  const sat = state.catalog[idx];
  if (state.activeConjunction && state.activeConjunction.conj.noradA !== sat.norad) {
    clearActiveConjunction();
  }
  state.selectedNorad = sat.norad;
  state.selectedSatrec = satellite.json2satrec(sat.omm);
  state.inspect3D = inspect3D;
  state.followSelected = inspect3D;
  syncFollowButtons();

  updateInspectorBadge(sat);
  renderOrbitTrend(sat);
  inspName.textContent = sat.name;
  inspMeta.textContent = `NORAD ${sat.norad} · COSPAR ${sat.cospar}`;
  inspectorEl.classList.remove('hidden');

  const simDate = new Date(state.simTimeMs);
  updateSelectedSatelliteRealtime(simDate);
  rebuildOrbitTrajectory(simDate);

  // Scale ground-station horizon circle to match the selected satellite's altitude
  const pv = satellite.propagate(state.selectedSatrec, simDate);
  const altKm = pv?.position ? satellite.eciToGeodetic(pv.position, satellite.gstime(simDate)).height : 420;
  updateGroundStationGeometry(state.observer.lat, state.observer.lon, altKm, 10);
  requestPassPredictions();

  if (fly || inspect3D) {
    flyCameraToSatellite(idx, inspect3D);
  }
}

function selectByNorad(noradId, fly = true) {
  if (noradId == null) return false;
  const idx = state.catalog.findIndex((s) => s.norad === noradId);
  if (idx >= 0) {
    selectSatellite(idx, { fly });
    return true;
  }
  return false;
}

// --- Screen-Space Satellite Picking + Shift-Click Globe Placement ---
const hoverTooltip = document.getElementById('hover-tooltip');
const _proj = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
let pointerDownPos = { x: 0, y: 0 };

function pickSatelliteAt(clientX, clientY, radiusPx = 14) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  let bestIdx = -1;
  let bestScore = radiusPx;
  let bestDepth = Infinity;

  const n = state.catalog.length;
  for (let i = 0; i < n; i++) {
    if (satVisibility[i] < 0.5) continue;
    _proj.set(satPositions[i * 3], satPositions[i * 3 + 1], satPositions[i * 3 + 2]);
    _proj.project(camera);
    if (_proj.z < -1 || _proj.z > 1) continue;

    const sx = (_proj.x * 0.5 + 0.5) * width;
    const sy = (-_proj.y * 0.5 + 0.5) * height;
    const dist = Math.hypot(sx - clientX, sy - clientY);
    if (dist < bestScore || (Math.abs(dist - bestScore) < 3 && _proj.z < bestDepth)) {
      bestScore = dist;
      bestDepth = _proj.z;
      bestIdx = i;
    }
  }
  return bestIdx;
}

renderer.domElement.addEventListener('pointermove', (e) => {
  const idx = pickSatelliteAt(e.clientX, e.clientY, 13);
  state.hoveredIndex = idx;
  if (idx >= 0) {
    viewport.classList.add('pointer');
    const sat = state.catalog[idx];
    const meta = CATEGORY_META[sat.category] || CATEGORY_META.leo;
    hoverTooltip.innerHTML = `<span style="color:${meta.hex}">●</span> ${sat.name}<span class="tt-sub">#${sat.norad}</span>`;
    hoverTooltip.style.left = `${e.clientX}px`;
    hoverTooltip.style.top = `${e.clientY}px`;
    hoverTooltip.classList.remove('hidden');
  } else {
    viewport.classList.remove('pointer');
    hoverTooltip.classList.add('hidden');
  }
});

renderer.domElement.addEventListener('pointerleave', () => {
  state.hoveredIndex = -1;
  viewport.classList.remove('pointer');
  hoverTooltip.classList.add('hidden');
});

renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
  flyAnim = null;
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  if (moved > 5) return;

  // Shift+Click on Earth relocates the ground station to exact lat/lon
  if (e.shiftKey) {
    _ndc.x = (e.clientX / window.innerWidth) * 2 - 1;
    _ndc.y = -(e.clientY / window.innerHeight) * 2 + 1;
    _raycaster.setFromCamera(_ndc, camera);
    const hits = _raycaster.intersectObject(earthSystem.earthMesh, false);
    if (hits.length > 0) {
      const localPt = earthSystem.earthGroup.worldToLocal(hits[0].point.clone());
      const { lat, lon } = localUnitToLatLon(localPt);
      setGroundStation({
        name: `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`,
        lat,
        lon,
        altKm: 0.2,
      }, 'custom');
      return;
    }
  }

  const idx = pickSatelliteAt(e.clientX, e.clientY, 15);
  if (idx >= 0) {
    selectSatellite(idx, { fly: false });
    return;
  }

  // On mobile, tapping the 3D viewport while the menu is expanded folds the menu instead of pausing
  if (isMobileViewport() && !topLeftPanel.classList.contains('collapsed')) {
    topLeftPanel.classList.add('collapsed');
    return;
  }

  // Click anywhere else on the 3D viewport to toggle pause / resume
  state.paused = !state.paused;
  updateRateBadge();
});

// --- Ground Station Controls ---
const stationPresetSelect = document.getElementById('station-preset');
const stationCoordsEl = document.getElementById('station-coords');

function setGroundStation(observer, presetKey = null) {
  state.observer = { ...observer };
  if (presetKey) stationPresetSelect.value = presetKey;
  stationCoordsEl.textContent = `${observer.name} · Shift+Click globe to move`;

  let altKm = 420;
  if (state.selectedSatrec) {
    const pv = satellite.propagate(state.selectedSatrec, new Date(state.simTimeMs));
    if (pv?.position) {
      altKm = satellite.eciToGeodetic(pv.position, satellite.gstime(new Date(state.simTimeMs))).height;
    }
  }
  updateGroundStationGeometry(observer.lat, observer.lon, altKm, 10);
  if (state.selectedIndex >= 0) {
    updateSelectedSatelliteRealtime(new Date(state.simTimeMs));
    requestPassPredictions();
  }
}

stationPresetSelect.addEventListener('change', (e) => {
  const key = e.target.value;
  if (STATION_PRESETS[key]) {
    setGroundStation(STATION_PRESETS[key], key);
    focusGroundStation(2.75);
    if (isMobileViewport()) topLeftPanel.classList.add('collapsed');
  }
});

document.getElementById('btn-focus-station').addEventListener('click', () => {
  focusGroundStation(2.55);
  if (isMobileViewport()) topLeftPanel.classList.add('collapsed');
});

// --- UI Event Bindings ---
function setActiveCategoryChip(cat) {
  document.querySelectorAll('#filter-chips .chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cat === cat);
  });
  applyCategoryFilter(cat);
}

document.getElementById('filter-chips').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  setActiveCategoryChip(btn.dataset.cat);
});

const altSlider = document.getElementById('alt-slider');
const altFilterValue = document.getElementById('alt-filter-value');
altSlider.addEventListener('input', (e) => {
  const maxKm = sliderToMaxAltKm(Number(e.target.value));
  state.maxAltKm = maxKm;
  altFilterValue.textContent = Number.isFinite(maxKm) ? `≤ ${maxKm.toLocaleString()} km` : 'All';
  applyCategoryFilter(state.activeCategory);
});

document.getElementById('quick-targets').addEventListener('click', (e) => {
  const btn = e.target.closest('.target-btn');
  if (!btn) return;
  selectByNorad(Number(btn.dataset.norad), true);
  if (isMobileViewport()) topLeftPanel.classList.add('collapsed');
});

document.getElementById('btn-close-inspector').addEventListener('click', () => {
  selectSatellite(-1);
});

btnInspect3D.addEventListener('click', () => {
  if (state.selectedIndex < 0) return;
  if (state.inspect3D) {
    state.inspect3D = false;
    state.followSelected = false;
    syncFollowButtons();
    controls.minDistance = 1.12;
    flyCameraToSatellite(state.selectedIndex, false);
  } else {
    state.inspect3D = true;
    state.followSelected = true;
    syncFollowButtons();
    flyCameraToSatellite(state.selectedIndex, true);
  }
});

btnFollow.addEventListener('click', () => {
  if (state.selectedIndex < 0) return;
  state.inspect3D = false;
  state.followSelected = !state.followSelected;
  syncFollowButtons();
  controls.minDistance = state.followSelected ? 0.08 : 1.12;
  if (state.followSelected) {
    flyCameraToSatellite(state.selectedIndex, false);
  }
});

btnGroundTrack.addEventListener('click', () => {
  state.showOrbitPath = !state.showOrbitPath;
  btnGroundTrack.classList.toggle('active', state.showOrbitPath);
  rebuildOrbitTrajectory(new Date(state.simTimeMs));
});

// Search box
const searchInput = document.getElementById('sat-search');
const searchResults = document.getElementById('search-results');
const btnClearSearch = document.getElementById('btn-clear-search');

function renderSearchResults(query) {
  const q = query.trim().toUpperCase();
  btnClearSearch.classList.toggle('hidden', q.length === 0);
  if (q.length < 1) {
    searchResults.classList.add('hidden');
    return;
  }

  const matches = [];
  for (let i = 0; i < state.catalog.length && matches.length < 18; i++) {
    const s = state.catalog[i];
    if (s.name.toUpperCase().includes(q) || String(s.norad).includes(q)) {
      matches.push({ idx: i, sat: s });
    }
  }

  if (matches.length === 0) {
    searchResults.innerHTML = `<li style="color:var(--text-muted);cursor:default">No matches for "${q}"</li>`;
  } else {
    searchResults.innerHTML = matches
      .map(({ idx, sat }) => {
        const meta = CATEGORY_META[sat.category] || CATEGORY_META.leo;
        return `<li data-idx="${idx}"><span><span class="dot" style="background:${meta.hex};margin-right:6px"></span>${sat.name}</span><span class="sr-id">#${sat.norad}</span></li>`;
      })
      .join('');
  }
  searchResults.classList.remove('hidden');
}

searchInput.addEventListener('input', (e) => renderSearchResults(e.target.value));
btnClearSearch.addEventListener('click', () => {
  searchInput.value = '';
  renderSearchResults('');
});

searchResults.addEventListener('click', (e) => {
  const li = e.target.closest('li[data-idx]');
  if (!li) return;
  selectSatellite(Number(li.dataset.idx), { fly: true });
  searchResults.classList.add('hidden');
  if (isMobileViewport()) topLeftPanel.classList.add('collapsed');
});

// Display toggles
document.getElementById('frame-select').addEventListener('change', (e) => {
  state.frame = e.target.value;
  const simDate = new Date(state.simTimeMs);
  updateEarthAndSun(simDate);
  updateSelectedSatelliteRealtime(simDate);
  rebuildOrbitTrajectory(simDate);
  rebuildPartnerOrbit(simDate);
  updateActiveConjunctionVisuals(simDate);
  requestWorkerPropagate();
});

document.getElementById('toggle-clouds').addEventListener('change', (e) => {
  earthSystem.setAtmosphereVisible(e.target.checked);
});

document.getElementById('toggle-sun').addEventListener('change', (e) => {
  earthSystem.setUseSun(e.target.checked);
});

document.getElementById('toggle-grid').addEventListener('change', (e) => {
  earthSystem.setGraticuleVisible(e.target.checked);
});

const toggleDebrisEl = document.getElementById('toggle-debris');
const chipDebrisEl = document.getElementById('chip-debris');
toggleDebrisEl.addEventListener('change', async (e) => {
  const enabled = e.target.checked;
  state.showDebris = enabled;

  if (enabled && !state.debrisCatalog) {
    toggleDebrisEl.disabled = true;
    dataStatusEl.textContent = 'Loading tracked debris clouds...';
    try {
      const { entries } = await fetchDebrisCatalog();
      state.debrisCatalog = entries;
    } catch {
      state.debrisCatalog = [];
    } finally {
      toggleDebrisEl.disabled = false;
    }
  }

  chipDebrisEl.classList.toggle('hidden', !enabled || !state.debrisCatalog?.length);
  if (!enabled && state.activeCategory === 'debris') {
    state.activeCategory = 'all';
  }

  const prevNorad = state.selectedNorad;
  const prevFollow = state.followSelected;
  const prevInspect = state.inspect3D;
  rebuildCombinedCatalog();
  if (prevNorad != null && selectByNorad(prevNorad, false)) {
    state.followSelected = prevFollow;
    state.inspect3D = prevInspect;
    syncFollowButtons();
  } else if (prevNorad != null) {
    selectSatellite(-1);
  }
});

// --- Close Approaches (Pre-computed SGP4 Conjunctions) ---
const btnToggleConj = document.getElementById('btn-toggle-conjunctions');
const conjPanelEl = document.getElementById('conj-panel');
const conjListEl = document.getElementById('conj-list');
const conjCountEl = document.getElementById('conj-count');

function renderConjunctionList(data) {
  const list = data?.conjunctions || [];
  conjCountEl.textContent = list.length.toLocaleString();
  if (list.length === 0) {
    conjListEl.innerHTML = `<div class="pass-empty">No close approaches &lt;15 km in the next ${data?.windowHours || 12}h.</div>`;
    return;
  }
  conjListEl.innerHTML = list
    .map((c, i) => {
      const tcaStr = new Date(c.tcaMs).toISOString().slice(11, 16) + ' UTC';
      const tight = c.missKm < 2.0 ? ' tight' : '';
      return `
        <div class="conj-card">
          <div class="conj-info">
            <span class="conj-pair" title="${c.nameA} ↔ ${c.nameB}">${c.nameA} ↔ ${c.nameB}</span>
            <span class="conj-meta"><span class="conj-miss${tight}">${c.missKm.toFixed(2)} km</span> · ${c.relVelKmS.toFixed(1)} km/s · ${tcaStr}</span>
          </div>
          <button class="pass-jump-btn conj-jump-btn" data-conj-idx="${i}" title="Jump to Time of Closest Approach">Jump</button>
        </div>`;
    })
    .join('');
}

btnToggleConj.addEventListener('click', () => {
  const opening = conjPanelEl.classList.contains('hidden');
  conjPanelEl.classList.toggle('hidden');
  btnToggleConj.classList.toggle('active', opening);
});

conjListEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('.conj-jump-btn');
  if (!btn) return;
  const conj = state.conjunctionsData?.conjunctions?.[Number(btn.dataset.conjIdx)];
  if (!conj) return;

  // If partner is debris and debris isn't loaded yet, enable it automatically
  if (conj.debrisB && !state.showDebris) {
    toggleDebrisEl.checked = true;
    toggleDebrisEl.dispatchEvent(new Event('change'));
    // Wait briefly until debris catalog finishes loading if needed
    for (let i = 0; i < 40 && !state.debrisCatalog; i++) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  state.simTimeMs = conj.tcaMs;
  state.speed = 1;
  state.paused = false;
  document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b.dataset.speed === '1'));
  updateRateBadge();

  if (state.activeCategory !== 'all') {
    setActiveCategoryChip('all');
  }
  if (!selectByNorad(conj.noradA, false)) return;

  const satB = state.catalog.find((s) => s.norad === conj.noradB);
  const satrecB = satB ? satellite.json2satrec(satB.omm) : null;
  state.activeConjunction = satrecB ? { conj, satB, satrecB } : null;

  const simDate = new Date(state.simTimeMs);
  updateEarthAndSun(simDate);
  updateSelectedSatelliteRealtime(simDate);
  rebuildOrbitTrajectory(simDate);
  rebuildPartnerOrbit(simDate);
  updateActiveConjunctionVisuals(simDate);
  requestWorkerPropagate();

  // Fly camera to an angled view showing both intersecting orbits and the encounter
  const mid = _selPos.clone();
  if (conjMarkerB.visible) mid.lerp(_conjPosB, 0.5);
  const dir = mid.clone().normalize();
  const side = new THREE.Vector3(0, 1, 0).cross(dir);
  if (side.lengthSq() < 0.01) side.set(1, 0, 0);
  side.normalize();
  const camPos = dir.clone().multiplyScalar(mid.length() + 0.55).addScaledVector(side, 0.42).add(new THREE.Vector3(0, 0.22, 0));
  controls.minDistance = 0.08;
  state.followSelected = false;
  state.inspect3D = false;
  syncFollowButtons();
  startCameraFly(camPos, mid, 900);

  if (isMobileViewport()) topLeftPanel.classList.add('collapsed');
});

// Time controls
const simUtcEl = document.getElementById('sim-utc');
const simRateBadge = document.getElementById('sim-rate-badge');
const btnPlayPause = document.getElementById('btn-play-pause');

function updateRateBadge() {
  if (state.paused) {
    simRateBadge.textContent = 'PAUSED';
    btnPlayPause.textContent = 'Resume';
  } else {
    simRateBadge.textContent = state.speed === 1 ? 'LIVE 1×' : `WARP ${state.speed}×`;
    btnPlayPause.textContent = 'Pause';
  }
}

btnPlayPause.addEventListener('click', () => {
  state.paused = !state.paused;
  updateRateBadge();
});

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.speed = Number(btn.dataset.speed);
    state.paused = false;
    document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
    updateRateBadge();
  });
});

document.getElementById('btn-now').addEventListener('click', () => {
  state.simTimeMs = Date.now();
  state.speed = 1;
  state.paused = false;
  document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b.dataset.speed === '1'));
  updateRateBadge();
  requestPassPredictions();
});

document.getElementById('btn-reset-cam').addEventListener('click', () => {
  state.followSelected = false;
  state.inspect3D = false;
  syncFollowButtons();
  controls.minDistance = 1.12;
  startCameraFly(getSunlitDefaultCameraPos(getDefaultCameraDist()), new THREE.Vector3(0, 0, 0), 800);
});

// Mobile sidebar collapse (start collapsed on small screens so Earth is immediately visible)
const topLeftPanel = document.getElementById('hud-top-left');
if (isMobileViewport()) {
  topLeftPanel.classList.add('collapsed');
}
topLeftPanel.querySelector('.brand-row').addEventListener('click', () => {
  if (!isMobileViewport()) return;
  topLeftPanel.classList.toggle('collapsed');
});
topLeftPanel.querySelector('#sidebar-body').addEventListener('click', (e) => {
  if (!isMobileViewport() || topLeftPanel.classList.contains('collapsed')) return;
  // Keep open when interacting with search input, dropdowns, display toggles, or the Close Approaches list toggle
  if (e.target.closest('input, select, label.toggle-row, .search-wrap, #btn-toggle-conjunctions, #conj-panel')) return;
  topLeftPanel.classList.add('collapsed');
});

// Touch swipe-up to fold / swipe-down on header to expand on mobile
let menuTouchStart = null;
topLeftPanel.addEventListener('touchstart', (e) => {
  if (!isMobileViewport() || e.touches.length !== 1) return;
  const t = e.touches[0];
  const atBottom =
    topLeftPanel.scrollTop + topLeftPanel.clientHeight >= topLeftPanel.scrollHeight - 6;
  menuTouchStart = {
    x: t.clientX,
    y: t.clientY,
    onHeader: Boolean(e.target.closest('.brand-row')),
    atBottom,
  };
}, { passive: true });

topLeftPanel.addEventListener('touchend', (e) => {
  if (!menuTouchStart || !isMobileViewport() || e.changedTouches.length !== 1) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - menuTouchStart.x;
  const dy = t.clientY - menuTouchStart.y;
  const isVertical = Math.abs(dy) > Math.abs(dx) * 1.2;
  const isCollapsed = topLeftPanel.classList.contains('collapsed');

  if (isVertical) {
    if (!isCollapsed && dy < -42 && (menuTouchStart.onHeader || menuTouchStart.atBottom)) {
      topLeftPanel.classList.add('collapsed');
    } else if (isCollapsed && dy > 32 && menuTouchStart.onHeader) {
      topLeftPanel.classList.remove('collapsed');
    }
  }
  menuTouchStart = null;
}, { passive: true });

// --- Catalog Loading & CelesTrak Sync ---
const dataStatusEl = document.getElementById('data-status');
const btnSync = document.getElementById('btn-sync-celestrak');

function rebuildCombinedCatalog() {
  const combined =
    state.showDebris && state.debrisCatalog?.length
      ? [...state.activeCatalog, ...state.debrisCatalog]
      : [...state.activeCatalog];

  const prevCat = state.activeCategory;
  state.catalog = combined;
  state.selectedIndex = -1;
  state.selectedSatrec = null;
  state.workerReady = false;
  state.workerBusy = false;

  buildSatellitePoints(combined);
  updateCategoryCounts();
  applyCategoryFilter(prevCat);
  setActiveCategoryChip(prevCat);
  dataStatusEl.textContent =
    state.showDebris && state.debrisCatalog?.length
      ? `${state.baseStatusLabel} + ${state.debrisCatalog.length.toLocaleString()} debris`
      : state.baseStatusLabel;

  propagatorWorker.postMessage({
    type: 'init',
    omms: combined.map((e) => e.omm),
  });
}

function loadCatalog(entries, statusLabel) {
  if (state.orbitHistory) {
    applyOrbitHistory(entries, state.orbitHistory);
  }
  state.activeCatalog = entries;
  state.baseStatusLabel = statusLabel;
  rebuildCombinedCatalog();
}

btnSync.addEventListener('click', async () => {
  btnSync.disabled = true;
  btnSync.textContent = 'Syncing...';
  dataStatusEl.textContent = 'Querying CelesTrak GP CSV...';
  const prevNorad = state.selectedNorad;
  const prevFollow = state.followSelected;
  const prevInspect = state.inspect3D;
  try {
    const liveEntries = await fetchLiveCelesTrak('active');
    loadCatalog(liveEntries, `Live CelesTrak GP (${liveEntries.length.toLocaleString()} active)`);
    const kept = prevNorad != null && selectByNorad(prevNorad, false);
    if (kept) {
      state.followSelected = prevFollow;
      state.inspect3D = prevInspect;
      syncFollowButtons();
    } else if (!isMobileViewport()) {
      selectByNorad(25544, false);
    } else {
      selectSatellite(-1);
    }
  } catch (err) {
    dataStatusEl.textContent = `CelesTrak offline (${err.message}) — 10k+ local SGP4 seed`;
  } finally {
    btnSync.disabled = false;
    btnSync.textContent = 'Sync CelesTrak';
  }
});

document.getElementById('csv-upload').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const prevNorad = state.selectedNorad;
  try {
    const text = await file.text();
    const parsed = parseCelesTrakCsv(text);
    if (parsed.length === 0) throw new Error('No valid GP rows found');
    loadCatalog(parsed, `Loaded ${file.name} (${parsed.length.toLocaleString()} objects)`);
    if (prevNorad == null || !selectByNorad(prevNorad, false)) {
      selectSatellite(0, { fly: false });
    }
  } catch (err) {
    dataStatusEl.textContent = `CSV parse error: ${err.message}`;
  }
  e.target.value = '';
});

// --- Initialize Sunlit View, Ground Station & 10,000+ SGP4 Catalog ---
updateEarthAndSun(new Date(state.simTimeMs));
camera.position.copy(getSunlitDefaultCameraPos(getDefaultCameraDist()));
controls.target.set(0, 0, 0);
controls.update();

const seedCatalog = generateSeedCatalog(new Date());
loadCatalog(
  seedCatalog,
  `Catalog: ${seedCatalog.length.toLocaleString()} SGP4 orbits (Web Worker)`
);
setGroundStation(STATION_PRESETS.zurich, 'zurich');
if (!isMobileViewport()) {
  selectByNorad(25544, false);
}

// Load pre-computed upcoming close approaches (approximate SGP4 screening)
fetchConjunctions().then((data) => {
  if (!data) {
    conjCountEl.textContent = '0';
    return;
  }
  state.conjunctionsData = data;
  renderConjunctionList(data);
});

// Load rolling 7-day per-NORAD orbital decay history if published
fetchOrbitHistory().then((history) => {
  if (!history) return;
  state.orbitHistory = history;
  const matched = applyOrbitHistory(state.catalog, history);
  if (matched > 0) {
    refreshSatelliteColors();
    updateCategoryCounts();
    applyCategoryFilter(state.activeCategory);
    if (state.selectedIndex >= 0) {
      const sat = state.catalog[state.selectedIndex];
      updateInspectorBadge(sat);
      renderOrbitTrend(sat);
    }
  }
});

// On GitHub Pages, automatically load the scheduled CelesTrak GP CSV snapshot if present
fetchStaticSnapshot().then((liveSnapshot) => {
  if (!liveSnapshot) return;
  const currentNorad =
    state.selectedNorad != null
      ? state.selectedNorad
      : isMobileViewport()
        ? null
        : 25544;
  loadCatalog(
    liveSnapshot,
    `Live CelesTrak GP Snapshot (${liveSnapshot.length.toLocaleString()} active)`
  );
  if (currentNorad != null && !selectByNorad(currentNorad, false)) {
    selectSatellite(-1);
  }
});

// --- Resize Handler ---
window.addEventListener('resize', () => {
  applyCameraFraming();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Main Animation Loop ---
let prevFrameMs = performance.now();
let lastWorkerDispatchMs = 0;
let fpsAccum = 0;
let fpsFrames = 0;
const statFps = document.getElementById('stat-fps');
const _prevTarget = new THREE.Vector3();
const _origin = new THREE.Vector3(0, 0, 0);

function formatUtc(date) {
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function animate(nowMs) {
  requestAnimationFrame(animate);

  const dtSec = Math.min((nowMs - prevFrameMs) / 1000, 0.1);
  prevFrameMs = nowMs;

  if (!state.paused) {
    state.simTimeMs += dtSec * 1000 * state.speed;
  }

  const simDate = new Date(state.simTimeMs);
  updateEarthAndSun(simDate);
  updateSelectedSatelliteRealtime(simDate);
  if (state.activeConjunction) updateActiveConjunctionVisuals(simDate);
  simUtcEl.textContent = formatUtc(simDate);

  // Dispatch Web Worker batch propagation (~20-30 Hz, non-blocking)
  if (nowMs - lastWorkerDispatchMs >= 33) {
    requestWorkerPropagate();
    lastWorkerDispatchMs = nowMs;
  }

  // Smooth fly-to transition
  if (flyAnim) {
    const t = Math.min((nowMs - flyAnim.startTime) / flyAnim.duration, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, ease);
    controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, ease);
    if (t >= 1) flyAnim = null;
  } else if ((state.followSelected || state.inspect3D) && state.selectedIndex >= 0) {
    _prevTarget.copy(controls.target);
    controls.target.lerp(_selPos, state.inspect3D ? 0.35 : 0.14);
    camera.position.add(controls.target.clone().sub(_prevTarget));
  } else {
    controls.target.lerp(_origin, 0.08);
  }

  controls.update();
  renderer.render(scene, camera);

  fpsAccum += dtSec;
  fpsFrames++;
  if (fpsAccum >= 0.5) {
    statFps.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
    fpsAccum = 0;
    fpsFrames = 0;
  }
}

requestAnimationFrame(animate);
