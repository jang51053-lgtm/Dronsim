import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// 코딩 비행(4단계): 블록을 조립해 드론을 자동 비행시키는 모드.
// 블록이 만든 명령은 수동 조작과 같은 입력값(스로틀/요/피치/롤)으로 변환되어
// 기존 물리·충돌·카메라를 그대로 사용한다.

const RING_RADIUS = 3.4;
const PAD_RADIUS = 4;
const TAKEOFF_ALT = 8;

// 블록 비행은 예측 가능해야 하므로 수동 조작보다 느린 출력으로 움직인다.
const MOVE_POWER = 0.3;
const CLIMB_POWER = 0.35;
const TURN_POWER = 0.4;
const BRAKE_SPEED = 0.6;
// 가속 모델이 목표 속도로 즉시 수렴해서 입력을 끊으면 0.3m 남짓만 더 나간다.
// 마진을 크게 잡으면 "앞으로 45미터"가 42m에서 끝나므로 작게 유지한다.
const STOP_MARGIN = 0.4;

// 링은 이동 구간의 "중간"에 둔다. 끝점에 두면 정지 오차 1m 때문에
// 아슬아슬하게 통과하지 못하는 일이 생긴다.
const COURSE = [
  { pos: new THREE.Vector3(0, TAKEOFF_ALT, 20), normal: new THREE.Vector3(0, 0, 1) },
  { pos: new THREE.Vector3(0, TAKEOFF_ALT, 38), normal: new THREE.Vector3(0, 0, 1) },
  { pos: new THREE.Vector3(-18, TAKEOFF_ALT, 45), normal: new THREE.Vector3(-1, 0, 0) },
];
const PAD_CENTER = new THREE.Vector3(-35, 0, 45);

const BLOCK_DEFS = [
  {
    type: 'drone_start',
    message0: '시작하면',
    nextStatement: null,
    colour: '#f5a623',
    tooltip: '여기 아래에 블록을 이어 붙이세요',
  },
  {
    type: 'drone_takeoff',
    message0: '이륙하기',
    previousStatement: null,
    nextStatement: null,
    colour: '#43a047',
  },
  {
    type: 'drone_land',
    message0: '착륙하기',
    previousStatement: null,
    nextStatement: null,
    colour: '#43a047',
  },
  {
    type: 'drone_move',
    message0: '%1 %2 미터 이동',
    args0: [
      {
        type: 'field_dropdown',
        name: 'DIR',
        options: [['앞으로', 'FORWARD'], ['뒤로', 'BACK'], ['왼쪽으로', 'LEFT'], ['오른쪽으로', 'RIGHT']],
      },
      { type: 'field_number', name: 'DIST', value: 10, min: 1, max: 120, precision: 1 },
    ],
    previousStatement: null,
    nextStatement: null,
    colour: '#1e88e5',
  },
  {
    type: 'drone_altitude',
    message0: '%1 %2 미터',
    args0: [
      { type: 'field_dropdown', name: 'DIR', options: [['위로', 'UP'], ['아래로', 'DOWN']] },
      { type: 'field_number', name: 'DIST', value: 5, min: 1, max: 40, precision: 1 },
    ],
    previousStatement: null,
    nextStatement: null,
    colour: '#00897b',
  },
  {
    type: 'drone_turn',
    message0: '%1 %2 도 돌기',
    args0: [
      { type: 'field_dropdown', name: 'DIR', options: [['오른쪽으로', 'RIGHT'], ['왼쪽으로', 'LEFT']] },
      { type: 'field_number', name: 'ANGLE', value: 90, min: 5, max: 360, precision: 5 },
    ],
    previousStatement: null,
    nextStatement: null,
    colour: '#8e24aa',
  },
  {
    type: 'drone_wait',
    message0: '%1 초 기다리기',
    args0: [{ type: 'field_number', name: 'SEC', value: 1, min: 0.5, max: 10, precision: 0.5 }],
    previousStatement: null,
    nextStatement: null,
    colour: '#607d8b',
  },
  {
    type: 'drone_repeat',
    message0: '%1 번 반복하기',
    args0: [{ type: 'field_number', name: 'TIMES', value: 2, min: 1, max: 20, precision: 1 }],
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'DO' }],
    previousStatement: null,
    nextStatement: null,
    colour: '#ff7043',
  },
];

const TOOLBOX = {
  kind: 'flyoutToolbox',
  contents: BLOCK_DEFS.filter((b) => b.type !== 'drone_start').map((b) => ({ kind: 'block', type: b.type })),
};

const ZERO_INPUT = { throttle: 0, yawInput: 0, pitchInput: 0, rollInput: 0 };

function moveInput(dir) {
  switch (dir) {
    case 'FORWARD': return { ...ZERO_INPUT, pitchInput: MOVE_POWER };
    case 'BACK': return { ...ZERO_INPUT, pitchInput: -MOVE_POWER };
    case 'LEFT': return { ...ZERO_INPUT, rollInput: -MOVE_POWER };
    default: return { ...ZERO_INPUT, rollInput: MOVE_POWER };
  }
}

export async function createBlockCodingMode(ctx) {
  const { scene, camera, drone, state, collisionBoxes, setMissionText, DRONE_RADIUS, assetUrl, ui } = ctx;

  const BlocklyModule = await import('blockly');
  const Blockly = BlocklyModule.default ?? BlocklyModule;
  const koModule = await import('blockly/msg/ko');
  Blockly.setLocale(koModule.default ?? koModule);

  // ---- 지형 (훈련장과 같은 저폴리 대지) ----
  const groundSize = 400;
  const placeholderGround = new THREE.Mesh(
    new THREE.PlaneGeometry(680, 680),
    new THREE.MeshStandardMaterial({ color: 0x4caf50 })
  );
  placeholderGround.rotation.x = -Math.PI / 2;
  placeholderGround.receiveShadow = true;
  scene.add(placeholderGround);

  new GLTFLoader().load(
    assetUrl('assets/terrain/training-field.glb'),
    (gltf) => {
      gltf.scene.traverse((c) => { if (c.isMesh) c.receiveShadow = true; });
      scene.add(gltf.scene);
      scene.remove(placeholderGround);
      placeholderGround.geometry.dispose();
      placeholderGround.material.dispose();
    },
    undefined,
    (err) => console.warn('대지 로드 실패, 단색 평면을 유지합니다', err)
  );

  // 비행 구역이 평탄하므로 충돌은 평면 판정으로 충분
  collisionBoxes.push(new THREE.Box3(
    new THREE.Vector3(-groundSize, -20, -groundSize),
    new THREE.Vector3(groundSize, 0, groundSize)
  ));

  // ---- 링 코스 ----
  const ringMaterials = {
    pending: new THREE.MeshStandardMaterial({ color: 0x89c4f4, transparent: true, opacity: 0.5 }),
    cleared: new THREE.MeshStandardMaterial({ color: 0x4caf50, emissive: 0x2e7d32, emissiveIntensity: 0.3 }),
  };
  const zAxis = new THREE.Vector3(0, 0, 1);
  const rings = COURSE.map((def) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(RING_RADIUS, 0.3, 12, 32), ringMaterials.pending);
    mesh.position.copy(def.pos);
    mesh.quaternion.setFromUnitVectors(zAxis, def.normal);
    mesh.castShadow = true;
    scene.add(mesh);
    return { mesh, center: def.pos.clone(), normal: def.normal.clone(), cleared: false };
  });

  // ---- 착륙장 ----
  const padCanvas = document.createElement('canvas');
  padCanvas.width = 256;
  padCanvas.height = 256;
  const padCtx = padCanvas.getContext('2d');
  padCtx.fillStyle = '#e0e0e0';
  padCtx.beginPath();
  padCtx.arc(128, 128, 120, 0, Math.PI * 2);
  padCtx.fill();
  padCtx.strokeStyle = '#ff9800';
  padCtx.lineWidth = 12;
  padCtx.stroke();
  padCtx.fillStyle = '#ff9800';
  padCtx.font = 'bold 140px sans-serif';
  padCtx.textAlign = 'center';
  padCtx.textBaseline = 'middle';
  padCtx.fillText('H', 128, 138);

  const padMesh = new THREE.Mesh(
    new THREE.CircleGeometry(PAD_RADIUS, 32),
    new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(padCanvas) })
  );
  padMesh.rotation.x = -Math.PI / 2;
  padMesh.position.copy(PAD_CENTER).setY(0.03);
  scene.add(padMesh);

  const SPAWN = new THREE.Vector3(0, DRONE_RADIUS, 0);
  function resetDrone() {
    drone.position.copy(SPAWN);
    state.velocity.set(0, 0, 0);
    state.yaw = 0;
    state.battery = 100;
    state.crashed = false;
  }
  resetDrone();
  camera.position.set(0, DRONE_RADIUS + 5, -16);

  // ---- Blockly 작업 공간 ----
  Blockly.defineBlocksWithJsonArray(BLOCK_DEFS);
  const workspace = Blockly.inject(ui.blocklyArea, {
    toolbox: TOOLBOX,
    renderer: 'zelos',
    trashcan: true,
    zoom: { controls: true, wheel: true, startScale: 0.8, minScale: 0.5, maxScale: 1.4 },
    move: { scrollbars: true, drag: true, wheel: true },
  });
  Blockly.serialization.blocks.append({ type: 'drone_start', x: 30, y: 30 }, workspace);

  const resizeWorkspace = () => Blockly.svgResize(workspace);
  window.addEventListener('resize', resizeWorkspace);

  // ---- 블록 실행기 ----
  // 블록 트리를 직접 해석한다(코드 문자열 생성/eval 없음). 매 프레임 진행되는
  // "작업" 하나를 두고, 끝나면 다음 블록으로 넘어가는 방식.
  let runId = 0;
  let running = false;
  let task = null;

  // myRun(실행 세대)을 확인해, 멈춘 이전 실행의 체인이 깨어나 새 실행의
  // 작업을 덮어쓰는 것을 막는다.
  function runTask(inputs, isDone, myRun) {
    if (!running || myRun !== runId) return Promise.resolve();
    return new Promise((resolve) => {
      task = { inputs, isDone, elapsed: 0, resolve };
    });
  }

  function finishTask() {
    if (!task) return;
    const { resolve } = task;
    task = null;
    resolve();
  }

  const brake = (myRun) => runTask(ZERO_INPUT, (t) => state.velocity.length() < BRAKE_SPEED || t.elapsed > 1.5, myRun);

  async function execSequence(block, myRun) {
    let current = block;
    while (current && running && myRun === runId) {
      workspace.highlightBlock(current.id);
      await execBlock(current, myRun);
      current = current.getNextBlock();
    }
  }

  async function execBlock(block, myRun) {
    switch (block.type) {
      case 'drone_takeoff': {
        await runTask({ ...ZERO_INPUT, throttle: CLIMB_POWER }, () => drone.position.y >= TAKEOFF_ALT - STOP_MARGIN, myRun);
        await brake(myRun);
        break;
      }
      case 'drone_land': {
        await runTask({ ...ZERO_INPUT, throttle: -CLIMB_POWER }, () => drone.position.y <= DRONE_RADIUS + 0.15, myRun);
        await brake(myRun);
        break;
      }
      case 'drone_move': {
        const dist = Number(block.getFieldValue('DIST'));
        const start = drone.position.clone();
        const margin = Math.min(STOP_MARGIN, dist * 0.08);
        await runTask(moveInput(block.getFieldValue('DIR')), () => start.distanceTo(drone.position) >= dist - margin, myRun);
        await brake(myRun);
        break;
      }
      case 'drone_altitude': {
        const dist = Number(block.getFieldValue('DIST'));
        const up = block.getFieldValue('DIR') === 'UP';
        const targetY = drone.position.y + (up ? dist : -dist);
        const margin = Math.min(STOP_MARGIN, dist * 0.08);
        await runTask(
          { ...ZERO_INPUT, throttle: up ? CLIMB_POWER : -CLIMB_POWER },
          () => (up ? drone.position.y >= targetY - margin : drone.position.y <= targetY + margin),
          myRun
        );
        await brake(myRun);
        break;
      }
      case 'drone_turn': {
        const angle = THREE.MathUtils.degToRad(Number(block.getFieldValue('ANGLE')));
        const right = block.getFieldValue('DIR') === 'RIGHT';
        const startYaw = state.yaw;
        await runTask(
          { ...ZERO_INPUT, yawInput: right ? TURN_POWER : -TURN_POWER },
          () => Math.abs(state.yaw - startYaw) >= angle,
          myRun
        );
        break;
      }
      case 'drone_wait': {
        const sec = Number(block.getFieldValue('SEC'));
        await runTask(ZERO_INPUT, (t) => t.elapsed >= sec, myRun);
        break;
      }
      case 'drone_repeat': {
        const times = Number(block.getFieldValue('TIMES'));
        const body = block.getInputTargetBlock('DO');
        for (let i = 0; i < times && running && myRun === runId; i++) {
          await execSequence(body, myRun);
        }
        break;
      }
      default:
        break;
    }
  }

  function stopProgram(message) {
    runId += 1;
    running = false;
    finishTask();
    state.programInput = null;
    workspace.highlightBlock(null);
    if (message) updateMissionText(message);
  }

  async function runProgram() {
    stopProgram();
    resetDrone();
    for (const ring of rings) {
      ring.cleared = false;
      ring.mesh.material = ringMaterials.pending;
    }
    landed = false;

    const startBlock = workspace.getTopBlocks(true).find((b) => b.type === 'drone_start');
    if (!startBlock || !startBlock.getNextBlock()) {
      updateMissionText('"시작하면" 블록 아래에 명령 블록을 이어 붙인 뒤 실행하세요');
      return;
    }

    running = true;
    runId += 1;
    const myRun = runId;
    updateMissionText('프로그램 실행 중…');
    await execSequence(startBlock.getNextBlock(), myRun);

    if (myRun === runId) {
      running = false;
      state.programInput = null;
      workspace.highlightBlock(null);
      if (!allCleared()) {
        updateMissionText('프로그램이 끝났어요 — 블록을 고쳐서 다시 실행해보세요');
      }
    }
  }

  // ---- 미션 판정 ----
  let landed = false;
  const prevPos = drone.position.clone();
  const allCleared = () => rings.every((r) => r.cleared);

  function courseStatus() {
    const done = rings.filter((r) => r.cleared).length;
    return `링 ${done}/${rings.length} 통과`;
  }

  function updateMissionText(desc) {
    setMissionText(`코딩 비행 · ${courseStatus()}`, desc);
  }
  updateMissionText('블록을 조립해 링을 통과하고 착륙장(H)에 내려보세요');

  function checkCourse() {
    for (const ring of rings) {
      if (ring.cleared) continue;
      const prevDepth = prevPos.clone().sub(ring.center).dot(ring.normal);
      const curDepth = drone.position.clone().sub(ring.center).dot(ring.normal);
      if (prevDepth < 0 && curDepth >= 0) {
        const radial = drone.position.clone().sub(ring.center).addScaledVector(ring.normal, -curDepth);
        if (radial.length() <= RING_RADIUS) {
          ring.cleared = true;
          ring.mesh.material = ringMaterials.cleared;
          updateMissionText(running ? '프로그램 실행 중…' : '좋아요! 계속 진행하세요');
        }
      }
    }

    if (!landed && allCleared()) {
      const horiz = Math.hypot(drone.position.x - PAD_CENTER.x, drone.position.z - PAD_CENTER.z);
      if (horiz <= PAD_RADIUS && drone.position.y <= DRONE_RADIUS + 0.6) {
        landed = true;
        setMissionText('코딩 비행 완료', '프로그램만으로 코스를 통과하고 착륙했습니다!');
      }
    }
    prevPos.copy(drone.position);
  }

  // ---- 버튼 ----
  ui.btnRun.addEventListener('click', () => { runProgram(); });
  ui.btnStop.addEventListener('click', () => stopProgram('프로그램을 멈췄습니다'));
  ui.btnResetDrone.addEventListener('click', () => {
    stopProgram();
    resetDrone();
    for (const ring of rings) {
      ring.cleared = false;
      ring.mesh.material = ringMaterials.pending;
    }
    landed = false;
    updateMissionText('처음 위치로 돌아왔습니다');
  });

  function update(dt) {
    if (running) {
      if (task) {
        task.elapsed += dt;
        state.programInput = task.inputs;
        if (task.isDone(task, dt)) finishTask();
      } else {
        // 블록 사이의 짧은 공백에 직전 명령의 입력이 남아 더 날아가지 않도록
        state.programInput = ZERO_INPUT;
      }
    }
    checkCourse();
  }

  return { update, resizeWorkspace };
}
