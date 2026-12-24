// 시작 화면 그림을 게임의 실제 모델로 촬영한다. 콘솔에서 shoot('city') 처럼 부르면
// 화면에 띄우고 { blob } 을 돌려준다. 결과는 public/assets/menu 에 webp로 저장해 쓴다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildCityMap } from '../src/city.js';
import { loadTrainingTerrain } from '../src/terrain.js';
import { buildFarmMap } from '../src/farmMap.js';
import { createLamps, lampColor, lightUpCity, nightLights } from '../src/showStage.js';
import { sceneSlots, patternDots } from '../src/showPlan.js';
import { wrapNormalized, wrapRescaled } from '../src/normalize.js';
import { createDroneModel } from '../src/drone.js';
import { MENU_SHOTS, SHOT_WIDTH, SHOT_HEIGHT } from '../src/menuShots.js';

const assetUrl = (p) => `${import.meta.env.BASE_URL}${p}`;
const load = (p) => new GLTFLoader().loadAsync(assetUrl(p)).then((g) => g.scene);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.append(renderer.domElement);
const pmrem = new THREE.PMREMGenerator(renderer);
const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

function gradientSky(stops) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeScene({ sky, fog, sun, sunFrom = [30, 50, 20], center = [0, 0, 0], range = 70 }) {
  const scene = new THREE.Scene();
  scene.background = gradientSky(sky);
  scene.fog = new THREE.Fog(fog[0], fog[1], fog[2]);
  scene.environment = environment;
  scene.environmentIntensity = 0.32;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x667766, 0.7));
  const light = new THREE.DirectionalLight(sun, 2.4);
  light.position.set(center[0] + sunFrom[0], sunFrom[1], center[2] + sunFrom[2]);
  light.target.position.set(...center);
  light.castShadow = true;
  light.shadow.mapSize.set(4096, 4096);
  Object.assign(light.shadow.camera, { left: -range, right: range, top: range, bottom: -range, far: 220 });
  light.shadow.bias = -0.0004;
  scene.add(light, light.target);
  return scene;
}

const DAY = [[0, '#4aa8f0'], [0.6, '#a9dcff'], [1, '#e2f4ff']];
const DUSK = [[0, '#34406f'], [0.45, '#b8627a'], [0.75, '#ffb27a'], [1, '#ffd9a0']];

function ring(scene, pos, toward, material, radius = 2.4) {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.3, 16, 64), material);
  mesh.position.set(...pos);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...toward).normalize());
  mesh.castShadow = true;
  scene.add(mesh);
}
const ringNow = new THREE.MeshStandardMaterial({ color: 0xffa726, emissive: 0xff8f00, emissiveIntensity: 0.6 });
const ringNext = new THREE.MeshStandardMaterial({ color: 0xe6f5ff, emissive: 0x5aa9e6, emissiveIntensity: 0.45 });

function landingPad(scene, x, z, r) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#eee';
  ctx.beginPath();
  ctx.arc(128, 128, 120, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ctx.fillStyle = '#ff9800';
  ctx.lineWidth = 12;
  ctx.stroke();
  ctx.font = 'bold 140px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('H', 128, 138);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const pad = new THREE.Mesh(new THREE.CircleGeometry(r, 48), new THREE.MeshStandardMaterial({ map }));
  pad.rotation.set(-Math.PI / 2, 0, Math.PI);
  pad.position.set(x, 0.05, z);
  pad.receiveShadow = true;
  scene.add(pad);
}

let city = null; // 도시는 무거우니 한 번만 만든다
async function cityScene() {
  if (city) return city;
  const scene = makeScene({ sky: DAY, fog: [0xb9e2ff, 90, 420], sun: 0xfff4e0, range: 130 });
  const built = await buildCityMap({ scene, assetUrl, collisionBoxes: [], wrapNormalized, wrapRescaled });
  for (let i = 0; i < 200; i++) built.traffic?.update(0.05);
  city = scene;
  return scene;
}

const builders = {
  async training() {
    const scene = makeScene({ sky: DAY, fog: [0xb9e2ff, 90, 420], sun: 0xfff4e0 });
    loadTrainingTerrain(scene, assetUrl);
    ring(scene, [0.2, 11.8, 9], [0, 0, 1], ringNow);
    ring(scene, [-6.5, 14.2, 27], [-0.4, 0.1, 1], ringNext);
    ring(scene, [3.5, 17, 47], [0.4, 0.1, 1], ringNext);
    await new Promise((r) => setTimeout(r, 2500));
    return scene;
  },
  async coding() {
    const scene = makeScene({ sky: DAY, fog: [0xb9e2ff, 90, 420], sun: 0xfff4e0 });
    loadTrainingTerrain(scene, assetUrl);
    landingPad(scene, -7, 13, 3.4);
    // 프로그램이 지나갈 길: 앞으로 → 돌기 → 앞으로 → 착륙
    const path = [[4.2, 6.4, 0.4], [4.2, 6.4, 13], [-7, 6.4, 13], [-7, 0.4, 13]].map((p) => new THREE.Vector3(...p));
    const dash = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (let i = 0; i < path.length - 1; i++) {
      const dir = path[i + 1].clone().sub(path[i]);
      const len = dir.length();
      dir.normalize();
      for (let d = i === 0 ? 2.4 : 0.6; d < len - 0.4; d += 1.5) {
        const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.65, 4, 10), dash);
        m.position.copy(path[i]).addScaledVector(dir, d);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        scene.add(m);
      }
    }
    await new Promise((r) => setTimeout(r, 2500));
    return scene;
  },
  async farm() {
    const scene = makeScene({ sky: DAY, fog: [0xb9e2ff, 120, 460], sun: 0xfff4e0, center: [0, 0, 30], range: 80 });
    const farm = await buildFarmMap({ scene, assetUrl, collisionBoxes: [] });
    // 이미 지나온 줄은 비료를 받아 초록색이다
    const [field] = farm.fields;
    for (let r = 0; r < field.rows; r++) {
      for (let c = 0; c < field.cols; c++) {
        const x = field.minX + (c + 0.5) * 0.5;
        const z = field.minZ + (r + 0.5) * 0.5;
        if (x > 4 || (x > 0 && z < 30.6)) field.feedCell(r * field.cols + c, 1);
      }
    }
    const drop = new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: 0.6 });
    const dropShape = new THREE.SphereGeometry(0.024, 8, 6);
    for (let i = 0; i < 1100; i++) {
      const t = Math.random();
      const side = (Math.floor(Math.random() * 4) - 1.5) / 1.5;
      const m = new THREE.Mesh(dropShape, drop);
      m.position.set(
        2 + side * (1.15 + t * 0.5) + (Math.random() - 0.5) * 1.3 * t,
        3.05 - t * 2.3,
        29.62 - t * 0.5 + (Math.random() - 0.5) * 0.9 * t
      );
      scene.add(m);
    }
    await new Promise((r) => setTimeout(r, 2500));
    return scene;
  },
  async show() {
    const scene = new THREE.Scene();
    nightLights(scene);
    await buildCityMap({ scene, assetUrl, collisionBoxes: [], wrapNormalized, wrapRescaled });
    lightUpCity(scene);
    const slots = sceneSlots({ dots: patternDots('heart') }).filter((s) => s.color);
    const lamps = createLamps(scene, slots.length);
    lamps.material.uniforms.uScale.value = SHOT_HEIGHT / 2 / Math.tan((MENU_SHOTS.show.camera.fov * Math.PI) / 360);
    slots.forEach((s, i) => {
      lamps.position.setXYZ(i, -s.x, s.y - 2, -88);
      lamps.color.setXYZ(i, ...lampColor(s.color).toArray());
    });
    return scene;
  },
  city: cityScene,
  hero: cityScene,
  async combat() {
    const scene = makeScene({ sky: DUSK, fog: [0xf2a883, 70, 300], sun: 0xffb27a, sunFrom: [40, 26, 24] });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: 0x77808a }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const place = async (file, size, axis, x, y, z, rot = [0, 0, 0]) => {
      const w = wrapNormalized(await load(file), size, axis);
      w.position.set(x, y, z);
      w.rotation.set(...rot);
      w.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
      scene.add(w);
    };
    await Promise.all([
      place('assets/city/big-building.glb', 30, 'y', -27, 0, -46),
      place('assets/city/building-red.glb', 17, 'y', 20, 0, -40, [0, -0.5, 0]),
      place('assets/city/brown-building.glb', 22, 'y', 4, 0, -78),
      place('assets/enemy/bot-drone.glb', 4.4, 'xz', -4.6, 11.6, -13, [0.12, 0.35, 0.1]),
      place('assets/enemy/stinger-drone.glb', 3, 'xz', 4.4, 13.8, -20, [0.1, -0.3, -0.15]),
    ]);
    const bullet = (color, emissive, from, to, n) => {
      const mat = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 1.6 });
      for (let i = 0; i < n; i++) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), mat);
        m.position.set(...from).lerp(new THREE.Vector3(...to), (i + 0.7) / (n + 0.4));
        scene.add(m);
      }
    };
    bullet(0x9be4ff, 0x0288d1, [1.1, 10.4, 0], [-4.6, 12.2, -13], 4);
    bullet(0xffd08a, 0xef6c00, [4.4, 13.8, -20], [3.2, 10.6, 2], 3);
    return scene;
  },
};

const scenes = {};
let shadowDrone = null;
window.MENU_SHOTS = MENU_SHOTS;
window.shoot = async (name, { override, width = SHOT_WIDTH, height = SHOT_HEIGHT, quality = 0.82, withDrone = false } = {}) => {
  const shot = { ...MENU_SHOTS[name], ...override };
  scenes[name] ??= await builders[name]();
  const scene = scenes[name];
  const { position, target, fov } = shot.camera;
  const camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 1500);
  camera.position.set(...position);
  camera.lookAt(...target);
  if (shot.drone) {
    // 드론 몸체는 그리지 않고 그림자만 남긴다(드론은 시작 화면에서 겹쳐 그린다)
    shadowDrone ??= await createDroneModel(assetUrl);
    shadowDrone.group.position.set(...shot.drone.position);
    shadowDrone.group.rotation.set(...shot.drone.rotation);
    shadowDrone.group.traverse((c) => {
      if (c.isMesh) { c.material.colorWrite = withDrone; c.material.depthWrite = withDrone && !c.material.transparent; }
    });
    scene.add(shadowDrone.group);
  }
  renderer.setSize(width, height, false);
  renderer.render(scene, camera);
  if (shot.drone) scene.remove(shadowDrone.group);
  return new Promise((r) => renderer.domElement.toBlob(r, 'image/webp', quality));
};
