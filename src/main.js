import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Joystick } from './joystick.js';
import {
  DRONE_COLORS, FEET_Y, createDroneModel, createDronePreview, createDust, loadDroneColor, saveDroneColor,
} from './drone.js';
import { createRotorSound, isSoundOn } from './sound.js';
import { createCombatArena } from './combat.js';
import { createBlockCodingMode } from './blockcode.js';
import { buildCityMap } from './city.js';
import { loadTrainingTerrain } from './terrain.js';

// ---- 드론 스탯 (균형형 기본기, PRD 3.1) ----
const DRONE_STATS = {
  maxSpeed: 32,       // m/s
  accel: 50,          // 블록 프로그램용: 정확한 거리 이동을 위해 거의 즉시 목표 속도에 도달
  response: 6,        // 수동 조종: 1초에 목표 속도를 따라잡는 정도(클수록 민첩)
  braking: 9,         // 수동 조종: 스틱을 놓았을 때 멈추는 정도
  damping: 4,         // 관성 감쇠
  yawSpeed: 2.6,       // rad/s
  vertSpeed: 18,       // m/s
  batteryDrainPerSec: 100 / 90, // 90초에 완전 방전
};

const DRONE_RADIUS = 1.1;      // 충돌 판정용 드론 반경

// GitHub Pages 같은 서브경로 배포에서도 에셋을 찾도록 base 경로를 붙인다.
const ASSET_BASE = import.meta.env.BASE_URL;
const assetUrl = (path) => `${ASSET_BASE}${path}`;

// 해금 상태는 새로고침해도 유지돼야 시작 화면에서 전투 모드를 고를 수 있다.
const UNLOCK_KEY = 'dronsim.unlocks';
function loadUnlocks() {
  try {
    return JSON.parse(localStorage.getItem(UNLOCK_KEY)) || {};
  } catch {
    return {};
  }
}
function saveUnlock(name) {
  const unlocks = loadUnlocks();
  unlocks[name] = true;
  try {
    localStorage.setItem(UNLOCK_KEY, JSON.stringify(unlocks));
  } catch {
    // 저장이 막힌 환경(시크릿 모드 등)에서는 이번 세션에만 해금 유지
  }
}
const unlocks = loadUnlocks();

const state = {
  velocity: new THREE.Vector3(),
  yaw: 0,
  pitchTilt: 0,
  rollTilt: 0,
  battery: 100,
  crashed: false,
  keys: {},
  pad: null, // 게임패드 입력(연결 시에만 채워짐)
  fire: false,
  combatMode: false,
  programInput: null, // 블록 프로그램이 조종 중이면 이 값이 수동 입력을 대신한다
  hp: 100,
  hpMax: 100,
  ammo: 0,
  ammoMax: 60,
  deliveryCount: 0,
  carrying: false,
  cameraUnlocked: !!unlocks.camera,
  turretUnlocked: !!unlocks.turret,
};

const leftStick = new Joystick(document.getElementById('joystickLeft'));
const rightStick = new Joystick(document.getElementById('joystickRight'));

// ---- 블루투스/USB 게임패드 (Gamepad API) ----
// OS에서 페어링해둔 패드를 브라우저가 표준 게임패드로 읽어준다. 실제 드론 조종기와
// 같은 모드2 배치: 왼쪽 스틱 = 상승·하강/회전, 오른쪽 스틱 = 전후/좌우.
const PAD_DEADZONE = 0.18; // 초등학생 손 기준으로 넉넉하게 (PRD 5장)
const padStatusEl = document.getElementById('padStatus');
let padIndex = null;
let padStatusTimer = null;

function showPadStatus(text) {
  padStatusEl.textContent = text;
  padStatusEl.hidden = false;
  clearTimeout(padStatusTimer);
  padStatusTimer = setTimeout(() => { padStatusEl.hidden = true; }, 4000);
}

window.addEventListener('gamepadconnected', (e) => {
  padIndex = e.gamepad.index;
  showPadStatus('게임패드 연결됨 · 왼쪽 스틱: 상승·하강/회전, 오른쪽 스틱: 이동');
});
window.addEventListener('gamepaddisconnected', (e) => {
  if (padIndex === e.gamepad.index) padIndex = null;
  showPadStatus('게임패드 연결이 끊어졌습니다');
});

// 데드존 바깥 구간을 0~1로 다시 펴서, 스틱을 살짝 넘겼을 때 값이 튀지 않게 한다
function applyDeadzone(value) {
  const v = value || 0;
  if (Math.abs(v) < PAD_DEADZONE) return 0;
  return Math.sign(v) * ((Math.abs(v) - PAD_DEADZONE) / (1 - PAD_DEADZONE));
}

function pollGamepad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let pad = padIndex !== null ? pads[padIndex] : null;
  if (!pad) {
    // 페이지를 켜둔 채 연결한 경우 등 이벤트를 놓쳤을 때를 대비해 한 번 훑는다
    for (const candidate of pads) {
      if (candidate && candidate.connected) {
        pad = candidate;
        padIndex = candidate.index;
        break;
      }
    }
  }
  if (!pad) {
    state.pad = null;
    return;
  }
  const axes = pad.axes || [];
  const pressed = (i) => !!(pad.buttons && pad.buttons[i] && pad.buttons[i].pressed);
  state.pad = {
    yawInput: applyDeadzone(axes[0]),
    throttle: -applyDeadzone(axes[1]),
    rollInput: applyDeadzone(axes[2]),
    pitchInput: -applyDeadzone(axes[3]),
    fire: pressed(0) || pressed(5) || pressed(7), // A/×, R1, R2
  };
}

window.addEventListener('keydown', (e) => { state.keys[e.code] = true; });
window.addEventListener('keyup', (e) => { state.keys[e.code] = false; });

// ---- 시작 화면 ----
document.getElementById('btnModeTraining').addEventListener('click', () => startGame('training'));
document.getElementById('btnModeCoding').addEventListener('click', () => startGame('coding'));
document.getElementById('btnModeCity').addEventListener('click', () => startGame('city'));
document.getElementById('btnMenu').addEventListener('click', () => location.reload());

const btnModeCombat = document.getElementById('btnModeCombat');
if (unlocks.combat) {
  btnModeCombat.classList.remove('locked');
  btnModeCombat.querySelector('.mode-note').textContent = '넓은 아레나에서 상대 드론과 겨루기';
  btnModeCombat.addEventListener('click', () => startGame('combat'));
} else {
  btnModeCombat.disabled = true;
}

// 발사 버튼(조종기) — 누르고 있는 동안 계속 발사
const btnFire = document.getElementById('btnFire');
btnFire.addEventListener('pointerdown', (e) => { e.preventDefault(); state.fire = true; });
for (const evt of ['pointerup', 'pointercancel', 'pointerleave']) {
  btnFire.addEventListener(evt, () => { state.fire = false; });
}

// ---- 드론 색 고르기 ----
let droneColor = loadDroneColor();
let preview = null;
let gameStarted = false;
createDronePreview(document.getElementById('dronePreview'), assetUrl, droneColor).then((p) => {
  preview = p;
  p.setColor(droneColor); // 불러오는 사이에 색을 바꿨을 수 있다
  if (gameStarted) p.dispose();
}).catch((err) => console.warn('드론 미리보기를 띄우지 못했습니다', err));

const swatches = DRONE_COLORS.map((color) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'swatch';
  btn.style.setProperty('--swatch', `#${color.shell.toString(16).padStart(6, '0')}`);
  btn.setAttribute('aria-label', `드론 색 ${color.name}`);
  btn.setAttribute('aria-pressed', String(color === droneColor));
  btn.addEventListener('click', () => {
    droneColor = color;
    saveDroneColor(color.id);
    swatches.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    preview?.setColor(color);
  });
  document.getElementById('droneColors').append(btn);
  return btn;
});

function startGame(mode) {
  gameStarted = true;
  preview?.dispose();
  const sound = createRotorSound();
  const btnSound = document.getElementById('btnSound');
  const showSoundState = (on) => { btnSound.textContent = on ? '소리 끄기' : '소리 켜기'; };
  showSoundState(isSoundOn());
  btnSound.hidden = false;
  btnSound.addEventListener('click', () => showSoundState(sound.toggle()));

  document.getElementById('startScreen').remove();
  document.getElementById('btnMenu').hidden = false;

  // ---- 렌더러 / 씬 / 카메라 ----
  const canvas = document.getElementById('scene');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fd0ff);
  scene.fog = new THREE.Fog(0x8fd0ff, 160, 620);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  // 환경광이 강하면 모든 면이 하얗게 떠서, 줄이고 햇빛 비중을 높인다
  scene.environmentIntensity = 0.32;
  pmremGenerator.dispose();

  const camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.1, 2000);
  camera.position.set(0, 6, -16);

  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x667766, 0.7);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4e0, 2.4);
  sunLight.position.set(30, 50, 20);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -60;
  sunLight.shadow.camera.right = 60;
  sunLight.shadow.camera.top = 60;
  sunLight.shadow.camera.bottom = -60;
  sunLight.shadow.camera.far = 150;
  scene.add(sunLight, sunLight.target);

  // ---- 드론 ----
  const drone = new THREE.Group();
  scene.add(drone);

  // 겉모습은 별도 그룹에 담아, 충돌·이동 계산과 상관없이 흔들림과 높이를 연출한다
  const droneVisual = new THREE.Group();
  drone.add(droneVisual);
  let droneModel = null;
  const droneReady = createDroneModel(assetUrl).then((model) => {
    droneModel = model;
    model.setColor(droneColor);
    droneVisual.add(model.group);
  }).catch((err) => console.error('드론 모델 로드 실패', err));
  const dust = createDust(scene);

  // ---- FPV 카메라 (5회 배송 시 언락) ----
  const fpvCanvas = document.getElementById('fpvCanvas');
  const fpvPlaceholder = document.querySelector('.fpv-placeholder');
  const fpvCamera = new THREE.PerspectiveCamera(70, 4 / 3, 0.1, 500);
  fpvCamera.rotation.y = Math.PI; // drone.forward는 로컬 +Z라 기본 -Z를 보는 카메라를 180도 돌려야 정면을 향한다

  const fpvRenderer = new THREE.WebGLRenderer({ canvas: fpvCanvas, antialias: true });
  fpvRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

  function resizeFpv() {
    const w = fpvCanvas.clientWidth;
    const h = fpvCanvas.clientHeight;
    if (w > 0 && h > 0) {
      fpvRenderer.setSize(w, h, false);
      fpvCamera.aspect = w / h;
      fpvCamera.updateProjectionMatrix();
    }
  }
  resizeFpv();
  window.addEventListener('resize', resizeFpv);

  let cameraActivated = false;
  function unlockCameraFeature() {
    if (cameraActivated) return;
    cameraActivated = true;
    state.cameraUnlocked = true;
    saveUnlock('camera');
    fpvCanvas.hidden = false;
    if (fpvPlaceholder) fpvPlaceholder.hidden = true;
    droneReady.then(() => droneModel?.mountCamera(fpvCamera));
    resizeFpv();
  }

  // ---- 포탑 장착 (10회 배송 시 언락, 동시에 전투 모드도 해금) ----
  let turretMounted = false;
  function equipTurret() {
    if (turretMounted) return;
    turretMounted = true;
    state.turretUnlocked = true;
    saveUnlock('turret');
    saveUnlock('combat');
    droneReady.then(() => droneModel?.mountTurret()).catch((err) => console.warn('포탑 로드 실패', err));
  }

  // ---- 충돌 판정 (건물/지형/바닥 박스) ----
  const collisionBoxes = [];

  function resolveCollisions(position, velocity, radius) {
    for (const box of collisionBoxes) {
      const closestX = THREE.MathUtils.clamp(position.x, box.min.x, box.max.x);
      const closestY = THREE.MathUtils.clamp(position.y, box.min.y, box.max.y);
      const closestZ = THREE.MathUtils.clamp(position.z, box.min.z, box.max.z);
      const dx = position.x - closestX;
      const dy = position.y - closestY;
      const dz = position.z - closestZ;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq >= radius * radius || distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const penetration = radius - dist;
      position.x += nx * penetration;
      position.y += ny * penetration;
      position.z += nz * penetration;

      const vDotN = velocity.x * nx + velocity.y * ny + velocity.z * nz;
      if (vDotN < 0) {
        velocity.x -= vDotN * nx;
        velocity.y -= vDotN * ny;
        velocity.z -= vDotN * nz;
      }
    }
  }

  // ---- 미션 (훈련장 모드 전용) ----
  const missionPanel = document.getElementById('missionPanel');
  const missionTitleEl = document.getElementById('missionTitle');
  const missionDescEl = document.getElementById('missionDesc');
  let updateMissions = () => {};

  function setMissionText(title, desc) {
    missionTitleEl.textContent = title;
    missionDescEl.textContent = desc;
  }

  function buildTrainingField() {
    // 실제 드론 교본처럼 착륙 상태에서 이륙 -> 링 통과 -> 지정 착륙
    loadTrainingTerrain(scene, assetUrl);

    // 바닥을 하나의 충돌 박스로 등록 (드론 반경만큼 위에서 멈춤).
    // 지형의 비행 구역은 평탄하게 만들어 뒀으므로 평면 판정으로 충분하다.
    const groundSize = 400;
    collisionBoxes.push(new THREE.Box3(
      new THREE.Vector3(-groundSize, -20, -groundSize),
      new THREE.Vector3(groundSize, 0, groundSize)
    ));

    drone.position.set(0, DRONE_RADIUS, 0);
    camera.position.set(0, DRONE_RADIUS + 4, -16);

    // ---- 링 코스 (좌우/고도 변화를 크게 줘서 진짜로 방향을 틀어야 통과 가능) ----
    const ringPositions = [
      new THREE.Vector3(0, 8, 22),
      new THREE.Vector3(14, 12, 42),
      new THREE.Vector3(-16, 18, 60),
      new THREE.Vector3(12, 24, 82),
      new THREE.Vector3(-10, 14, 104),
      new THREE.Vector3(8, 20, 124),
      new THREE.Vector3(0, 10, 146),
    ];
    const ringRadius = 2.4; // 좁게 만들어서 정밀 조작이 필요하도록

    const ringMaterials = {
      pending: new THREE.MeshStandardMaterial({ color: 0xbfe3ff, emissive: 0x5aa9e6, emissiveIntensity: 0.5, transparent: true, opacity: 0.7 }),
      active: new THREE.MeshStandardMaterial({ color: 0xffa726, emissive: 0xff8f00, emissiveIntensity: 0.6 }),
      cleared: new THREE.MeshStandardMaterial({ color: 0x4caf50, emissive: 0x2e7d32, emissiveIntensity: 0.3 }),
    };

    const zAxis = new THREE.Vector3(0, 0, 1);
    let prevPos = new THREE.Vector3(0, ringPositions[0].y, 0);
    const rings = ringPositions.map((pos) => {
      const normal = pos.clone().sub(prevPos).normalize();
      prevPos = pos;

      const geo = new THREE.TorusGeometry(ringRadius, 0.3, 12, 32);
      const mesh = new THREE.Mesh(geo, ringMaterials.pending);
      mesh.position.copy(pos);
      mesh.quaternion.setFromUnitVectors(zAxis, normal);
      mesh.castShadow = true;
      scene.add(mesh);
      return { mesh, center: pos.clone(), normal, radius: ringRadius, cleared: false };
    });

    // ---- 착륙장 ----
    const padCenter = new THREE.Vector3(0, 0, 175);
    const padRadius = 4.5;

    const padCanvas = document.createElement('canvas');
    padCanvas.width = 256;
    padCanvas.height = 256;
    const ctx = padCanvas.getContext('2d');
    ctx.fillStyle = '#e0e0e0';
    ctx.beginPath();
    ctx.arc(128, 128, 120, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ff9800';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.fillStyle = '#ff9800';
    ctx.font = 'bold 140px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', 128, 138);
    const padTexture = new THREE.CanvasTexture(padCanvas);
    padTexture.colorSpace = THREE.SRGBColorSpace;

    const padMesh = new THREE.Mesh(
      new THREE.CircleGeometry(padRadius, 32),
      new THREE.MeshStandardMaterial({ map: padTexture })
    );
    padMesh.rotation.x = -Math.PI / 2;
    padMesh.position.copy(padCenter).setY(0.03);
    scene.add(padMesh);

    // ---- 미션 상태 머신 ----
    const mission = { stage: 'rings', ringIndex: 0 };
    const prevDronePos = drone.position.clone();

    setMissionText(
      '미션 1/2 · 링 통과',
      `스페이스로 이륙해서 공중 링을 순서대로 통과하세요 (0/${rings.length})`
    );
    if (rings.length > 0) rings[0].mesh.material = ringMaterials.active;
    missionPanel.hidden = false;

    updateMissions = () => {
      if (mission.stage === 'rings') {
        const ring = rings[mission.ringIndex];
        if (ring) {
          const prevDepth = prevDronePos.clone().sub(ring.center).dot(ring.normal);
          const curDepth = drone.position.clone().sub(ring.center).dot(ring.normal);
          if (prevDepth < 0 && curDepth >= 0) {
            const radial = drone.position.clone().sub(ring.center).addScaledVector(ring.normal, -curDepth);
            if (radial.length() <= ring.radius) {
              ring.cleared = true;
              ring.mesh.material = ringMaterials.cleared;
              mission.ringIndex += 1;
              if (mission.ringIndex < rings.length) {
                rings[mission.ringIndex].mesh.material = ringMaterials.active;
                setMissionText(
                  '미션 1/2 · 링 통과',
                  `잘하고 있어요! 다음 링을 통과하세요 (${mission.ringIndex}/${rings.length})`
                );
              } else {
                mission.stage = 'landing';
                setMissionText('미션 2/2 · 착륙', '표시된 착륙장(H)에 착륙하세요');
              }
            }
          }
        }
      } else if (mission.stage === 'landing') {
        const dx = drone.position.x - padCenter.x;
        const dz = drone.position.z - padCenter.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist <= padRadius && drone.position.y <= DRONE_RADIUS + 0.6) {
          mission.stage = 'done';
          setMissionText('미션 완료', '링 통과와 착륙 훈련을 모두 마쳤습니다');
        }
      }
      prevDronePos.copy(drone.position);
    };
  }

  // ---- 도심 맵 (모듈형 도시 키트로 직접 조립) ----

  // 오브젝트를 지정한 치수에 맞춰 균일 스케일하고, 밑면이 y=0 / 가로세로 중심이
  // (0,0)에 오도록 자식으로 감싼 래퍼 그룹을 반환한다. 이후 이 래퍼를 clone해서
  // wrapper.position.set(x, 지면높이, z)만 하면 정확히 바닥에 붙는다.
  // (재배치 오프셋을 원본 오브젝트의 position에 직접 넣으면, 나중에 배치할 때
  // 그 position을 다시 덮어써서 오프셋이 날아가 버리므로 래퍼로 분리해야 한다.)
  // 원본 에셋마다 피벗 위치/스케일이 제각각이라 (export 파이프라인이 달라 원점이
  // sheet 배치 좌표에 남아있기도 함) 매번 이렇게 정규화해야 안전하다.
  function wrapNormalized(obj, targetDim, axis) {
    const box0 = new THREE.Box3().setFromObject(obj);
    const size0 = box0.getSize(new THREE.Vector3());
    const raw = axis === 'y' ? size0.y : Math.max(size0.x, size0.z);
    const scale = raw > 1e-6 ? targetDim / raw : 1;
    return wrapRescaled(obj, scale);
  }

  function wrapRescaled(obj, scale) {
    obj.scale.multiplyScalar(scale);
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const center = box.getCenter(new THREE.Vector3());
    obj.position.x -= center.x;
    obj.position.z -= center.z;
    obj.position.y -= box.min.y;
    const wrapper = new THREE.Group();
    wrapper.add(obj);
    return wrapper;
  }

  function placeInstance(template, x, z, y = 0, rotY = 0) {
    const inst = template.clone(true);
    inst.position.set(x, y, z);
    inst.rotation.y = rotY;
    inst.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
    scene.add(inst);
    return inst;
  }

  async function buildModularCity() {
    let city;
    let box;
    try {
      [city, box] = await Promise.all([
        buildCityMap({ scene, assetUrl, collisionBoxes, wrapNormalized, wrapRescaled }),
        new GLTFLoader().loadAsync(assetUrl('assets/addon/box.glb')).then((g) => wrapNormalized(g.scene, 0.8, 'y')),
      ]);
    } catch (err) {
      console.error('도시 에셋 로드 실패', err);
      return;
    }
    const { station: stationCenter, plazas: plazaBlocks, traffic } = city;

    // ---- 충전 스테이션 표시(바닥 패드) ----
    const CHARGE_PAD_RADIUS = 6;
    const chargeCanvas = document.createElement('canvas');
    chargeCanvas.width = 256;
    chargeCanvas.height = 256;
    const chargeCtx = chargeCanvas.getContext('2d');
    chargeCtx.fillStyle = '#e8e8e8';
    chargeCtx.beginPath();
    chargeCtx.arc(128, 128, 120, 0, Math.PI * 2);
    chargeCtx.fill();
    chargeCtx.strokeStyle = '#43a047';
    chargeCtx.lineWidth = 12;
    chargeCtx.stroke();
    chargeCtx.fillStyle = '#43a047';
    chargeCtx.beginPath();
    chargeCtx.moveTo(150, 30);
    chargeCtx.lineTo(95, 140);
    chargeCtx.lineTo(125, 140);
    chargeCtx.lineTo(105, 220);
    chargeCtx.lineTo(168, 108);
    chargeCtx.lineTo(136, 108);
    chargeCtx.closePath();
    chargeCtx.fill();
    const chargeTexture = new THREE.CanvasTexture(chargeCanvas);
    chargeTexture.colorSpace = THREE.SRGBColorSpace;
    const chargeMesh = new THREE.Mesh(
      new THREE.CircleGeometry(CHARGE_PAD_RADIUS, 32),
      new THREE.MeshStandardMaterial({ map: chargeTexture })
    );
    chargeMesh.rotation.x = -Math.PI / 2;
    chargeMesh.position.set(stationCenter.x, 0.03, stationCenter.z);
    chargeMesh.receiveShadow = true;
    scene.add(chargeMesh);

    // ---- 드론 스폰: 충전 스테이션(출발지)에 착륙한 상태로 시작 ----
    drone.position.set(stationCenter.x, DRONE_RADIUS, stationCenter.z);
    camera.position.set(stationCenter.x, DRONE_RADIUS + 4, stationCenter.z - 16);

    // ---- 배송 미션: 박스 그랩 -> 이동 -> 지정 지점에 놓기, 반복 ----
    const routeA = plazaBlocks[0];
    const routeB = plazaBlocks[1];
    const deliveryRoutes = [
      { from: routeA, to: routeB },
      { from: routeB, to: routeA },
    ];
    let routeIndex = 0;
    const GRAB_RADIUS = 3.2;
    const PLACE_RADIUS = 3.2;

    // 픽업 지점을 알려주는 표지(공중에 떠서 살랑거림)
    const pickupBeacon = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({ color: 0x2196f3, emissive: 0x1565c0, emissiveIntensity: 0.7 })
    );
    scene.add(pickupBeacon);

    // 배달 지점 바닥 표시
    const dropoffPad = new THREE.Mesh(
      new THREE.CircleGeometry(PLACE_RADIUS, 32),
      new THREE.MeshStandardMaterial({ color: 0xff7043, transparent: true, opacity: 0.7 })
    );
    dropoffPad.rotation.x = -Math.PI / 2;
    scene.add(dropoffPad);

    // 땅에 놓인 박스(픽업 전/배달 후 표시)
    const worldBox = box.clone(true);
    worldBox.traverse((c) => { if (c.isMesh) c.castShadow = true; });
    scene.add(worldBox);

    // 드론이 들고 있는 박스(그랩하면 보임, 드론 자식으로 붙여서 같이 이동)
    const carriedBox = box.clone(true);
    carriedBox.position.set(0, -1.08, 0); // 몸체 밑면에 매단다
    carriedBox.visible = false;
    droneVisual.add(carriedBox);

    const delivery = { stage: 'toPickup', cooldown: 0 };
    const CHARGE_RATE = 100 / 15; // 15초면 완전 충전

    function startDeliveryRound() {
      const route = deliveryRoutes[routeIndex % deliveryRoutes.length];
      routeIndex += 1;
      delivery.stage = 'toPickup';
      delivery.from = route.from;
      delivery.to = route.to;
      pickupBeacon.position.set(route.from.x, 6, route.from.z);
      pickupBeacon.visible = true;
      worldBox.position.set(route.from.x, 0, route.from.z);
      worldBox.visible = true;
      carriedBox.visible = false;
      state.carrying = false;
      dropoffPad.position.set(route.to.x, 0.05, route.to.z);
      dropoffPad.visible = false;
      setMissionText(
        `배송 미션 (${state.deliveryCount}회 완료)`,
        '파란 표시 아래 박스로 내려가 그랩하세요'
      );
    }
    startDeliveryRound();
    missionPanel.hidden = false;

    updateMissions = (dt) => {
      traffic.update(dt);

      pickupBeacon.rotation.y += dt;
      pickupBeacon.position.y = 6 + Math.sin(clock.elapsedTime * 2) * 0.4;

      const distToStation = Math.hypot(drone.position.x - stationCenter.x, drone.position.z - stationCenter.z);
      if (distToStation < CHARGE_PAD_RADIUS && drone.position.y < DRONE_RADIUS + 1.5 && state.battery < 100) {
        state.battery = Math.min(100, state.battery + CHARGE_RATE * dt);
      }

      if (delivery.stage === 'toPickup') {
        if (drone.position.distanceTo(worldBox.position) < GRAB_RADIUS) {
          delivery.stage = 'carrying';
          pickupBeacon.visible = false;
          worldBox.visible = false;
          carriedBox.visible = true;
          state.carrying = true;
          dropoffPad.visible = true;
          setMissionText(
            `배송 미션 (${state.deliveryCount}회 완료)`,
            '주황 지점 위로 가져가서 놓으세요'
          );
        }
      } else if (delivery.stage === 'carrying') {
        const dx = drone.position.x - dropoffPad.position.x;
        const dz = drone.position.z - dropoffPad.position.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist < PLACE_RADIUS && drone.position.y < DRONE_RADIUS + 1.5) {
          carriedBox.visible = false;
          state.carrying = false;
          worldBox.position.copy(dropoffPad.position).setY(0);
          worldBox.visible = true;
          dropoffPad.visible = false;
          state.deliveryCount += 1;

          let extra = '';
          if (state.deliveryCount === 5) {
            unlockCameraFeature();
            extra = ' — 카메라 기능 해금! 조종기 화면에 실시간 시점이 나옵니다.';
          } else if (state.deliveryCount === 10) {
            equipTurret();
            extra = ' — 포탑 설치 완료! 드론에 포탑이 장착되었습니다.';
          }
          setMissionText(
            `배송 완료 (누적 ${state.deliveryCount}회)`,
            `잘했어요!${extra} 잠시 후 다음 배송이 시작됩니다`
          );
          delivery.stage = 'cooldown';
          delivery.cooldown = 2.2;
        }
      } else if (delivery.stage === 'cooldown') {
        delivery.cooldown -= dt;
        if (delivery.cooldown <= 0) startDeliveryRound();
      }
    };
  }

  // ---- 전투 모드(3단계) ----
  async function buildCombatMode() {
    document.getElementById('btnFire').hidden = false;
    missionPanel.hidden = false;
    setMissionText('전투 훈련', '아레나를 불러오는 중…');
    const arena = await createCombatArena({
      scene,
      camera,
      drone,
      state,
      collisionBoxes,
      wrapNormalized,
      placeInstance,
      assetUrl,
      setMissionText,
      DRONE_RADIUS,
      hud: {
        combatBox: document.getElementById('hudCombat'),
        hpFill: document.getElementById('hpFill'),
        hpValue: document.getElementById('hpValue'),
        ammoValue: document.getElementById('ammoValue'),
      },
    });
    updateMissions = arena.update;
  }

  // ---- 코딩 비행 모드(4단계) ----
  async function buildBlockCodingMode() {
    document.getElementById('controllerDock').hidden = true;
    document.getElementById('hint').hidden = true;
    const panel = document.getElementById('blockPanel');
    panel.hidden = false;
    document.body.classList.add('coding-panel-open');
    missionPanel.hidden = false;

    const coding = await createBlockCodingMode({
      scene,
      camera,
      drone,
      state,
      collisionBoxes,
      setMissionText,
      DRONE_RADIUS,
      assetUrl,
      ui: {
        blocklyArea: document.getElementById('blocklyArea'),
        btnRun: document.getElementById('btnRun'),
        btnStop: document.getElementById('btnStop'),
        btnResetDrone: document.getElementById('btnResetDrone'),
      },
    });
    updateMissions = coding.update;

    // 패널 접기/펼치기 — 접으면 3D 화면을 넓게 볼 수 있다
    const btnToggle = document.getElementById('btnTogglePanel');
    const btnShow = document.getElementById('btnShowPanel');
    btnToggle.addEventListener('click', () => {
      panel.hidden = true;
      btnShow.hidden = false;
      document.body.classList.remove('coding-panel-open');
    });
    btnShow.addEventListener('click', () => {
      panel.hidden = false;
      btnShow.hidden = true;
      document.body.classList.add('coding-panel-open');
      coding.resizeWorkspace();
    });
  }

  // 이전 플레이에서 해금한 장비는 바로 장착된 상태로 시작
  if (unlocks.camera) unlockCameraFeature();
  if (unlocks.turret) equipTurret();

  if (mode === 'training') {
    buildTrainingField();
  } else if (mode === 'combat') {
    buildCombatMode();
  } else if (mode === 'coding') {
    buildBlockCodingMode();
  } else {
    buildModularCity();
  }

  // ---- 입력 통합 (키보드 + 조이스틱) ----
  function readInput() {
    // 블록 프로그램이 실행 중이면 프로그램이 조종간을 쥔다
    if (state.programInput) return state.programInput;

    let throttle = 0;   // -1(하강) ~ 1(상승)
    let yawInput = 0;    // -1(좌회전) ~ 1(우회전)
    let pitchInput = 0;  // -1(후진) ~ 1(전진)
    let rollInput = 0;   // -1(좌측 이동) ~ 1(우측 이동)

    if (state.keys['KeyW']) pitchInput += 1;
    if (state.keys['KeyS']) pitchInput -= 1;
    if (state.keys['KeyA']) rollInput -= 1;
    if (state.keys['KeyD']) rollInput += 1;
    if (state.keys['KeyQ']) yawInput -= 1;
    if (state.keys['KeyE']) yawInput += 1;
    if (state.keys['Space']) throttle += 1;
    if (state.keys['ShiftLeft'] || state.keys['ShiftRight']) throttle -= 1;

    yawInput += leftStick.x;
    throttle += -leftStick.y;
    pitchInput += -rightStick.y;
    rollInput += rightStick.x;

    if (state.pad) {
      yawInput += state.pad.yawInput;
      throttle += state.pad.throttle;
      pitchInput += state.pad.pitchInput;
      rollInput += state.pad.rollInput;
    }

    return {
      throttle: THREE.MathUtils.clamp(throttle, -1, 1),
      yawInput: THREE.MathUtils.clamp(yawInput, -1, 1),
      pitchInput: THREE.MathUtils.clamp(pitchInput, -1, 1),
      rollInput: THREE.MathUtils.clamp(rollInput, -1, 1),
    };
  }

  // ---- 게임 루프 ----
  const clock = new THREE.Clock();
  const batteryFill = document.getElementById('batteryFill');
  const batteryPercentEl = document.getElementById('batteryPercent');
  const powerLeds = [...document.querySelectorAll('.rc-leds i')]; // 조종기의 배터리 표시등 4칸
  const altitudeFill = document.getElementById('altitudeFill');
  const speedReadout = document.getElementById('speedReadout');

  const desiredCamPos = new THREE.Vector3();
  const camLookTarget = new THREE.Vector3();
  const CAM_UP_AXIS = new THREE.Vector3(0, 1, 0);
  const TILT_INPUT = 0.24;  // 스틱을 민 만큼 기울기(rad)
  const TILT_ACCEL = 0.3;   // 속도가 변하는 만큼 더 기울기 — 출발할 때 숙이고 멈출 때 젖힌다
  let yawRate = 0;
  const yawQuat = new THREE.Quaternion();
  const tiltQuat = new THREE.Quaternion();
  const tiltEuler = new THREE.Euler();

  // 드론 바로 아래 바닥(땅 또는 지붕)의 높이
  function groundBelow(position) {
    let top = 0;
    for (const box of collisionBoxes) {
      if (box.max.y > top && box.max.y <= position.y
        && position.x >= box.min.x && position.x <= box.max.x
        && position.z >= box.min.z && position.z <= box.max.z) top = box.max.y;
    }
    return top;
  }

  // 겉모습 연출: 프로펠러, 제자리 흔들림, 착지, 먼지, 소리
  let motorLoad = 0;
  let rotorSpeed = 0;
  let restOffset = 0;
  function updateDroneLook(dt) {
    const groundY = groundBelow(drone.position);
    const height = drone.position.y - DRONE_RADIUS - groundY;
    const landed = height < 0.05;
    if (state.crashed) motorLoad = 0;
    const target = state.crashed ? 0 : landed && motorLoad === 0 ? 0.35 : 0.78 + motorLoad * 0.22;
    rotorSpeed = THREE.MathUtils.damp(rotorSpeed, target, state.crashed ? 1.5 : 4, dt);

    // 충돌 구(반지름 1.1m)가 기체보다 커서 그대로 두면 착륙해도 떠 보인다.
    // 바닥에 가까울수록 겉모습을 내려 다리가 땅에 닿게 한다. 짐이 있으면 짐이 닿는 높이까지만.
    const reach = state.carrying ? 0 : -DRONE_RADIUS - FEET_Y;
    const near = 1 - THREE.MathUtils.smoothstep(height, 0, 3);
    restOffset = THREE.MathUtils.damp(restOffset, reach * near, 12, dt);
    const air = THREE.MathUtils.clamp(height, 0, 1);
    const time = clock.elapsedTime;
    droneVisual.position.y = restOffset + Math.sin(time * 1.9) * 0.05 * air;
    droneVisual.rotation.z = Math.sin(time * 1.3) * 0.012 * air;
    droneVisual.rotation.x = Math.sin(time * 1.6 + 1) * 0.01 * air;

    droneModel?.spinRotors(rotorSpeed, dt);
    droneModel?.stabilizeCamera(tiltQuat);
    dust.update(dt, drone.position, groundY, height, rotorSpeed, renderer.domElement.height);
    sound.update(rotorSpeed, motorLoad);
  }

  function updateDrone(dt) {
    if (state.crashed) return;

    const { throttle, yawInput, pitchInput, rollInput } = readInput();
    const isMoving = throttle !== 0 || yawInput !== 0 || pitchInput !== 0 || rollInput !== 0;

    // 블록 프로그램은 정해진 거리·각도만큼 정확히 움직여야 하므로 즉각 반응하고,
    // 손으로 조종할 때는 관성이 느껴지게 부드럽게 따라간다
    const programmed = !!state.programInput;
    yawRate = programmed ? yawInput : THREE.MathUtils.damp(yawRate, yawInput, 10, dt);
    state.yaw -= yawRate * DRONE_STATS.yawSpeed * dt;

    const forward = new THREE.Vector3(Math.sin(state.yaw), 0, Math.cos(state.yaw));
    // 카메라가 드론 "뒤"에서 forward 방향을 바라보므로, 화면상 오른쪽은
    // cross(forward, up) 방향이다.
    const right = new THREE.Vector3(-Math.cos(state.yaw), 0, Math.sin(state.yaw));

    const desired = new THREE.Vector3();
    desired.addScaledVector(forward, pitchInput * DRONE_STATS.maxSpeed);
    desired.addScaledVector(right, rollInput * DRONE_STATS.maxSpeed);
    desired.y = throttle * DRONE_STATS.vertSpeed;

    const lag = desired.clone().sub(state.velocity).divideScalar(DRONE_STATS.maxSpeed);
    if (programmed) {
      state.velocity.lerp(desired, Math.min(1, DRONE_STATS.accel * dt));
      if (!isMoving) state.velocity.multiplyScalar(Math.max(0, 1 - DRONE_STATS.damping * dt));
    } else {
      const rate = isMoving ? DRONE_STATS.response : DRONE_STATS.braking;
      state.velocity.lerp(desired, 1 - Math.exp(-rate * dt));
      if (!isMoving && state.velocity.lengthSq() < 0.01) state.velocity.set(0, 0, 0);
    }

    drone.position.addScaledVector(state.velocity, dt);
    resolveCollisions(drone.position, state.velocity, DRONE_RADIUS);
    if (drone.position.y < -20) {
      drone.position.y = -20;
      state.velocity.y = Math.max(0, state.velocity.y);
    }

    // 기울임(뱅킹)은 드론 "자기 몸통 기준" 회전이라, yaw로 이미 돌아간 뒤에
    // 단순히 rotation.x/z를 직접 넣으면 요(yaw)가 0이 아닐 때 기울어지는
    // 축이 화면 기준과 어긋난다. yaw 쿼터니언 * 로컬 기울임 쿼터니언 순서로
    // 합성해야 어느 방향을 보고 있든 "왼쪽으로 이동 = 왼쪽으로 기욺"이 성립한다.
    const pitchTarget = pitchInput * TILT_INPUT + lag.dot(forward) * TILT_ACCEL;
    const rollTarget = rollInput * TILT_INPUT + lag.dot(right) * TILT_ACCEL;
    state.pitchTilt = THREE.MathUtils.damp(state.pitchTilt, pitchTarget, 9, dt);
    state.rollTilt = THREE.MathUtils.damp(state.rollTilt, rollTarget, 9, dt);
    tiltEuler.set(state.pitchTilt, 0, state.rollTilt);
    tiltQuat.setFromEuler(tiltEuler);
    yawQuat.setFromAxisAngle(CAM_UP_AXIS, state.yaw);
    drone.quaternion.copy(yawQuat).multiply(tiltQuat);

    motorLoad = Math.min(1, Math.max(0, throttle) * 0.7 + Math.hypot(pitchInput, rollInput) * 0.5);

    if (isMoving && state.battery > 0) {
      state.battery = Math.max(0, state.battery - DRONE_STATS.batteryDrainPerSec * dt);
    }
    // 전투 모드에서는 방전 시 멈추지 않고 정비소로 귀환시킨다(전투 모듈이 처리)
    if (state.battery <= 0 && !state.combatMode) {
      state.crashed = true;
    }

    updateMissions(dt);

    const speedKmh = state.velocity.length() * 3.6;
    batteryFill.style.width = `${state.battery}%`;
    batteryPercentEl.textContent = `${Math.round(state.battery)}%`;
    powerLeds.forEach((led, i) => led.classList.toggle('on', state.battery > i * 25));
    altitudeFill.style.width = `${Math.min(100, Math.max(0, drone.position.y / 70) * 100)}%`;
    speedReadout.textContent = `${speedKmh.toFixed(0)} km/h`;
  }

  // 드론과 카메라 사이를 건물이 가로막으면, 카메라를 옮기는 대신 가리는 부분을
  // 근평면(near)으로 잘라낸다. 벽을 등지고 있어도 시점과 거리가 그대로라 조종하기 쉽다.
  const CAM_NEAR = 0.1;
  const camRay = new THREE.Ray();
  const camHit = new THREE.Vector3();
  const paddedBox = new THREE.Box3();
  function cutAwayWalls() {
    camRay.origin.copy(drone.position);
    camRay.direction.copy(camera.position).sub(drone.position);
    const distance = camRay.direction.length();
    camRay.direction.normalize();
    let clear = distance;
    for (const box of collisionBoxes) {
      paddedBox.copy(box).expandByScalar(0.3);
      if (paddedBox.containsPoint(camRay.origin)) continue;
      if (camRay.intersectBox(paddedBox, camHit)) {
        clear = Math.min(clear, camHit.distanceTo(camRay.origin));
      }
    }
    const near = clear < distance ? Math.max(CAM_NEAR, distance - clear) : CAM_NEAR;
    if (near !== camera.near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  // 그림자를 그리는 범위(120m)가 드론을 따라다니게 한다. 매 프레임 움직이면
  // 그림자 가장자리가 떨리므로 10m 단위로만 옮긴다.
  function followSun() {
    const x = Math.round(drone.position.x / 10) * 10;
    const z = Math.round(drone.position.z / 10) * 10;
    sunLight.target.position.set(x, 0, z);
    sunLight.position.set(x + 30, 50, z + 20);
  }

  function updateCamera(dt) {
    // 드론이 바라보는 방향(forward)의 반대쪽, 즉 "뒤"에 카메라를 둬야 추격 시점이 된다.
    const camOffset = new THREE.Vector3(0, 6, -18).applyAxisAngle(CAM_UP_AXIS, state.yaw);
    desiredCamPos.copy(drone.position).add(camOffset);
    camera.position.lerp(desiredCamPos, Math.min(1, 6 * dt));
    camLookTarget.copy(drone.position).add(new THREE.Vector3(0, 1, 0));
    camera.lookAt(camLookTarget);
    cutAwayWalls();
  }

  let frameCount = 0;
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    pollGamepad();
    updateDrone(dt);
    updateDroneLook(dt);
    updateCamera(dt);
    followSun();
    renderer.render(scene, camera);
    // 조종기 화면은 작으므로 두 프레임에 한 번만 그려 부담을 줄인다
    frameCount += 1;
    if (state.cameraUnlocked && frameCount % 2 === 0) fpvRenderer.render(scene, fpvCamera);
  }
  animate();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}
