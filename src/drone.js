import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// 드론의 겉모습: 색 바꾸기, 프로펠러 회전과 잔상, 카메라 짐벌, 포탑, 이착륙 먼지

const DRONE_SIZE = 3; // 가장 긴 변(m)
const FEET_Y = -0.61; // 착륙 다리 끝의 높이(모델 기준점에서)
const ROTOR_RADIUS = 0.52;

export const DRONE_COLORS = [
  { id: 'graphite', name: '검정', shell: 0x2b2f36, accent: 0xffab1d },
  { id: 'white', name: '하양', shell: 0xe9ecef, accent: 0xffab1d },
  { id: 'red', name: '빨강', shell: 0xd63031, accent: 0xffffff },
  { id: 'yellow', name: '노랑', shell: 0xf5b301, accent: 0xffffff },
  { id: 'green', name: '초록', shell: 0x2e9e5b, accent: 0xffffff },
  { id: 'blue', name: '파랑', shell: 0x1f6fd6, accent: 0xffffff },
  { id: 'purple', name: '보라', shell: 0x7a4fd0, accent: 0xffffff },
];
const COLOR_KEY = 'dronsim.color';
export function loadDroneColor() {
  let saved = null;
  try { saved = localStorage.getItem(COLOR_KEY); } catch { /* 저장이 막힌 환경 */ }
  return DRONE_COLORS.find((c) => c.id === saved) || DRONE_COLORS[0];
}
export function saveDroneColor(id) {
  try { localStorage.setItem(COLOR_KEY, id); } catch { /* 이번 접속에만 적용 */ }
}

// ---- 색 ----
// 원본은 128px 팔레트 텍스처로 색을 칠한다. 삼각형마다 팔레트 색을 읽어 "어느 부위인지"로
// 분류해 두면, 텍스처 없이 부위별로 색을 바꿀 수 있다.
const PART_COLORS = {
  frame: new THREE.Color(0x24272c),
  arm: new THREE.Color(0x3a3e45),
  blade: new THREE.Color(0x55595f),
  metal: new THREE.Color(0xc5c5c5),
  lens: new THREE.Color(0xc7f6ff),
};
function classify([r, g, b], centerX) {
  if (r > 220 && b < 90) return 'accent';
  if (b > 220 && r < 230) return 'lens';
  if (r > 150) return 'metal';
  if (r > 60) return 'blade';
  if (r > 20) return 'arm';
  return Math.abs(centerX) < 0.115 ? 'shell' : 'frame'; // 가운데 몸통만 색을 입히고 다리·모터는 검게 둔다
}

function readPalette(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  return (u, v) => {
    const x = Math.min(image.width - 1, Math.floor(THREE.MathUtils.euclideanModulo(u, 1) * image.width));
    const y = Math.min(image.height - 1, Math.floor(THREE.MathUtils.euclideanModulo(v, 1) * image.height));
    const i = (y * image.width + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
}

function splitParts(mesh, sample) {
  const geo = mesh.geometry.toNonIndexed();
  const { position, uv } = geo.attributes;
  const parts = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 3) {
    let u = 0;
    let v = 0;
    let x = 0;
    for (let k = 0; k < 3; k++) {
      u += uv.getX(i + k) / 3;
      v += uv.getY(i + k) / 3;
      x += p.fromBufferAttribute(position, i + k).applyMatrix4(mesh.matrixWorld).x / 3;
    }
    parts.push(classify(sample(u, v), x));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(position.count * 3), 3));
  mesh.geometry = geo;
  return parts;
}

// ---- 프로펠러 잔상 ----
function createBlurTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  // 날개 두 장이 지나간 자리가 가장 진하고, 뒤로 갈수록 옅어진다
  for (let a = 0; a < 360; a++) {
    const trail = 1 - (a % 180) / 180;
    ctx.fillStyle = `rgba(225, 230, 235, ${0.12 + 0.55 * trail * trail})`;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, c - 1, (a * Math.PI) / 180, ((a + 1.4) * Math.PI) / 180);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// ---- 카메라 짐벌 ----
function createGimbal() {
  const gimbal = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.55 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.35, metalness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0b1c33, roughness: 0.08, metalness: 0.3 });
  const add = (parent, geo, mat, x, y, z) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };
  // 몸체에 고정된 부분: 받침판과 ㄷ자 팔
  add(gimbal, new THREE.CylinderGeometry(0.12, 0.14, 0.06, 16), metal, 0, 0.17, 0);
  add(gimbal, new THREE.BoxGeometry(0.42, 0.04, 0.07), metal, 0, 0.13, 0);
  for (const side of [-1, 1]) add(gimbal, new THREE.BoxGeometry(0.035, 0.2, 0.07), metal, side * 0.195, 0.03, 0);
  // 기체가 기울어도 수평을 지키는 부분
  const head = new THREE.Group();
  gimbal.add(head);
  add(head, new THREE.BoxGeometry(0.33, 0.24, 0.24), dark, 0, 0, 0);
  add(head, new THREE.CylinderGeometry(0.1, 0.1, 0.1, 20), metal, 0, 0, 0.15).rotation.x = Math.PI / 2;
  add(head, new THREE.CylinderGeometry(0.08, 0.08, 0.02, 20), glass, 0, 0, 0.205).rotation.x = Math.PI / 2;
  return { gimbal, head };
}

export async function createDroneModel(assetUrl) {
  const gltf = await new GLTFLoader().loadAsync(assetUrl('assets/drone.glb'));
  const source = gltf.scene;
  source.updateMatrixWorld(true);

  const group = new THREE.Group();
  const paint = []; // { attribute, parts }
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1 });
  let sample = null;
  const rotorMeshes = [];
  source.traverse((c) => {
    if (!c.isMesh) return;
    sample ??= readPalette(c.material.map.image);
    // 원본에 붙어 있는 작은 카메라는 숨긴다 — 카메라는 해금해야 달린다
    if (c.name.startsWith('Cube')) { c.visible = false; return; }
    const parts = splitParts(c, sample);
    c.material = material;
    c.castShadow = true;
    c.receiveShadow = true;
    paint.push({ attribute: c.geometry.attributes.color, parts });
    if (c.name.startsWith('Rotor')) rotorMeshes.push(c);
  });

  // 크기를 맞추고, 몸체 한가운데가 회전축에 오도록 앞뒤 위치를 바로잡는다
  const box = new THREE.Box3().setFromObject(source);
  const size = box.getSize(new THREE.Vector3());
  const scale = DRONE_SIZE / Math.max(size.x, size.y, size.z);
  source.scale.multiplyScalar(scale);
  source.position.set(0, 0, -((box.min.z + box.max.z) / 2) * scale);
  group.add(source);
  group.updateMatrixWorld(true);

  // 각 프로펠러를 자기 중심에 놓인 회전축 그룹으로 감싸 그 자리에서 돌게 한다
  const blurTexture = createBlurTexture();
  const blurMaterial = new THREE.MeshBasicMaterial({
    map: blurTexture, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
  });
  const blurGeometry = new THREE.CircleGeometry(ROTOR_RADIUS, 32).rotateX(-Math.PI / 2);
  const rotors = rotorMeshes.map((mesh) => {
    const pivot = new THREE.Group();
    new THREE.Box3().setFromObject(mesh).getCenter(pivot.position);
    group.add(pivot);
    pivot.updateMatrixWorld(true);
    pivot.attach(mesh);
    const blur = new THREE.Mesh(blurGeometry, blurMaterial);
    blur.position.y = 0.02;
    pivot.add(blur);
    // 실제 쿼드콥터처럼 대각선끼리 같은 방향, 이웃끼리 반대 방향으로 돈다
    const dir = pivot.position.x * pivot.position.z > 0 ? 1 : -1;
    blur.scale.x = dir;
    return { pivot, mesh, dir };
  });

  const accentMaterials = []; // 포탑처럼 나중에 붙는 부품도 기체 색을 따라간다
  let color = DRONE_COLORS[0];
  function setColor(next) {
    color = next;
    const palette = { ...PART_COLORS, shell: new THREE.Color(next.shell), accent: new THREE.Color(next.accent) };
    for (const { attribute, parts } of paint) {
      parts.forEach((part, i) => {
        for (let k = 0; k < 3; k++) palette[part].toArray(attribute.array, (i * 3 + k) * 3);
      });
      attribute.needsUpdate = true;
    }
    for (const m of accentMaterials) m.color.set(next.shell);
  }
  setColor(color);

  // speed: 0(정지) ~ 1(최대)
  function spinRotors(speed, dt) {
    for (const r of rotors) r.pivot.rotation.y += r.dir * speed * 46 * dt;
    blurMaterial.opacity = THREE.MathUtils.smoothstep(speed, 0.25, 0.8) * 0.5;
  }

  let gimbalHead = null;
  function mountCamera(fpvCamera) {
    const { gimbal, head } = createGimbal();
    gimbal.position.set(0, -0.42, 0.72);
    group.add(gimbal);
    fpvCamera.position.set(0, 0, 0.23);
    head.add(fpvCamera);
    gimbalHead = head;
  }
  // 기체가 기운 만큼 반대로 돌려 화면을 수평으로 유지한다
  function stabilizeCamera(tiltQuat) {
    if (gimbalHead) gimbalHead.quaternion.copy(tiltQuat).invert();
  }

  async function mountTurret() {
    const turret = (await new GLTFLoader().loadAsync(assetUrl('assets/addon/turret.glb'))).scene;
    turret.updateMatrixWorld(true);
    const swap = {
      dark: new THREE.MeshStandardMaterial({ color: 0x24272c, roughness: 0.6 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x8b9199, roughness: 0.4, metalness: 0.4 }),
      metalRed: new THREE.MeshStandardMaterial({ color: color.shell, roughness: 0.5, metalness: 0.1 }),
    };
    accentMaterials.push(swap.metalRed);
    const head = new THREE.Group();
    const headMeshes = [];
    const pedestal = [];
    turret.traverse((c) => {
      if (!c.isMesh) return;
      const name = c.material.name;
      c.material = swap[name] || swap.metal;
      c.castShadow = true;
      if (!c.name.startsWith('turret_single')) headMeshes.push(c);
      else if (name !== 'dark') pedestal.push(c);
    });
    // 지상용 받침 기둥을 빼고 포신부를 판 위로 바로 내려, 몸체에 낮게 붙인다
    pedestal.forEach((m) => m.removeFromParent());
    turret.add(head);
    head.updateMatrixWorld(true);
    headMeshes.forEach((m) => head.attach(m));
    head.position.y -= 0.3;
    turret.updateMatrixWorld(true);

    const tBox = new THREE.Box3().setFromObject(turret);
    const c = tBox.getCenter(new THREE.Vector3());
    const TURRET_SCALE = 0.85;
    turret.position.set(-c.x, -tBox.min.y, -c.z);
    const mount = new THREE.Group();
    mount.add(turret);
    mount.scale.setScalar(TURRET_SCALE);
    // 몸통 윗면 높이를 직접 재서 그 위에 얹는다
    group.updateMatrixWorld(true);
    const origin = group.localToWorld(new THREE.Vector3(0, 3, 0));
    const down = new THREE.Vector3(0, -1, 0).transformDirection(group.matrixWorld);
    const hit = new THREE.Raycaster(origin, down).intersectObject(source, true)[0];
    mount.position.y = (hit ? group.worldToLocal(hit.point.clone()).y : 0.18) - 0.02;
    group.add(mount);
  }

  return { group, setColor, spinRotors, mountCamera, stabilizeCamera, mountTurret };
}

export { FEET_Y };

// ---- 이착륙 먼지 ----
// 낮게 날 때 프로펠러 바람에 바닥 먼지가 바깥으로 퍼진다. 입자 전체를 한 번에 그린다.
export function createDust(scene) {
  const MAX = 70;
  const HEIGHT = 4.5; // 이 높이부터 먼지가 일기 시작한다
  const positions = new Float32Array(MAX * 3);
  const looks = new Float32Array(MAX * 2); // 크기, 투명도
  const particles = Array.from({ length: MAX }, () => ({ life: 0, duration: 1, velocity: new THREE.Vector3() }));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('look', new THREE.BufferAttribute(looks, 2));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { color: { value: new THREE.Color(0xe6dfd0) }, halfHeight: { value: 400 } },
    vertexShader: `
      attribute vec2 look;
      uniform float halfHeight;
      varying float vAlpha;
      void main() {
        vAlpha = look.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = look.x * halfHeight * projectionMatrix[1][1] / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 color;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(color, vAlpha * smoothstep(1.0, 0.1, d));
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  let next = 0;
  let budget = 0;
  // height: 드론 발끝에서 바닥까지, power: 프로펠러 세기 0~1
  function update(dt, center, groundY, height, power, viewportHeight) {
    material.uniforms.halfHeight.value = viewportHeight / 2;
    const near = THREE.MathUtils.clamp(1 - height / HEIGHT, 0, 1);
    budget = power > 0.6 ? budget + near * 55 * dt : 0;
    for (; budget >= 1; budget -= 1) {
      const p = particles[next];
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * 3.5;
      p.duration = 0.6 + Math.random() * 0.5;
      p.life = p.duration;
      p.velocity.set(Math.cos(angle) * speed, 0.3 + Math.random() * 0.5, Math.sin(angle) * speed);
      positions[next * 3] = center.x + Math.cos(angle) * 0.9;
      positions[next * 3 + 1] = groundY + 0.12;
      positions[next * 3 + 2] = center.z + Math.sin(angle) * 0.9;
      next = (next + 1) % MAX;
    }
    let alive = false;
    particles.forEach((p, i) => {
      if (p.life <= 0) { looks[i * 2 + 1] = 0; return; }
      alive = true;
      p.life -= dt;
      p.velocity.multiplyScalar(Math.max(0, 1 - 2.2 * dt)); // 공기 저항으로 점점 느려진다
      positions[i * 3] += p.velocity.x * dt;
      positions[i * 3 + 1] += p.velocity.y * dt;
      positions[i * 3 + 2] += p.velocity.z * dt;
      const age = 1 - Math.max(0, p.life) / p.duration;
      looks[i * 2] = 0.35 + age * 1.1;
      looks[i * 2 + 1] = 0.42 * (1 - age);
    });
    points.visible = alive;
    if (alive) {
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.look.needsUpdate = true;
    }
  }
  return { update };
}

// ---- 시작 화면 미리보기 ----
export async function createDronePreview(canvas, assetUrl, color) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(30, 2, 0.1, 50);
  camera.position.set(0, 2.1, 4.9);
  camera.lookAt(0, -0.15, 0);

  const model = await createDroneModel(assetUrl);
  model.setColor(color);
  scene.add(model.group);

  let running = true;
  let last = performance.now();
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w && h && (canvas.width !== Math.floor(w * renderer.getPixelRatio()))) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    model.group.rotation.y += dt * 0.6;
    model.spinRotors(0.5, dt);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);

  return {
    setColor: model.setColor,
    // 게임을 시작하면 그래픽 자원을 돌려준다
    dispose() {
      running = false;
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
