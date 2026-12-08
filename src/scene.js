// 3D-сцена: студийный свет, модель Audi R8, кастомные диски, drift-интро, запуск двигателя и burnout.
import * as THREE from 'three';
import { createMaterial } from './materials.js';
import { attachOrbit } from './controls.js';
import { createCustomWheelSet } from './wheels.js';
import { CAMERA_PRESETS } from './config.js';

const MODEL_UNITS = 0.001;

export const WHEEL_HUBS = [
  { id: 'FL', x: 0.819, y: 0.313, z: 1.217, isFront: true },
  { id: 'FR', x: -0.819, y: 0.313, z: 1.217, isFront: true },
  { id: 'RL', x: 0.818, y: 0.313, z: -1.426, isFront: false },
  { id: 'RR', x: -0.818, y: 0.313, z: -1.426, isFront: false },
];

const HUB_PARTS = new Set(['metal 2', 'metal 1', 'chrome', 'Aluminium 1', 'Aluminum 2']);

function radialTexture(inner, outer, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size / 2;
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildEnvironment(renderer) {
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(
    new THREE.SphereGeometry(50, 24, 24),
    new THREE.MeshBasicMaterial({ color: 0x1e2430, side: THREE.BackSide }),
  ));

  const panels = [
    [0, 28, 0, 42, 1, 42, 4.5],
    [28, 10, 18, 1, 14, 34, 3.8],
    [-28, 10, -12, 1, 14, 34, 3.2],
    [0, 9, -34, 36, 8, 1, 2.8],
    [0, 6, 34, 28, 6, 1, 2.4],
  ];

  panels.forEach(([x, y, z, w, h, d, intensity]) => {
    const material = new THREE.MeshBasicMaterial();
    material.color.setScalar(intensity);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    panel.position.set(x, y, z);
    env.add(panel);
  });

  return new THREE.PMREMGenerator(renderer).fromScene(env).texture;
}

function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xdce6ff, 0x262b36, 1.1));

  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(6, 9, 5);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x8bb8ff, 1.05);
  rim.position.set(-6, 5, -6);
  scene.add(rim);
}

function buildShowroomRing() {
  const ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(2.65, 2.68, 96),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, side: THREE.DoubleSide }),
  );
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.005;
  return ringMesh;
}

function buildCarShadow() {
  const shadowMat = new THREE.MeshBasicMaterial({
    map: radialTexture('rgba(0,0,0,.72)', 'rgba(0,0,0,0)'),
    transparent: true,
    depthWrite: false,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 7.6), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.008;
  return shadow;
}

function isInsideWheelHub(x, y, z) {
  for (const hub of WHEEL_HUBS) {
    if (Math.abs(x - hub.x) < 0.14 && Math.hypot(y - hub.y, z - hub.z) < 0.22) return true;
  }
  return false;
}

function splitHubMesh(partName, positions, normals, indices, targetGroup) {
  const main = { pos: [], norm: [], idx: [], map: new Map() };
  const hub = { pos: [], norm: [], idx: [], map: new Map() };

  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t];
    const target = isInsideWheelHub(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]) ? hub : main;
    for (let k = 0; k < 3; k++) {
      const oldIdx = indices[t + k];
      let newIdx = target.map.get(oldIdx);
      if (newIdx === undefined) {
        newIdx = target.pos.length / 3;
        target.map.set(oldIdx, newIdx);
        target.pos.push(positions[oldIdx * 3], positions[oldIdx * 3 + 1], positions[oldIdx * 3 + 2]);
        target.norm.push(normals[oldIdx * 3], normals[oldIdx * 3 + 1], normals[oldIdx * 3 + 2]);
      }
      target.idx.push(newIdx);
    }
  }

  const out = [];
  for (const [bucket, isHub] of [[main, false], [hub, true]]) {
    if (!bucket.idx.length) continue;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.norm, 3));
    geom.setIndex(bucket.idx);
    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial());
    targetGroup.add(mesh);
    out.push({ name: partName, mesh, isStockHub: isHub });
  }
  return out;
}

function splitWheelMesh(partName, positions, normals, indices, spinPivots) {
  const buckets = WHEEL_HUBS.map(() => ({ pos: [], norm: [], idx: [], map: new Map() }));

  const getQuadrant = (x, z) => {
    if (x >= 0 && z >= 0) return 0;
    if (x < 0 && z >= 0) return 1;
    if (x >= 0 && z < 0) return 2;
    return 3;
  };

  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t];
    const q = getQuadrant(positions[i0 * 3], positions[i0 * 3 + 2]);
    const bucket = buckets[q];
    const hub = WHEEL_HUBS[q];

    for (let k = 0; k < 3; k++) {
      const oldIdx = indices[t + k];
      let newIdx = bucket.map.get(oldIdx);
      if (newIdx === undefined) {
        newIdx = bucket.pos.length / 3;
        bucket.map.set(oldIdx, newIdx);
        bucket.pos.push(
          positions[oldIdx * 3] - hub.x,
          positions[oldIdx * 3 + 1] - hub.y,
          positions[oldIdx * 3 + 2] - hub.z,
        );
        bucket.norm.push(normals[oldIdx * 3], normals[oldIdx * 3 + 1], normals[oldIdx * 3 + 2]);
      }
      bucket.idx.push(newIdx);
    }
  }

  return buckets.map((b, q) => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
    geom.setIndex(b.idx);
    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial());
    spinPivots[q].add(mesh);
    return { name: partName, mesh };
  });
}

async function loadParts(chassisGroup, spinPivots) {
  const [headerRes, binRes] = await Promise.all([fetch('/model/car.json'), fetch('/model/car.bin')]);
  if (!headerRes.ok || !binRes.ok) throw new Error('Файлы 3D-модели не найдены');
  const header = await headerRes.json();
  const buffer = await binRes.arrayBuffer();
  const { min, max } = header;
  const scale = [0, 1, 2].map((k) => (max[k] - min[k]) / 65535);

  const parts = [];
  for (const part of header.parts) {
    const quantized = new Int16Array(buffer, part.p, part.nv * 3);
    const normals8 = new Int8Array(buffer, part.n, part.nv * 4);
    const indices = new Uint32Array(buffer, part.i, part.ni);
    const positions = new Float32Array(part.nv * 3);
    const normals = new Float32Array(part.nv * 3);
    for (let i = 0; i < part.nv; i++) {
      for (let k = 0; k < 3; k++) {
        positions[i * 3 + k] = ((quantized[i * 3 + k] + 32768) * scale[k] + min[k]) * MODEL_UNITS;
        normals[i * 3 + k] = normals8[i * 4 + k] / 127;
      }
    }

    if (part.name === 'tyre' || part.name === 'rims 1') {
      parts.push(...splitWheelMesh(part.name, positions, normals, indices, spinPivots));
    } else if (HUB_PARTS.has(part.name)) {
      parts.push(...splitHubMesh(part.name, positions, normals, indices, chassisGroup));
    } else {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
      chassisGroup.add(mesh);
      parts.push({ name: part.name, mesh });
    }
  }
  return parts;
}

function createGlow(carRoot) {
  const spot = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 6.4),
    new THREE.MeshBasicMaterial({
      map: radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.95,
    }),
  );
  spot.rotation.x = -Math.PI / 2;
  spot.position.y = 0.025;
  const light = new THREE.PointLight(0xffffff, 7, 4.5);
  light.position.set(0, 0.14, 0);
  carRoot.add(spot, light);

  return {
    set(color) {
      const visible = color !== 'none';
      spot.visible = light.visible = visible;
      if (visible) {
        spot.material.color.set(color);
        light.color.set(color);
      }
    },
  };
}

// Система частиц дыма от задних колёс (для дрифта и burnout).
function createTireSmoke(scene) {
  const tex = radialTexture('rgba(225,230,238,0.58)', 'rgba(225,230,238,0)', 128);
  const pool = [];
  for (let i = 0; i < 140; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    scene.add(sprite);
    pool.push({ sprite, mat, life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, size0: 0.25, size1: 1.4, op0: 0.4 });
  }

  let cursor = 0;
  return {
    emit(worldPos, dirX, dirZ, intensity = 1, spread = 0.5) {
      const p = pool[cursor];
      cursor = (cursor + 1) % pool.length;
      p.life = 0.001;
      p.maxLife = 0.85 + Math.random() * 0.55;
      p.sprite.position.set(
        worldPos.x + (Math.random() - 0.5) * 0.22,
        0.07 + Math.random() * 0.07,
        worldPos.z + (Math.random() - 0.5) * 0.22,
      );
      p.vx = -dirX * (1.0 + Math.random() * 0.9) + (Math.random() - 0.5) * spread;
      p.vy = 0.45 + Math.random() * 0.42;
      p.vz = -dirZ * (1.0 + Math.random() * 0.9) + (Math.random() - 0.5) * spread;
      p.size0 = 0.26 * Math.min(1.4, intensity);
      p.size1 = (1.35 + Math.random() * 0.55) * Math.min(1.5, 0.8 + intensity * 0.35);
      p.op0 = Math.min(0.55, 0.38 * intensity);
      p.mat.opacity = p.op0;
      p.sprite.scale.set(p.size0, p.size0, 1);
      p.sprite.visible = true;
    },
    update(dt) {
      for (const p of pool) {
        if (!p.sprite.visible) continue;
        p.life += dt;
        const k = p.life / p.maxLife;
        if (k >= 1) {
          p.sprite.visible = false;
          continue;
        }
        p.sprite.position.x += p.vx * dt;
        p.sprite.position.y += p.vy * dt;
        p.sprite.position.z += p.vz * dt;
        p.vx *= 0.96;
        p.vz *= 0.96;
        const s = p.size0 + (p.size1 - p.size0) * Math.sqrt(k);
        p.sprite.scale.set(s, s, 1);
        p.mat.opacity = p.op0 * (1 - k) * (1 - k);
      }
    },
    clear() {
      for (const p of pool) p.sprite.visible = false;
    },
  };
}

export async function createScene(canvas, stage, onAutoRotateChange) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1.6, 0.1, 100);
  scene.environment = buildEnvironment(renderer);
  addLights(scene);
  scene.add(buildShowroomRing());

  const carRoot = new THREE.Group();
  const chassisGroup = new THREE.Group();
  carRoot.add(buildCarShadow(), chassisGroup);
  scene.add(carRoot);

  const steerPivots = [];
  const spinPivots = [];
  WHEEL_HUBS.forEach((hub) => {
    const steer = new THREE.Group();
    steer.position.set(hub.x, hub.y, hub.z);
    const spin = new THREE.Group();
    steer.add(spin);
    carRoot.add(steer);
    steerPivots.push(steer);
    spinPivots.push(spin);
  });

  const parts = await loadParts(chassisGroup, spinPivots);
  const customWheels = await createCustomWheelSet(spinPivots, WHEEL_HUBS);
  const glow = createGlow(carRoot);
  const smoke = createTireSmoke(scene);
  const orbit = attachOrbit(canvas, camera, onAutoRotateChange);

  let lightsOn = true;
  let flashBoost = 0;

  // Состояние двигателя и burnout
  let engineRunning = false;
  let gasPressed = false;
  let burnoutLevel = 0;
  let burnoutHoldTime = 0;
  let burnoutSmokeTimer = 0;
  let rearSpinSpeed = 0;

  // Параметры drift-интро
  const DRIFT_DURATION = 2.8;
  const SMOKE_TAIL = 1.0;
  const P0 = new THREE.Vector3(-14, 0, -12);
  const P1 = new THREE.Vector3(-4.2, 0, -1.2);
  const P2 = new THREE.Vector3(0, 0, 0);

  const heroCamPos = new THREE.Vector3(
    CAMERA_PRESETS.hero.target[0] + Math.cos(CAMERA_PRESETS.hero.phi) * Math.sin(CAMERA_PRESETS.hero.theta) * CAMERA_PRESETS.hero.dist,
    CAMERA_PRESETS.hero.target[1] + Math.sin(CAMERA_PRESETS.hero.phi) * CAMERA_PRESETS.hero.dist,
    CAMERA_PRESETS.hero.target[2] + Math.cos(CAMERA_PRESETS.hero.phi) * Math.cos(CAMERA_PRESETS.hero.theta) * CAMERA_PRESETS.hero.dist,
  );
  const heroTarget = new THREE.Vector3(...CAMERA_PRESETS.hero.target);

  let introActive = false;
  let introFinished = false;
  let introTime = 0;
  let smokeTimer = 0;
  let onIntroCompleteCb = null;

  const evalBezier = (s, out) => {
    const u = 1 - s;
    out.set(
      u * u * P0.x + 2 * u * s * P1.x + s * s * P2.x,
      0,
      u * u * P0.z + 2 * u * s * P1.z + s * s * P2.z,
    );
    return out;
  };

  const evalBezierTangent = (s, out) => {
    const u = 1 - s;
    out.set(
      2 * u * (P1.x - P0.x) + 2 * s * (P2.x - P1.x),
      0,
      2 * u * (P1.z - P0.z) + 2 * s * (P2.z - P1.z),
    ).normalize();
    return out;
  };

  const posTmp = new THREE.Vector3();
  const tanTmp = new THREE.Vector3();
  const rearWorldL = new THREE.Vector3();
  const rearWorldR = new THREE.Vector3();
  const camGoalPos = new THREE.Vector3();
  const camGoalTarget = new THREE.Vector3();

  const applyLights = () => {
    parts.forEach((p) => {
      if (p.name === 'light') {
        p.mesh.material.emissiveIntensity = (lightsOn ? 1.4 : 0.05) + flashBoost * 3.5;
      } else if (p.name.startsWith('tail light')) {
        p.mesh.material.emissiveIntensity = (lightsOn ? 0.95 : 0.15) + flashBoost * 2.5;
      }
    });
  };

  const playDriftIntro = (onComplete) => {
    onIntroCompleteCb = onComplete || null;
    introActive = true;
    introFinished = false;
    introTime = 0;
    smokeTimer = 0;
    engineRunning = false;
    gasPressed = false;
    burnoutLevel = 0;
    burnoutHoldTime = 0;
    rearSpinSpeed = 0;
    smoke.clear();
    orbit.setEnabled(false);

    carRoot.position.copy(P0);
    carRoot.rotation.set(0, 0.9, 0);
    chassisGroup.position.set(0, 0, 0);
    chassisGroup.rotation.set(0, 0, 0);
    camera.position.set(-7.5, 1.75, -4.5);
    camera.lookAt(P0.x, 0.45, P0.z);
  };

  const startEngine = () => {
    engineRunning = true;
    flashBoost = 1;
    applyLights();
    setTimeout(() => { flashBoost = 0; applyLights(); }, 180);
    setTimeout(() => { flashBoost = 0.85; applyLights(); }, 300);
    setTimeout(() => { flashBoost = 0; applyLights(); }, 460);
  };

  const setGasPressed = (pressed) => {
    gasPressed = Boolean(pressed) && engineRunning;
  };

  const resetEngine = () => {
    engineRunning = false;
    gasPressed = false;
    burnoutLevel = 0;
    burnoutHoldTime = 0;
    rearSpinSpeed = 0;
    chassisGroup.position.set(0, 0, 0);
    chassisGroup.rotation.set(0, 0, 0);
  };

  const resize = () => {
    const w = Math.max(1, stage.clientWidth);
    const h = Math.max(1, stage.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(stage);
  resize();

  let lastTime = performance.now();

  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const elapsed = now * 0.001;

    if (introActive) {
      introTime += dt;
      const t = Math.min(1, introTime / DRIFT_DURATION);
      const ease = 1 - Math.pow(1 - t, 3);

      evalBezier(ease, posTmp);
      evalBezierTangent(ease, tanTmp);
      carRoot.position.copy(posTmp);

      const travelYaw = Math.atan2(tanTmp.x, tanTmp.z);
      const slipFade = t < 0.76 ? 1 : 1 - (t - 0.76) / 0.24;
      const slipAngle = 0.72 * slipFade;
      const alignBlend = t < 0.78 ? 0 : Math.pow((t - 0.78) / 0.22, 1.5);
      carRoot.rotation.y = (travelYaw + slipAngle) * (1 - alignBlend);

      const roll = -0.075 * slipFade;
      const dipWindow = t > 0.84 ? Math.sin(((t - 0.84) / 0.16) * Math.PI) : 0;
      chassisGroup.rotation.set(0.024 * dipWindow, 0, roll);

      const spinVel = 28 * (1 - t);
      spinPivots.forEach((p) => { p.rotation.x += spinVel * dt; });
      const counterSteer = -0.48 * slipFade;
      steerPivots[0].rotation.y = counterSteer;
      steerPivots[1].rotation.y = counterSteer;

      if (introTime <= DRIFT_DURATION + SMOKE_TAIL) {
        smokeTimer += dt;
        const emitInterval = t < 0.9 ? 0.025 : 0.06;
        if (smokeTimer >= emitInterval) {
          smokeTimer = 0;
          carRoot.updateMatrixWorld(true);
          rearWorldL.set(WHEEL_HUBS[2].x, 0.04, WHEEL_HUBS[2].z).applyMatrix4(carRoot.matrixWorld);
          rearWorldR.set(WHEEL_HUBS[3].x, 0.04, WHEEL_HUBS[3].z).applyMatrix4(carRoot.matrixWorld);
          const fadeOut = introTime > DRIFT_DURATION ? 1 - (introTime - DRIFT_DURATION) / SMOKE_TAIL : 1;
          smoke.emit(rearWorldL, tanTmp.x, tanTmp.z, fadeOut);
          smoke.emit(rearWorldR, tanTmp.x, tanTmp.z, fadeOut);
        }
      }

      const camBlend = t < 0.65 ? 0 : (t - 0.65) / 0.35;
      const smoothCam = camBlend * camBlend * (3 - 2 * camBlend);
      camGoalPos.set(posTmp.x + 6.4, 1.55, posTmp.z + 6.8).lerp(heroCamPos, smoothCam);
      camGoalTarget.set(posTmp.x, 0.45, posTmp.z).lerp(heroTarget, smoothCam);
      camera.position.lerp(camGoalPos, 0.22);
      camera.lookAt(camGoalTarget);

      if (t >= 1 && !introFinished) {
        introFinished = true;
        carRoot.position.set(0, 0, 0);
        carRoot.rotation.set(0, 0, 0);
        chassisGroup.rotation.set(0, 0, 0);
        steerPivots[0].rotation.y = 0;
        steerPivots[1].rotation.y = 0;
        orbit.snapToPreset('hero');
        orbit.setEnabled(true);
        onIntroCompleteCb?.();
      }

      if (introTime >= DRIFT_DURATION + SMOKE_TAIL + 1.2) {
        introActive = false;
      }
    } else if (engineRunning) {
      // Двигатель работает: лёгкая вибрация холостого хода + физика burnout при нажатии газа
      if (gasPressed) {
        burnoutLevel = Math.min(1, burnoutLevel + dt * 2.2);
        burnoutHoldTime += dt;
        rearSpinSpeed += (52 - rearSpinSpeed) * Math.min(1, dt * 5.5);
      } else {
        burnoutLevel = Math.max(0, burnoutLevel - dt * 2.8);
        burnoutHoldTime = Math.max(0, burnoutHoldTime - dt * 2.0);
        rearSpinSpeed *= Math.pow(0.08, dt);
        if (rearSpinSpeed < 0.05) rearSpinSpeed = 0;
      }

      // Крутим ТОЛЬКО задние колёса (RL, RR), передние стоят на месте
      if (rearSpinSpeed > 0) {
        spinPivots[2].rotation.x += rearSpinSpeed * dt;
        spinPivots[3].rotation.x += rearSpinSpeed * dt;
      }

      // Приседание задней части (squat) и высокочастотная вибрация кузова
      const vibFreq = 48 + burnoutLevel * 42;
      const vibAmpY = 0.0007 + burnoutLevel * 0.0024;
      const vibAmpZ = 0.0012 + burnoutLevel * 0.004;
      chassisGroup.position.y = -0.007 * burnoutLevel + Math.sin(elapsed * vibFreq) * vibAmpY;
      chassisGroup.rotation.x = -0.022 * burnoutLevel + Math.cos(elapsed * vibFreq * 0.8) * 0.0015 * burnoutLevel;
      chassisGroup.rotation.z = Math.sin(elapsed * vibFreq * 1.15) * vibAmpZ;

      // Объёмный дым из-под задних колёс во время пробуксовки
      if (gasPressed && burnoutLevel > 0.15) {
        burnoutSmokeTimer += dt;
        const densityBoost = 1 + Math.min(0.85, burnoutHoldTime * 0.25);
        const interval = Math.max(0.014, 0.032 - burnoutHoldTime * 0.004);
        if (burnoutSmokeTimer >= interval) {
          burnoutSmokeTimer = 0;
          carRoot.updateMatrixWorld(true);
          rearWorldL.set(WHEEL_HUBS[2].x, 0.04, WHEEL_HUBS[2].z).applyMatrix4(carRoot.matrixWorld);
          rearWorldR.set(WHEEL_HUBS[3].x, 0.04, WHEEL_HUBS[3].z).applyMatrix4(carRoot.matrixWorld);
          // Дым уходит назад (-Z в локальных координатах авто) и вверх
          smoke.emit(rearWorldL, 0, 1, densityBoost, 0.85);
          smoke.emit(rearWorldR, 0, 1, densityBoost, 0.85);
        }
      }
    }

    smoke.update(dt);
    orbit.update();
    renderer.render(scene, camera);
  });

  return {
    wheelPivots: spinPivots,
    playDriftIntro,
    startEngine,
    setGasPressed,
    resetEngine,
    setCameraPreset: (name) => orbit.setPreset(name),
    setAutoRotate: (enabled) => orbit.setAutoRotate(enabled),
    setLights(enabled) {
      lightsOn = Boolean(enabled);
      applyLights();
    },
    applyState(state) {
      const stockRimVisible = state.wheelStyle === 'stock';
      const stockScale = state.wheelSize === 19 ? 0.94 : state.wheelSize === 21 ? 1.06 : 1.0;

      parts.forEach((part) => {
        part.mesh.material.dispose();
        part.mesh.material = createMaterial(part.name, state);
        if (part.name === 'rims 1') {
          part.mesh.visible = stockRimVisible;
          part.mesh.scale.set(1, stockScale, stockScale);
        } else if (part.name === 'tyre') {
          part.mesh.visible = true;
        } else if (part.isStockHub) {
          part.mesh.visible = stockRimVisible;
        }
      });

      customWheels.apply(state);
      applyLights();
      glow.set(state.glow);
    },
  };
}
