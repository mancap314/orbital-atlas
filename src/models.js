import * as THREE from 'three';

function createSolarPanelTexture(baseHex = '#103468', lineHex = '#3e78b8') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 128);

  ctx.strokeStyle = lineHex;
  ctx.lineWidth = 2;
  for (let x = 0; x <= 256; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }
  for (let y = 0; y <= 128; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(210, 232, 255, 0.25)';
  ctx.lineWidth = 1;
  for (let x = 8; x < 256; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createMaterials() {
  const blueSolarTex = createSolarPanelTexture('#0f2f64', '#4d8cd4');
  const goldSolarTex = createSolarPanelTexture('#704814', '#d8a642');

  return {
    whiteHull: new THREE.MeshStandardMaterial({
      color: 0xe6ecf2,
      metalness: 0.28,
      roughness: 0.42,
    }),
    silverMetal: new THREE.MeshStandardMaterial({
      color: 0xb8c4d0,
      metalness: 0.78,
      roughness: 0.28,
    }),
    darkMetal: new THREE.MeshStandardMaterial({
      color: 0x3b4450,
      metalness: 0.72,
      roughness: 0.36,
    }),
    goldFoil: new THREE.MeshStandardMaterial({
      color: 0xdca73c,
      metalness: 0.85,
      roughness: 0.26,
    }),
    blueSolar: new THREE.MeshStandardMaterial({
      map: blueSolarTex,
      metalness: 0.55,
      roughness: 0.24,
      emissive: 0x06152c,
    }),
    goldSolar: new THREE.MeshStandardMaterial({
      map: goldSolarTex,
      metalness: 0.52,
      roughness: 0.26,
      emissive: 0x241504,
    }),
    opticGlow: new THREE.MeshStandardMaterial({
      color: 0x62d4f0,
      emissive: 0x1b6d8a,
      metalness: 0.9,
      roughness: 0.1,
    }),
  };
}

// Local frame convention for all models:
//  -Y = Nadir (pointing toward Earth center)
//  +Z = Velocity (prograde flight direction)
//  +X = Orbit normal (starboard)

function buildStationModel(m) {
  const root = new THREE.Group();

  // Main Integrated Truss (spans along X)
  const truss = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.11, 0.11), m.silverMetal);
  root.add(truss);

  // Central Pressurized Habitat Spine (along Z)
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 1.35, 16), m.whiteHull);
  spine.rotation.x = Math.PI / 2;
  root.add(spine);

  // Forward Node + Science Labs (Columbus / Kibo)
  const crossLabs = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.78, 14), m.whiteHull);
  crossLabs.rotation.z = Math.PI / 2;
  crossLabs.position.set(0, -0.02, 0.32);
  root.add(crossLabs);

  // Docked visiting capsule at aft port
  const capsule = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.24, 12), m.whiteHull);
  capsule.rotation.x = -Math.PI / 2;
  capsule.position.set(0, 0, -0.78);
  root.add(capsule);

  // Nadir Cupola observation dome
  const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.08, 8), m.darkMetal);
  cupola.position.set(0, -0.15, 0.12);
  root.add(cupola);

  // 8 Golden Photovoltaic Solar Array Wings (4 Port, 4 Starboard)
  const wingGeo = new THREE.BoxGeometry(0.24, 0.018, 1.12);
  const wingOffsets = [-1.18, -0.84, 0.84, 1.18];
  for (const x of wingOffsets) {
    const fwdWing = new THREE.Mesh(wingGeo, m.goldSolar);
    fwdWing.position.set(x, 0, 0.64);
    root.add(fwdWing);

    const aftWing = new THREE.Mesh(wingGeo, m.goldSolar);
    aftWing.position.set(x, 0, -0.64);
    root.add(aftWing);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.24, 8), m.darkMetal);
    mast.rotation.x = Math.PI / 2;
    mast.position.set(x, 0, 0);
    root.add(mast);
  }

  // White thermal radiators
  const radGeo = new THREE.BoxGeometry(0.16, 0.015, 0.52);
  for (const x of [-0.42, 0.42]) {
    const rad = new THREE.Mesh(radGeo, m.whiteHull);
    rad.position.set(x, 0.03, -0.34);
    root.add(rad);
  }

  return root;
}

function buildScienceModel(m) {
  const root = new THREE.Group();

  // Main cylindrical telescope / EO optical tube
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.15, 20), m.silverMetal);
  barrel.rotation.x = Math.PI / 2;
  root.add(barrel);

  // Aft instrument bay (gold foil)
  const aftBay = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.24, 0.36, 16), m.goldFoil);
  aftBay.rotation.x = Math.PI / 2;
  aftBay.position.z = -0.45;
  root.add(aftBay);

  // Optical aperture rim + glass
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.04, 18), m.opticGlow);
  lens.rotation.x = Math.PI / 2;
  lens.position.z = 0.58;
  root.add(lens);

  // Open aperture door
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.025, 0.36), m.whiteHull);
  door.position.set(0, 0.24, 0.7);
  door.rotation.x = -0.65;
  root.add(door);

  // Dual blue solar wings
  const panelGeo = new THREE.BoxGeometry(0.95, 0.02, 0.34);
  for (const dir of [-1, 1]) {
    const wing = new THREE.Mesh(panelGeo, m.blueSolar);
    wing.position.set(dir * 0.78, 0, -0.05);
    root.add(wing);

    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), m.darkMetal);
    boom.rotation.z = Math.PI / 2;
    boom.position.set(dir * 0.28, 0, -0.05);
    root.add(boom);
  }

  // High-gain antenna dish
  const dish = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.45), m.whiteHull);
  dish.position.set(0, 0.34, -0.2);
  dish.rotation.x = Math.PI;
  root.add(dish);

  return root;
}

function buildGeoModel(m) {
  const root = new THREE.Group();

  // Gold thermal-foil main spacecraft bus
  const bus = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.56), m.goldFoil);
  root.add(bus);

  // Twin long north/south solar arrays (along X)
  const panelGeo = new THREE.BoxGeometry(1.45, 0.022, 0.44);
  for (const dir of [-1, 1]) {
    const yoke = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.32, 8), m.silverMetal);
    yoke.rotation.z = Math.PI / 2;
    yoke.position.set(dir * 0.4, 0, 0);
    root.add(yoke);

    const wing = new THREE.Mesh(panelGeo, m.blueSolar);
    wing.position.set(dir * 1.24, 0, 0);
    root.add(wing);
  }

  // Dual Earth-facing parabolic reflector dishes pointing nadir (-Y)
  for (const dz of [-0.36, 0.36]) {
    const dish = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.45),
      m.whiteHull
    );
    dish.position.set(0, -0.22, dz);
    dish.rotation.x = dz > 0 ? -0.35 : 0.35;
    root.add(dish);
  }

  // Nadir central feed horn array
  const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.18, 12), m.silverMetal);
  horn.position.set(0, -0.38, 0);
  root.add(horn);

  return root;
}

function buildGnssModel(m) {
  const root = new THREE.Group();

  // Octagonal navigation bus
  const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.48, 8), m.goldFoil);
  root.add(bus);

  // Nadir-facing L-band phased-array antenna deck (-Y)
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 16), m.silverMetal);
  deck.position.set(0, -0.27, 0);
  root.add(deck);

  // Ring of helical navigation antenna elements
  const elemGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.11, 8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const elem = new THREE.Mesh(elemGeo, m.whiteHull);
    elem.position.set(Math.cos(a) * 0.18, -0.34, Math.sin(a) * 0.18);
    root.add(elem);
  }

  // Dual blue solar wings
  const wingGeo = new THREE.BoxGeometry(1.15, 0.02, 0.38);
  for (const dir of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, m.blueSolar);
    wing.position.set(dir * 0.96, 0.02, 0);
    root.add(wing);
  }

  return root;
}

function buildLeoFlatSatModel(m) {
  const root = new THREE.Group();

  // Sleek flat Starlink-style phased-array chassis pointing nadir
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 0.92), m.silverMetal);
  root.add(chassis);

  // Nadir phased-array underside panel
  const underside = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.02, 0.84), m.darkMetal);
  underside.position.set(0, -0.045, 0);
  root.add(underside);

  // Single deployable shark-fin solar wing extending upward (+Y) and aft
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.58, 1.15, 0.02), m.blueSolar);
  wing.position.set(0, 0.62, -0.35);
  wing.rotation.x = -0.18;
  root.add(wing);

  // Optical inter-satellite laser link head
  const laser = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), m.opticGlow);
  laser.position.set(0, 0.07, 0.38);
  root.add(laser);

  return root;
}

export function createSpacecraftRig() {
  const materials = createMaterials();
  const rig = new THREE.Group();
  rig.visible = false;

  const models = {
    stations: buildStationModel(materials),
    science: buildScienceModel(materials),
    geo: buildGeoModel(materials),
    gnss: buildGnssModel(materials),
    leo: buildLeoFlatSatModel(materials),
  };

  for (const mesh of Object.values(models)) {
    mesh.visible = false;
    rig.add(mesh);
  }

  // Dedicated spacecraft lighting attached to scene (synced with Sun direction)
  const sunLight = new THREE.DirectionalLight(0xfff8ee, 2.8);
  const earthshineLight = new THREE.HemisphereLight(0x6da8dc, 0x16263a, 0.85);

  let activeCategory = null;
  const _nadir = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _rotMat = new THREE.Matrix4();

  return {
    rig,
    sunLight,
    earthshineLight,
    setCategory(category) {
      const target = models[category] ? category : 'leo';
      if (target === activeCategory) return;
      for (const [key, group] of Object.entries(models)) {
        group.visible = key === target;
      }
      activeCategory = target;
    },
    /**
     * Positions, orients (nadir + velocity), and smoothly scales the 3D spacecraft model
     * based on camera proximity.
     */
    update({ position, velocityDir, cameraPos, forceVisible = false }) {
      rig.position.copy(position);
      const camDist = cameraPos.distanceTo(position);

      // Reveal 3D model when zoomed within 1.85 scene units (or whenever inspecting/following)
      const shouldShow = forceVisible || camDist < 1.85;
      rig.visible = shouldShow;
      if (!shouldShow) return;

      // Orient -Y toward Earth center (nadir), +Z along velocity
      _nadir.copy(position).negate().normalize();
      _up.copy(_nadir).negate(); // +Y = zenith (away from Earth)
      _fwd.copy(velocityDir);
      if (_fwd.lengthSq() < 1e-6) {
        _fwd.set(0, 0, 1);
      } else {
        _fwd.normalize();
      }
      _right.crossVectors(_up, _fwd);
      if (_right.lengthSq() < 1e-6) {
        _right.set(1, 0, 0);
      } else {
        _right.normalize();
      }
      _fwd.crossVectors(_right, _up).normalize();
      _rotMat.makeBasis(_right, _up, _fwd);
      rig.quaternion.setFromRotationMatrix(_rotMat);

      // Adaptive scale: stays crisp and readable up close without overwhelming Earth when zoomed out
      const scale = THREE.MathUtils.clamp(camDist * 0.048, 0.008, 0.055);
      rig.scale.setScalar(scale);
    },
    setSunDirection(dir) {
      sunLight.position.copy(dir).multiplyScalar(50);
    },
  };
}
