import * as THREE from 'three';
import { feature, mesh as topoMesh } from 'topojson-client';
import landAtlas from 'world-atlas/land-50m.json';
import countriesAtlas from 'world-atlas/countries-110m.json';

export const EARTH_RADIUS_KM = 6371.0;

// Major metropolitan population clusters [lat, lon, intensity, radiusDeg] for realistic night lights
const CITY_CLUSTERS = [
  // Europe
  [51.5, -0.1, 1.0, 2.8], [48.8, 2.3, 1.0, 2.8], [52.4, 4.9, 0.95, 2.5], [50.9, 6.9, 0.95, 2.8],
  [52.5, 13.4, 0.85, 2.2], [45.5, 9.2, 0.95, 2.5], [41.9, 12.5, 0.85, 2.2], [40.4, -3.7, 0.85, 2.2],
  [41.4, 2.2, 0.8, 1.8], [47.4, 8.5, 0.85, 1.9], [48.2, 16.4, 0.78, 2.0], [52.2, 21.0, 0.8, 2.2],
  [55.7, 37.6, 0.95, 3.0], [59.9, 30.3, 0.75, 2.0], [59.3, 18.1, 0.65, 1.6], [41.0, 29.0, 0.9, 2.3],
  [37.9, 23.7, 0.7, 1.6], [53.4, -2.2, 0.85, 2.0], [45.8, 4.8, 0.72, 1.8], [50.1, 14.4, 0.75, 1.8],
  // North America
  [40.7, -74.0, 1.0, 3.2], [38.9, -77.0, 0.95, 2.6], [42.3, -71.0, 0.88, 2.2], [41.9, -87.6, 0.95, 3.0],
  [43.7, -79.4, 0.88, 2.4], [45.5, -73.6, 0.78, 2.0], [34.0, -118.2, 1.0, 2.8], [37.7, -122.4, 0.9, 2.4],
  [47.6, -122.3, 0.8, 2.0], [32.8, -96.8, 0.9, 2.6], [29.8, -95.4, 0.9, 2.5], [33.7, -84.4, 0.85, 2.4],
  [25.8, -80.2, 0.88, 2.2], [33.4, -112.0, 0.8, 2.0], [39.7, -105.0, 0.75, 2.0], [19.4, -99.1, 0.95, 2.8],
  [25.7, -100.3, 0.72, 1.8], [20.7, -103.3, 0.72, 1.8], [42.3, -83.0, 0.85, 2.2], [39.9, -75.1, 0.9, 2.2],
  // East & South Asia
  [35.7, 139.7, 1.0, 2.8], [34.7, 135.5, 0.95, 2.4], [37.5, 127.0, 0.95, 2.4], [31.2, 121.5, 1.0, 3.2],
  [39.9, 116.4, 1.0, 3.2], [22.3, 114.2, 1.0, 2.8], [23.1, 113.3, 0.95, 2.6], [30.6, 104.1, 0.85, 2.5],
  [30.6, 114.3, 0.88, 2.6], [25.0, 121.5, 0.9, 1.8], [28.6, 77.2, 1.0, 3.2], [19.1, 72.9, 0.95, 2.8],
  [12.9, 77.6, 0.88, 2.4], [22.6, 88.4, 0.9, 2.6], [13.1, 80.3, 0.85, 2.2], [24.9, 67.0, 0.82, 2.2],
  [31.5, 74.3, 0.85, 2.4], [23.8, 90.4, 0.82, 2.2], [13.7, 100.5, 0.88, 2.4], [1.3, 103.8, 0.92, 1.8],
  [-6.2, 106.8, 0.88, 2.4], [14.6, 121.0, 0.85, 2.0], [10.8, 106.7, 0.78, 2.0], [21.0, 105.8, 0.75, 1.8],
  // Middle East & Africa
  [30.0, 31.2, 1.0, 2.4], [25.2, 55.3, 0.92, 2.0], [24.7, 46.7, 0.82, 2.2], [32.1, 34.8, 0.88, 1.8],
  [35.7, 51.4, 0.85, 2.2], [33.3, 44.4, 0.75, 2.0], [33.6, -7.6, 0.7, 1.8], [36.8, 3.0, 0.72, 1.8],
  [6.5, 3.4, 0.78, 2.0], [-26.2, 28.0, 0.82, 2.2], [-33.9, 18.4, 0.68, 1.6], [-1.3, 36.8, 0.65, 1.6],
  // South America & Oceania
  [-23.5, -46.6, 0.95, 2.8], [-22.9, -43.2, 0.88, 2.2], [-34.6, -58.4, 0.9, 2.4], [-33.4, -70.6, 0.78, 1.8],
  [4.7, -74.1, 0.75, 1.8], [-12.0, -77.0, 0.72, 1.8], [10.5, -66.9, 0.72, 1.8],
  [-33.9, 151.2, 0.85, 2.0], [-37.8, 145.0, 0.82, 2.0], [-27.5, 153.0, 0.72, 1.8], [-36.8, 174.8, 0.68, 1.5],
];

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x, y, octaves = 4) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function lonLatToXY(lon, lat, width, height) {
  const x = ((lon + 180) / 360) * width;
  const y = ((90 - lat) / 180) * height;
  return [x, y];
}

function traceRing(ctx, ring, width, height) {
  if (!ring || ring.length < 2) return;
  let [prevX, prevY] = lonLatToXY(ring[0][0], ring[0][1], width, height);
  ctx.moveTo(prevX, prevY);
  for (let i = 1; i < ring.length; i++) {
    const [x, y] = lonLatToXY(ring[i][0], ring[i][1], width, height);
    if (Math.abs(x - prevX) > width * 0.5) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
    prevX = x;
    prevY = y;
  }
}

function traceGeometry(ctx, geom, width, height) {
  if (!geom) return;
  if (geom.type === 'Polygon') {
    for (const ring of geom.coordinates) {
      traceRing(ctx, ring, width, height);
    }
  } else if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        traceRing(ctx, ring, width, height);
      }
    }
  } else if (geom.type === 'LineString') {
    traceRing(ctx, geom.coordinates, width, height);
  } else if (geom.type === 'MultiLineString') {
    for (const line of geom.coordinates) {
      traceRing(ctx, line, width, height);
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const child of geom.geometries) {
      traceGeometry(ctx, child, width, height);
    }
  }
}

function traceFeatureCollection(ctx, geo, width, height) {
  ctx.beginPath();
  if (geo.type === 'FeatureCollection') {
    for (const f of geo.features) traceGeometry(ctx, f.geometry, width, height);
  } else {
    traceGeometry(ctx, geo.geometry, width, height);
  }
}

function createEarthTextures() {
  const width = 2048;
  const height = 1024;

  const landGeo = feature(landAtlas, landAtlas.objects.land);
  const borderLines = topoMesh(countriesAtlas, countriesAtlas.objects.countries, (a, b) => a !== b);

  // 1. Land mask canvas (white = land, black = ocean)
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const mCtx = maskCanvas.getContext('2d');
  mCtx.fillStyle = '#000000';
  mCtx.fillRect(0, 0, width, height);
  mCtx.fillStyle = '#ffffff';
  traceFeatureCollection(mCtx, landGeo, width, height);
  mCtx.fill('evenodd');

  // 2. High-contrast Day Albedo Texture (vivid oceans + crisp continental biomes)
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = width;
  dayCanvas.height = height;
  const dCtx = dayCanvas.getContext('2d');

  // Rich orbital ocean bathymetry gradient
  const oceanGrad = dCtx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0.0, '#2a557c');
  oceanGrad.addColorStop(0.14, '#133d6b');
  oceanGrad.addColorStop(0.5, '#0b2d58');
  oceanGrad.addColorStop(0.86, '#133d6b');
  oceanGrad.addColorStop(1.0, '#2d5980');
  dCtx.fillStyle = oceanGrad;
  dCtx.fillRect(0, 0, width, height);

  // Shallow turquoise continental shelf glow hugging coastlines
  dCtx.save();
  dCtx.filter = 'blur(11px)';
  dCtx.strokeStyle = 'rgba(56, 178, 212, 0.72)';
  dCtx.lineWidth = 14;
  traceFeatureCollection(dCtx, landGeo, width, height);
  dCtx.stroke();
  dCtx.restore();

  // Inner bright coastal reef rim
  dCtx.save();
  dCtx.filter = 'blur(3px)';
  dCtx.strokeStyle = 'rgba(84, 210, 232, 0.65)';
  dCtx.lineWidth = 4;
  traceFeatureCollection(dCtx, landGeo, width, height);
  dCtx.stroke();
  dCtx.restore();

  // Clip strictly to continental land and paint lush, readable biomes
  dCtx.save();
  traceFeatureCollection(dCtx, landGeo, width, height);
  dCtx.clip('evenodd');

  const landGrad = dCtx.createLinearGradient(0, 0, 0, height);
  landGrad.addColorStop(0.0, '#edf4fa'); // Arctic ice
  landGrad.addColorStop(0.11, '#a9bdb4'); // Tundra
  landGrad.addColorStop(0.22, '#4d7c54'); // Boreal & temperate forest
  landGrad.addColorStop(0.35, '#9d9364'); // Subtropical steppe/savanna
  landGrad.addColorStop(0.47, '#3f7f48'); // Equatorial rainforest
  landGrad.addColorStop(0.55, '#3b7944'); // Tropical green
  landGrad.addColorStop(0.67, '#a58d60'); // Southern arid belt
  landGrad.addColorStop(0.8, '#5f7d5b'); // Southern temperate
  landGrad.addColorStop(0.88, '#dce7f0'); // Antarctic margin
  landGrad.addColorStop(1.0, '#f2f7fc'); // Antarctic ice sheet
  dCtx.fillStyle = landGrad;
  dCtx.fillRect(0, 0, width, height);

  // Distinct geographic biome regions (deserts, mountain chains, rainforests, Greenland ice)
  const biomeRegions = [
    // Deserts (warm sand/ochre)
    [23, 14, 28, 12, 'rgba(216, 186, 130, 0.88)'], // Sahara
    [24, 46, 17, 10, 'rgba(214, 182, 126, 0.86)'], // Arabian Peninsula
    [41, 66, 20, 9, 'rgba(182, 162, 118, 0.72)'], // Central Asia / Gobi
    [-25, 134, 17, 9, 'rgba(208, 148, 102, 0.86)'], // Australian Outback
    [33, -110, 12, 8, 'rgba(194, 166, 120, 0.72)'], // US Southwest / Sonora
    [-24, 18, 9, 8, 'rgba(196, 168, 122, 0.72)'], // Kalahari / Namib
    // Rainforests (vivid emerald)
    [-3, -62, 18, 11, 'rgba(38, 112, 52, 0.78)'], // Amazon Basin
    [0, 22, 14, 9, 'rgba(42, 116, 56, 0.72)'], // Congo Basin
    [2, 110, 18, 10, 'rgba(46, 122, 62, 0.68)'], // Maritime SE Asia
    // High-altitude snow/ice caps
    [72, -42, 22, 10, 'rgba(238, 246, 252, 0.94)'], // Greenland
    [33, 86, 15, 7, 'rgba(202, 198, 184, 0.75)'], // Tibetan Plateau / Himalayas
    [-22, -68, 5, 22, 'rgba(186, 174, 154, 0.65)'], // Andes spine
  ];
  for (const [lat, lon, rLon, rLat, color] of biomeRegions) {
    const [cx, cy] = lonLatToXY(lon, lat, width, height);
    const rx = (rLon / 360) * width;
    const ry = (rLat / 180) * height;
    const g = dCtx.createRadialGradient(cx, cy, rx * 0.1, cx, cy, Math.max(rx, ry));
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    dCtx.save();
    dCtx.translate(cx, cy);
    dCtx.scale(1, ry / rx);
    dCtx.fillStyle = g;
    dCtx.beginPath();
    dCtx.arc(0, 0, rx, 0, Math.PI * 2);
    dCtx.fill();
    dCtx.restore();
  }

  // Terrain relief & ocean abyssal texture micro-detail
  const imgData = dCtx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const maskData = mCtx.getImageData(0, 0, width, height).data;
  for (let y = 0; y < height; y++) {
    const ny = y / 38;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (maskData[idx] > 128) {
        const n = fbm(x / 38, ny, 3);
        const mod = 0.86 + n * 0.3;
        data[idx] = Math.min(255, data[idx] * mod);
        data[idx + 1] = Math.min(255, data[idx + 1] * mod);
        data[idx + 2] = Math.min(255, data[idx + 2] * mod);
      } else {
        const n = valueNoise(x / 64, y / 64);
        const mod = 0.88 + n * 0.24;
        data[idx] = Math.min(255, data[idx] * mod);
        data[idx + 1] = Math.min(255, data[idx + 1] * mod);
        data[idx + 2] = Math.min(255, data[idx + 2] * mod);
      }
    }
  }
  dCtx.putImageData(imgData, 0, 0);

  // Crisp subtle country borders on land
  dCtx.strokeStyle = 'rgba(235, 245, 255, 0.26)';
  dCtx.lineWidth = 0.9;
  dCtx.beginPath();
  traceGeometry(dCtx, borderLines, width, height);
  dCtx.stroke();
  dCtx.restore();

  // Sharp coastline edge highlight so continents read cleanly at every zoom
  dCtx.strokeStyle = 'rgba(182, 232, 248, 0.52)';
  dCtx.lineWidth = 1.25;
  traceFeatureCollection(dCtx, landGeo, width, height);
  dCtx.stroke();

  // 3. Night texture (readable dark continents vs deep ocean + glowing cities)
  const nightCanvas = document.createElement('canvas');
  nightCanvas.width = width;
  nightCanvas.height = height;
  const nCtx = nightCanvas.getContext('2d');
  nCtx.fillStyle = '#050d1c';
  nCtx.fillRect(0, 0, width, height);

  nCtx.save();
  nCtx.fillStyle = '#111f33';
  traceFeatureCollection(nCtx, landGeo, width, height);
  nCtx.fill('evenodd');
  nCtx.strokeStyle = 'rgba(104, 178, 224, 0.34)';
  nCtx.lineWidth = 1.1;
  nCtx.stroke();
  nCtx.clip('evenodd');

  // Faint country borders on night side
  nCtx.strokeStyle = 'rgba(120, 170, 210, 0.14)';
  nCtx.lineWidth = 0.7;
  nCtx.beginPath();
  traceGeometry(nCtx, borderLines, width, height);
  nCtx.stroke();

  for (const [lat, lon, intensity, radDeg] of CITY_CLUSTERS) {
    const [cx, cy] = lonLatToXY(lon, lat, width, height);
    const r = (radDeg / 360) * width;
    const g = nCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0.0, `rgba(255, 224, 152, ${intensity * 0.95})`);
    g.addColorStop(0.28, `rgba(255, 184, 88, ${intensity * 0.56})`);
    g.addColorStop(0.65, `rgba(220, 128, 46, ${intensity * 0.18})`);
    g.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    nCtx.fillStyle = g;
    nCtx.beginPath();
    nCtx.arc(cx, cy, r, 0, Math.PI * 2);
    nCtx.fill();

    for (let k = 0; k < 14; k++) {
      const ang = hash2(lat + k, lon * 1.7) * Math.PI * 2;
      const dist = Math.pow(hash2(lon + k, lat * 2.3), 1.4) * r * 0.85;
      const px = cx + Math.cos(ang) * dist;
      const py = cy + Math.sin(ang) * dist;
      const alpha = (0.35 + 0.65 * hash2(k, lat + lon)) * intensity;
      nCtx.fillStyle = `rgba(255, 232, 175, ${alpha})`;
      nCtx.fillRect(px, py, 1.8, 1.8);
    }
  }
  nCtx.restore();

  // 4. Specular mask (ocean = glossy, land = matte)
  const specCanvas = document.createElement('canvas');
  specCanvas.width = width;
  specCanvas.height = height;
  const sCtx = specCanvas.getContext('2d');
  sCtx.fillStyle = '#d8d8d8';
  sCtx.fillRect(0, 0, width, height);
  sCtx.fillStyle = '#101010';
  traceFeatureCollection(sCtx, landGeo, width, height);
  sCtx.fill('evenodd');

  // 5. Light wispy procedural cloud layer (subtle enough never to obscure continents)
  const cw = 1024;
  const ch = 512;
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = cw;
  cloudCanvas.height = ch;
  const cCtx = cloudCanvas.getContext('2d');
  const cloudImg = cCtx.createImageData(cw, ch);
  const cData = cloudImg.data;
  for (let y = 0; y < ch; y++) {
    const v = y / ch;
    const latBand = Math.abs(v - 0.5) * 2;
    const bandBoost =
      0.13 * Math.exp(-Math.pow((latBand - 0.05) / 0.13, 2)) +
      0.15 * Math.exp(-Math.pow((latBand - 0.56) / 0.17, 2));
    for (let x = 0; x < cw; x++) {
      const angle = (x / cw) * Math.PI * 2;
      const sx = Math.cos(angle) * 2.5 + 4.0;
      const sz = Math.sin(angle) * 2.5 + 4.0;
      const n1 = fbm(sx + v * 1.4, sz + v * 6.5, 4);
      const n2 = fbm(sx * 2.1 - 3.0, v * 11.0 + sz * 1.7, 3);
      const density = n1 * 0.65 + n2 * 0.35 + bandBoost;
      const alpha = Math.max(0, Math.min(1, (density - 0.62) * 2.4));
      const idx = (y * cw + x) * 4;
      cData[idx] = 240;
      cData[idx + 1] = 247;
      cData[idx + 2] = 255;
      cData[idx + 3] = Math.floor(alpha * 135);
    }
  }
  cCtx.putImageData(cloudImg, 0, 0);

  const makeTex = (canvas, isColor = true) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    dayMap: makeTex(dayCanvas, true),
    nightMap: makeTex(nightCanvas, true),
    specMap: makeTex(specCanvas, false),
    cloudMap: makeTex(cloudCanvas, true),
  };
}

function createGraticule(radius) {
  const positions = [];
  const r = radius * 1.003;

  for (let lat = -60; lat <= 60; lat += 30) {
    const phi = THREE.MathUtils.degToRad(lat);
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const segs = 128;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      positions.push(
        r * cosPhi * Math.cos(a0), r * sinPhi, -r * cosPhi * Math.sin(a0),
        r * cosPhi * Math.cos(a1), r * sinPhi, -r * cosPhi * Math.sin(a1)
      );
    }
  }

  for (let lon = 0; lon < 360; lon += 30) {
    const lam = THREE.MathUtils.degToRad(lon);
    const cosLam = Math.cos(lam);
    const sinLam = Math.sin(lam);
    const segs = 64;
    for (let i = 0; i < segs; i++) {
      const p0 = -Math.PI / 2 + (i / segs) * Math.PI;
      const p1 = -Math.PI / 2 + ((i + 1) / segs) * Math.PI;
      positions.push(
        r * Math.cos(p0) * cosLam, r * Math.sin(p0), -r * Math.cos(p0) * sinLam,
        r * Math.cos(p1) * cosLam, r * Math.sin(p1), -r * Math.cos(p1) * sinLam
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0x8cc8ec,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.visible = false;
  return lines;
}

export function createEarthSystem() {
  const earthGroup = new THREE.Group();
  const { dayMap, nightMap, specMap, cloudMap } = createEarthTextures();

  const uniforms = {
    uDayMap: { value: dayMap },
    uNightMap: { value: nightMap },
    uSpecMap: { value: specMap },
    uSunDir: { value: new THREE.Vector3(1, 0.2, 0.4).normalize() },
    uUseSun: { value: 1.0 },
  };

  const earthMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDayMap;
      uniform sampler2D uNightMap;
      uniform sampler2D uSpecMap;
      uniform vec3 uSunDir;
      uniform float uUseSun;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 dayTex = texture2D(uDayMap, vUv).rgb;
        vec3 nightTex = texture2D(uNightMap, vUv).rgb;
        float oceanSpec = texture2D(uSpecMap, vUv).r;

        float ndotl = dot(N, L);
        float dayFactor = mix(1.0, smoothstep(-0.14, 0.20, ndotl), uUseSun);
        float diffuse = mix(1.0, pow(max(ndotl, 0.0), 0.52), uUseSun);

        // Soft warm twilight band right on the solar terminator
        float twilight = uUseSun * exp(-pow((ndotl + 0.02) / 0.10, 2.0));
        vec3 twilightTint = vec3(0.88, 0.36, 0.14) * twilight * 0.20;

        // Ocean sun glint
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 42.0) * oceanSpec * max(ndotl, 0.0) * 0.38 * uUseSun;

        // Subtle atmospheric Fresnel limb scattering (reduced on day side for crisp geography)
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
        vec3 rimColor = vec3(0.28, 0.64, 1.0) * fresnel * (0.24 + 0.32 * dayFactor);

        // Compensate linear-sampled sRGB day texture so sunlit continents & oceans are vivid and clear
        vec3 dayClear = pow(max(dayTex, vec3(0.0)), vec3(0.68));
        vec3 dayLit = dayClear * (0.48 + 0.78 * diffuse) + vec3(0.88, 0.95, 1.0) * spec;
        // Keep dark-side continents gently legible with subtle earthshine + warm city lights
        vec3 nightLit = nightTex * 1.4 + dayTex * 0.14;

        vec3 color = mix(nightLit, dayLit, dayFactor) + twilightTint + rimColor;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

  const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(1.0, 96, 64), earthMat);
  earthGroup.add(earthMesh);

  // Subtle cloud layer
  const cloudUniforms = {
    uCloudMap: { value: cloudMap },
    uSunDir: uniforms.uSunDir,
    uUseSun: uniforms.uUseSun,
  };
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: cloudUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uUseSun;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vec4 c = texture2D(uCloudMap, vUv);
        float ndotl = dot(normalize(vWorldNormal), normalize(uSunDir));
        float lit = mix(0.92, 0.18 + 0.82 * smoothstep(-0.18, 0.24, ndotl), uUseSun);
        gl_FragColor = vec4(c.rgb * lit, c.a * 0.28);
      }
    `,
  });
  const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(1.007, 64, 48), cloudMat);
  earthGroup.add(cloudMesh);

  // Outer Fresnel atmosphere glow
  const atmoMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: uniforms.uSunDir,
      uUseSun: uniforms.uUseSun,
    },
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uUseSun;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float rim = pow(clamp(0.68 - dot(-N, V), 0.0, 1.0), 3.4);
        float sunSide = mix(0.8, 0.26 + 0.74 * smoothstep(-0.35, 0.45, dot(N, normalize(uSunDir))), uUseSun);
        vec3 glow = vec3(0.28, 0.65, 1.0) * rim * sunSide * 0.92;
        gl_FragColor = vec4(glow, rim * sunSide * 0.85);
      }
    `,
  });
  const atmosphereMesh = new THREE.Mesh(new THREE.SphereGeometry(1.062, 64, 48), atmoMat);
  earthGroup.add(atmosphereMesh);

  const graticule = createGraticule(1.0);
  earthGroup.add(graticule);

  return {
    earthGroup,
    earthMesh,
    cloudMesh,
    atmosphereMesh,
    graticule,
    setSunDirection(dir) {
      uniforms.uSunDir.value.copy(dir).normalize();
    },
    setUseSun(enabled) {
      uniforms.uUseSun.value = enabled ? 1.0 : 0.0;
    },
    setAtmosphereVisible(enabled) {
      cloudMesh.visible = enabled;
      atmosphereMesh.visible = enabled;
    },
    setGraticuleVisible(enabled) {
      graticule.visible = enabled;
    },
  };
}

export function createStarfield(count = 4200, radius = 160) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  const tints = [
    new THREE.Color(0xcad8ff),
    new THREE.Color(0xf4f7ff),
    new THREE.Color(0xfff4e0),
    new THREE.Color(0xffdcb0),
  ];

  for (let i = 0; i < count; i++) {
    const u = hash2(i, 1.13);
    const v = hash2(i, 4.71);
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const r = radius + hash2(i, 9.2) * 30;

    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const tint = tints[Math.floor(hash2(i, 7.3) * tints.length)];
    const brightness = 0.35 + Math.pow(hash2(i, 2.9), 2.2) * 0.65;
    colors[i * 3] = tint.r * brightness;
    colors[i * 3 + 1] = tint.g * brightness;
    colors[i * 3 + 2] = tint.b * brightness;
    sizes[i] = 0.7 + Math.pow(hash2(i, 5.5), 3.0) * 2.4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    vertexShader: /* glsl */ `
      attribute float aSize;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * (280.0 / max(-mvPosition.z, 1.0));
        gl_PointSize = clamp(gl_PointSize, 0.8, 3.2);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float alpha = smoothstep(0.5, 0.05, d);
        gl_FragColor = vec4(vColor, alpha * 0.88);
      }
    `,
  });

  return new THREE.Points(geo, mat);
}
