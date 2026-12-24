import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildCityMap } from './city.js';
import { DynamicInstances } from './instancing.js';
import { wrapNormalized, wrapRescaled } from './normalize.js';
import { COLORS, COLS, DRONES, GAP, ROWS, ease } from './showPlan.js';

// 드론 쇼의 무대: 밤 도시, 드론 48대와 불빛, 카메라, '원리 보기' 그림.

const CENTER_Z = -88; // 출발 광장(충전 스테이션)의 위치. 관객은 -Z 쪽에서 본다
const AUDIENCE = { position: new THREE.Vector3(0, 34, -157), target: new THREE.Vector3(0, 46, CENTER_Z) };
const PAD_VIEW = { position: new THREE.Vector3(15, 9, -111), target: new THREE.Vector3(0, 5, CENTER_Z) };
const OFF = new THREE.Color(0x0e1420); // 불을 끈 드론

// 계산 좌표(관객이 본 방향) → 3D 좌표
const toWorld = (out, p) => out.set(-p.x, p.y, CENTER_Z - p.z);

export function nightSky() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 768;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, 768);
  sky.addColorStop(0, '#050a1c');
  sky.addColorStop(0.55, '#0f1c44');
  sky.addColorStop(1, '#33406f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 768);
  for (let i = 0; i < 260; i++) {
    const y = Math.random() ** 1.5 * 560;
    ctx.fillStyle = `rgba(255,255,255,${(0.25 + Math.random() * 0.6) * (1 - y / 700)})`;
    const s = Math.random() < 0.12 ? 1.8 : 1;
    ctx.fillRect(Math.random() * 1024, y, s, s);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// 낮 도시를 밤으로: 창문 유리와 차 전조등만 골라 불을 켠다.
// 모델의 재질 색이 정점 색에 구워져 있어, 그 색으로 유리와 전조등을 알아본다
export function lightUpCity(root) {
  const patched = new Set();
  root.traverse((c) => {
    const m = c.isInstancedMesh && c.material;
    if (!m || !m.vertexColors || m.map || patched.has(m)) return;
    patched.add(m);
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = `varying vec2 vLamp;\nvarying vec3 vLampPos;\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vLamp = vec2(
          1.0 - step(0.04, distance(color.rgb, vec3(0.61, 0.65, 0.80))),
          1.0 - step(0.04, distance(color.rgb, vec3(0.64, 0.30, 0.10)))
        );
        vLampPos = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;`
      );
      shader.fragmentShader = `varying vec2 vLamp;\nvarying vec3 vLampPos;\n${shader.fragmentShader}`.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 room = floor(vLampPos / vec3(3.1, 3.4, 3.1));
        float dice = fract(sin(dot(room, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        vec3 lampColor = mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.76, 0.42), fract(dice * 7.0));
        totalEmissiveRadiance += lampColor * step(0.99, vLamp.x) * step(0.52, dice) * 0.85;
        totalEmissiveRadiance += vec3(1.0, 0.78, 0.45) * step(0.99, vLamp.y) * 1.5;`
      );
    };
    m.needsUpdate = true;
  });
}

export function nightLights(scene) {
  scene.background = nightSky();
  scene.fog = new THREE.Fog(0x1a2750, 120, 520);
  scene.add(new THREE.HemisphereLight(0x7f9be0, 0x2a2f45, 0.95));
  const moon = new THREE.DirectionalLight(0xa9c0ff, 0.9);
  moon.position.set(-40, 60, -70);
  scene.add(moon);
}

// 멀리서도 알아보게 단순하고 조금 크게 만든 드론
function showDrone() {
  const group = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: 0x5b6679 });
  const add = (geometry, x, y, z, rot = 0) => {
    const mesh = new THREE.Mesh(geometry, shell);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rot;
    group.add(mesh);
  };
  add(new THREE.BoxGeometry(0.42, 0.2, 0.42), 0, 0.1, 0);
  for (const a of [Math.PI / 4, -Math.PI / 4]) add(new THREE.BoxGeometry(1.25, 0.07, 0.09), 0, 0.12, 0, a);
  for (const x of [-0.44, 0.44]) for (const z of [-0.44, 0.44]) add(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 10), x, 0.2, z);
  return group;
}

// 드론 불빛: 가운데는 하얗고 둘레로 색이 번지는 점
export function createLamps(scene, count) {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  const material = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 400 } },
    vertexShader: `
      attribute vec3 color;
      uniform float uScale;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(uScale * 4.6 / -view.z, 3.0, 220.0);
        view.z += 1.4; // 드론 몸체에 가리지 않게 조금 앞에 그린다
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float power = max(vColor.r, max(vColor.g, vColor.b));
        float core = smoothstep(0.3, 0.12, d);
        float halo = pow(max(0.0, 1.0 - d), 2.6) * 0.75;
        vec3 light = vColor * (halo + core) + vec3(core * 0.4 * power * power);
        gl_FragColor = vec4(light, 1.0);
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  return { position, color, material };
}

const LAMP_COLORS = Object.fromEntries(Object.entries(COLORS).map(([k, c]) => [k, new THREE.Color(c.hex)]));
export const lampColor = (key) => (key ? LAMP_COLORS[key] : OFF);

export function createShowStage({ canvas, overlay, assetUrl, onTime, onSelect, onEnd }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  nightLights(scene);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 1500);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 30;
  controls.maxDistance = 130;
  controls.maxPolarAngle = Math.PI * 0.56;
  let following = true; // 관객석 시점을 따라가는 중(끌어서 돌리면 풀린다)
  controls.addEventListener('start', () => { following = false; });

  const pad = new THREE.Mesh(
    new THREE.PlaneGeometry(27, 21),
    new THREE.MeshStandardMaterial({ color: 0x2b3350, roughness: 1 })
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, 0.04, CENTER_Z);
  scene.add(pad);

  const bodies = new DynamicInstances(scene, showDrone(), DRONES);
  const lamps = createLamps(scene, DRONES);
  const world = Array.from({ length: DRONES }, () => new THREE.Vector3());

  let traffic = null;
  const ready = buildCityMap({ scene, assetUrl, collisionBoxes: [], wrapNormalized, wrapRescaled }).then((city) => {
    traffic = city.traffic;
    lightUpCity(scene);
  });

  const ctx = overlay.getContext('2d');
  let width = 1;
  let height = 1;
  function resize() {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // 세로 화면에서도 그림의 좌우가 잘리지 않게 시야를 넓힌다
    camera.fov = Math.min(88, Math.max(50, THREE.MathUtils.radToDeg(2 * Math.atan(0.4 / camera.aspect))));
    camera.updateProjectionMatrix();
    lamps.material.uniforms.uScale.value = renderer.domElement.height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const ratio = Math.min(window.devicePixelRatio, 2);
    overlay.width = width * ratio;
    overlay.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---- 원리 보기: 모눈, 드론 번호, 지나갈 길을 화면 위에 겹쳐 그린다 ----
  let principle = false;
  let selected = -1;
  const tmp = new THREE.Vector3();
  const project = (p) => {
    tmp.copy(p).project(camera);
    return { x: ((tmp.x + 1) / 2) * width, y: ((1 - tmp.y) / 2) * height, shown: tmp.z < 1 };
  };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  function line(from, to) {
    const p = project(toWorld(a, from));
    const q = project(toWorld(b, to));
    if (!p.shown || !q.shown) return;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  function drawPrinciple(seg) {
    ctx.clearRect(0, 0, width, height);
    if (!principle) return;
    const left = (-(COLS + 1) / 2 + 0.5) * GAP;
    const bottom = 34 - GAP / 2;
    const w = COLS * GAP;
    const h = ROWS * GAP;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(160,190,255,0.22)';
    ctx.beginPath();
    for (let c = 0; c <= COLS; c++) line({ x: left + c * GAP, y: bottom, z: 0 }, { x: left + c * GAP, y: bottom + h, z: 0 });
    for (let r = 0; r <= ROWS; r++) line({ x: left, y: bottom + r * GAP, z: 0 }, { x: left + w, y: bottom + r * GAP, z: 0 });
    ctx.stroke();
    ctx.font = '600 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(200,216,255,0.85)';
    for (let c = 1; c <= COLS; c++) {
      const p = project(toWorld(a, { x: left + (c - 0.5) * GAP, y: bottom + h + 1.2, z: 0 }));
      if (p.shown) ctx.fillText(c, p.x, p.y);
    }
    for (let r = 1; r <= ROWS; r++) {
      const p = project(toWorld(a, { x: left - 1.4, y: bottom + (r - 0.5) * GAP, z: 0 }));
      if (p.shown) ctx.fillText(r, p.x, p.y);
    }
    if (seg.from !== seg.to) {
      ctx.strokeStyle = 'rgba(140,220,255,0.45)';
      ctx.beginPath();
      seg.from.forEach((p, i) => { if (i !== selected) line(p, seg.to[i]); });
      ctx.stroke();
      if (selected >= 0) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        line(seg.from[selected], seg.to[selected]);
        ctx.stroke();
      }
    }
    ctx.font = '700 11px sans-serif';
    for (let i = 0; i < DRONES; i++) {
      const p = project(world[i]);
      if (!p.shown) continue;
      ctx.fillStyle = i === selected ? '#fff' : 'rgba(8,14,34,0.72)';
      ctx.beginPath();
      ctx.arc(p.x + 11, p.y - 11, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = i === selected ? '#0b1430' : '#fff';
      ctx.fillText(i + 1, p.x + 11, p.y - 10.5);
    }
  }

  // 드론을 누르면 고른다(끌어서 돌릴 때와 구분)
  let downAt = null;
  canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => {
    if (!downAt || !principle || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 8) return;
    let near = 34;
    let hit = -1;
    world.forEach((p, i) => {
      const s = project(p);
      const d = Math.hypot(s.x - e.clientX, s.y - e.clientY);
      if (s.shown && d < near) { near = d; hit = i; }
    });
    selected = hit;
    onSelect(selected);
  });

  // ---- 재생 ----
  let plan = null;
  let time = 0;
  let playing = false;
  let running = false;
  let last = 0;
  let clock = 0;
  const color = new THREE.Color();

  const segmentAt = (t) => plan.segments.findLast((s) => t >= s.start) || plan.segments[0];

  function placeDrones(seg) {
    const u = Math.min(1, (time - seg.start) / seg.duration);
    const k = ease(u);
    for (let i = 0; i < DRONES; i++) {
      const from = seg.from[i];
      const to = seg.to[i];
      const p = world[i];
      toWorld(p, {
        x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k,
      });
      // 제자리에 떠 있을 때도 실제 드론처럼 아주 조금 흔들린다
      const sway = Math.min(1, p.y / 6) * 0.07;
      p.x += Math.sin(clock * 1.3 + i * 1.7) * sway;
      p.y += Math.sin(clock * 1.7 + i * 2.3) * sway;
      bodies.set(i, p.x, p.y, p.z, 0);
      // 색도 모두 같은 시각에 바뀐다
      color.copy(lampColor(from.color)).lerp(lampColor(to.color), THREE.MathUtils.smoothstep(u, 0.35, 0.8));
      lamps.position.setXYZ(i, p.x, p.y + 0.05, p.z);
      lamps.color.setXYZ(i, color.r, color.g, color.b);
    }
    lamps.position.needsUpdate = true;
    lamps.color.needsUpdate = true;
  }

  const camPos = new THREE.Vector3();
  const camTarget = new THREE.Vector3();
  function placeCamera(dt, seg) {
    if (following) {
      // 이륙은 출발 자리 가까이에서 보다가, 먼저 위로 빠지며 관객석으로 물러난다
      const u = Math.min(1, (time - seg.start) / seg.duration);
      const k = seg.type === 'takeoff' ? THREE.MathUtils.smoothstep(u, 0.12, 0.95) : 1;
      camPos.lerpVectors(PAD_VIEW.position, AUDIENCE.position, k * k);
      camPos.y = THREE.MathUtils.lerp(PAD_VIEW.position.y, AUDIENCE.position.y, 1 - (1 - k) ** 3);
      camTarget.lerpVectors(PAD_VIEW.target, AUDIENCE.target, k);
      const pull = seg.type === 'takeoff' && u < 0.1 ? 1 : 1 - Math.exp(-3 * dt);
      camera.position.lerp(camPos, pull);
      controls.target.lerp(camTarget, pull);
      camera.lookAt(controls.target);
    } else {
      controls.update();
    }
  }

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (playing) {
      time = Math.min(plan.total, time + dt);
      clock += dt;
    }
    traffic?.update(dt);
    const seg = segmentAt(time);
    placeDrones(seg);
    placeCamera(dt, seg);
    renderer.render(scene, camera);
    drawPrinciple(seg);
    onTime(time, seg);
    if (playing && time >= plan.total) {
      playing = false;
      onEnd();
    }
  }

  return {
    ready, renderer, camera,
    play(nextPlan) {
      plan = nextPlan;
      time = 0;
      playing = true;
      following = true;
      selected = -1;
      camera.position.copy(PAD_VIEW.position);
      controls.target.copy(PAD_VIEW.target);
      if (!running) {
        running = true;
        last = performance.now();
        requestAnimationFrame(frame);
      }
    },
    setPlaying(on) { playing = on && time < plan.total; },
    isPlaying: () => playing,
    setPrinciple(on) {
      principle = on;
      if (!on) { selected = -1; onSelect(-1); }
    },
    sitInAudience() { following = true; },
    seek(t) { time = t; },
    // 편집 화면이 덮고 있는 동안에는 그리지 않는다
    stop() { running = false; playing = false; },
  };
}
