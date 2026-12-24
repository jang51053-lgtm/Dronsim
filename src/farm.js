import * as THREE from 'three';
import { buildFarmMap, CELL, YARD_PAD } from './farmMap.js';
import { createSprayer } from './farmProps.js';

// 농사 드론 모드: 밭 고르기 → 몇 줄로 날지 어림하기 → 뿌리기 → 결과.
// 밭을 0.5m 칸으로 나눠 칸마다 받은 비료의 양과 겹친 횟수를 기록한다.

const SWATH = 4;            // 한 번에 뿌려지는 폭(m)
const FULL_DOSE_TIME = 0.4; // 한 칸이 충분히 받는 데 걸리는 시간(초). 최고 속도로 지나가도 채워진다
const FIELD_SPEED = 8;      // 밭 위에서의 최고 속도(m/s)
const TRAVEL_SPEED = 16;    // 이동할 때의 최고 속도
const GOOD_LOW = 1.5;       // 알맞은 높이(착륙했을 때가 0m)
const GOOD_HIGH = 3.5;
const TOO_HIGH = 6.5;       // 이보다 높으면 전혀 닿지 않는다
const TANK_SECONDS = 48;    // 물통 하나로 뿌릴 수 있는 시간
const COVERED = 0.8;        // 이만큼 받으면 채운 칸으로 센다
const OVERLAP_GAP = 1.2;    // 다 채운 칸을 이 시간(초) 뒤에 또 지나가면 겹친 것으로 센다
const CLEAR_RATE = 0.9;     // 이때부터 '마치기'를 누를 수 있다
const FULL_RATE = 0.97;     // 이만큼 채우면 마당에 내려앉는 것으로도 끝난다
const ZERO_INPUT = { throttle: 0, yawInput: 0, pitchInput: 0, rollInput: 0 };

const QUIZ = {
  square: {
    ask: '가로가 24m인 논이에요. 드론은 한 번 지나갈 때 4m 폭으로 뿌려요. 몇 줄로 날면 될까요?',
    choices: [4, 6, 8], answer: 6,
    why: '24 ÷ 4 = 6. 깃발 하나가 한 줄의 가운데예요.',
  },
  corner: {
    ask: 'ㄱ자 밭의 가로는 32m예요. 한 줄이 4m 폭이면 몇 줄로 날면 될까요?',
    choices: [6, 8, 10], answer: 8,
    why: '32 ÷ 4 = 8. 그중 4줄은 길고 4줄은 짧아요.',
  },
  trees: {
    ask: '세로가 30m인 밭을 가로 방향으로 왔다 갔다 해요. 한 줄이 4m 폭이면 몇 줄이 필요할까요?',
    choices: [6, 7, 8], answer: 8,
    why: '30 ÷ 4 = 7 나머지 2. 남은 2m도 뿌려야 하니까 8줄이에요.',
  },
};

const SAVE_KEY = 'dronsim.farm';
function loadStars() {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
  } catch {
    return {};
  }
}

const MAP_COLORS = {
  dry: [201, 185, 104], thin: [156, 190, 88], fed: [63, 165, 53], over: [40, 112, 190],
};

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// 물방울: 노즐에서 나와 아래로 퍼지며 떨어진다
function createSpray(scene) {
  const COUNT = 260;
  const position = new Float32Array(COUNT * 3).fill(-50);
  const velocity = new Float32Array(COUNT * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.5, 'rgba(225,244,255,0.7)');
  glow.addColorStop(1, 'rgba(225,244,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 32, 32);
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    map: new THREE.CanvasTexture(canvas), size: 0.19, transparent: true, opacity: 0.85, depthWrite: false,
  }));
  points.frustumCulled = false;
  scene.add(points);
  let next = 0;
  let pending = 0;
  return {
    update(dt, on, origin, yaw, width, drift) {
      for (let i = 0; i < COUNT; i++) {
        if (position[i * 3 + 1] < 0) continue;
        velocity[i * 3 + 1] -= 7 * dt;
        for (let k = 0; k < 3; k++) position[i * 3 + k] += velocity[i * 3 + k] * dt;
        if (position[i * 3 + 1] < 0.35) position[i * 3 + 1] = -50;
      }
      pending = on ? Math.min(12, pending + 300 * dt) : 0;
      const fall = Math.max(0.25, Math.min(0.9, (origin.y - 0.5) / 5));
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      for (; pending >= 1; pending -= 1) {
        const side = (Math.floor(Math.random() * 4) - 1.5) / 1.5; // 노즐 네 개
        const lateral = side * (width / 2 - 1.15) / fall + (Math.random() - 0.5) * 0.8;
        const i = next * 3;
        next = (next + 1) % COUNT;
        position[i] = origin.x + cos * side * 1.15 - sin * 0.35;
        position[i + 1] = origin.y - 0.55;
        position[i + 2] = origin.z - sin * side * 1.15 - cos * 0.35;
        velocity[i] = cos * lateral + drift.x * 0.35;
        velocity[i + 1] = -3.4 - Math.random() * 1.2;
        velocity[i + 2] = -sin * lateral + drift.z * 0.35;
      }
      geometry.attributes.position.needsUpdate = true;
    },
  };
}

// 드론 아래에 뿌려질 자리와, 줄을 맞출 앞뒤 안내선을 그린다
function createGuide(scene) {
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
  const faint = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65, depthWrite: false });
  const strip = (w, d, mat, x, z) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
    mesh.position.set(x, 0, z);
    group.add(mesh);
  };
  const half = SWATH / 2;
  for (const s of [-1, 1]) {
    strip(0.12, SWATH, material, s * half, 0);
    strip(SWATH, 0.12, material, 0, s * half);
    for (const z of [-1, 1]) strip(0.1, 14, faint, s * half, z * (half + 7));
  }
  group.position.y = 0.88; // 작물 바로 위
  group.visible = false;
  scene.add(group);
  return { group, material };
}

export async function createFarmMode({
  scene, camera, cameraOffset, drone, droneVisual, state, collisionBoxes, assetUrl, setMissionText, DRONE_RADIUS,
}) {
  document.body.classList.add('farm-mode');
  const $ = (id) => document.getElementById(id);
  const missionPanel = $('missionPanel');
  const panel = $('farmPanel');
  const btnSpray = $('btnFire');
  const btnDone = $('btnFarmDone');
  const mapCanvas = $('farmMap');
  const mapCtx = mapCanvas.getContext('2d');
  const hud = {
    tank: $('tankFill'), tankValue: $('tankValue'), cover: $('coverFill'), coverValue: $('coverValue'),
    height: $('heightValue'),
  };

  const map = await buildFarmMap({ scene, assetUrl, collisionBoxes });
  droneVisual.add(createSprayer());
  const spray = createSpray(scene);
  const guide = createGuide(scene);
  const beacon = new THREE.Mesh(
    new THREE.ConeGeometry(1.1, 2.4, 4).rotateX(Math.PI),
    new THREE.MeshStandardMaterial({ color: 0xff8a1f, emissive: 0xff6a00, emissiveIntensity: 0.5 })
  );
  beacon.visible = false;
  scene.add(beacon);

  // 최고 속도와 시점은 이 모드에만 맞춘다: 낮고 느리게, 위에서 줄이 잘 보이게
  state.limits = { maxSpeed: TRAVEL_SPEED, vertSpeed: 4.5, yawSpeed: 1.7 };
  state.returnsHome = true;
  cameraOffset.set(0, 9, -13);

  const stars = loadStars();
  let run = null; // 지금 뿌리고 있는 밭의 기록
  let spraying = false;
  let tank = 100;
  let time = 0;
  let wasPressed = false;
  let mapTimer = 0;
  let notice = null;

  function setSpraying(on) {
    spraying = on;
    btnSpray.textContent = on ? '끄기' : '뿌리기';
    btnSpray.setAttribute('aria-pressed', String(on));
  }
  btnSpray.hidden = false;
  setSpraying(false);
  const toggle = () => {
    if (!run) return;
    if (!spraying && tank <= 0) return;
    setSpraying(!spraying);
    $('hint').hidden = true; // 조작을 익혔으니 밭을 가리지 않게 치운다
  };
  btnSpray.addEventListener('pointerdown', toggle);

  function placeAtYard() {
    drone.position.set(YARD_PAD.x, DRONE_RADIUS, YARD_PAD.z);
    state.velocity.set(0, 0, 0);
    state.yaw = 0;
    camera.position.set(YARD_PAD.x, DRONE_RADIUS + cameraOffset.y, YARD_PAD.z + cameraOffset.z);
  }
  placeAtYard();

  // ---- 조종기 화면의 밭 지도 ----
  const cellCanvas = document.createElement('canvas');
  function paintCells() {
    const { field, dose, over } = run;
    const { cols, rows, active } = field;
    cellCanvas.width = cols;
    cellCanvas.height = rows;
    const ctx = cellCanvas.getContext('2d');
    const image = ctx.createImageData(cols, rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = r * cols + c;
        if (!active[cell]) continue;
        const color = over[cell] ? MAP_COLORS.over
          : dose[cell] >= COVERED ? MAP_COLORS.fed
            : dose[cell] > 0.05 ? MAP_COLORS.thin : MAP_COLORS.dry;
        // 화면처럼 앞쪽(+Z)이 위, 오른쪽(-X)이 오른쪽에 오게 뒤집는다
        const p = ((rows - 1 - r) * cols + (cols - 1 - c)) * 4;
        image.data.set(color, p);
        image.data[p + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  function drawMap(ctx, w, h, withDrone) {
    const { field } = run;
    paintCells();
    ctx.fillStyle = '#23402a';
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min((w - 16) / field.cols, (h - 16) / field.rows);
    const left = (w - field.cols * scale) / 2;
    const top = (h - field.rows * scale) / 2;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(cellCanvas, left, top, field.cols * scale, field.rows * scale);
    const px = (x) => left + ((field.maxX - x) / CELL) * scale;
    const py = (z) => top + ((field.maxZ - z) / CELL) * scale;
    for (const o of field.obstacles) {
      ctx.fillStyle = o.kind === 'tree' ? '#17662b' : '#f2c230';
      ctx.beginPath();
      ctx.arc(px(o.x), py(o.z), ((o.kind === 'tree' ? 2.4 : 0.9) / CELL) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!withDrone) return;
    ctx.save();
    ctx.translate(
      THREE.MathUtils.clamp(px(drone.position.x), 9, w - 9),
      THREE.MathUtils.clamp(py(drone.position.z), 9, h - 9)
    );
    ctx.rotate(-state.yaw);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#c62828';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  // ---- 가운데 안내 창 ----
  function openPanel(...content) {
    state.programInput = ZERO_INPUT; // 창이 열린 동안에는 드론이 제자리에 머문다
    missionPanel.hidden = true;
    panel.replaceChildren(...content);
    panel.hidden = false;
  }
  function closePanel() {
    panel.hidden = true;
    missionPanel.hidden = false;
    state.programInput = null;
  }
  const starRow = (count) => {
    const row = el('span', { className: 'farm-stars' });
    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', `별 3개 중 ${count}개`);
    for (let i = 0; i < 3; i++) row.append(el('i', { className: i < count ? 'on' : '', textContent: '★' }));
    return row;
  };

  function showFields() {
    run = null;
    btnDone.hidden = true;
    beacon.visible = false;
    const list = el('div', { className: 'farm-fields' });
    map.fields.forEach((field, i) => {
      const btn = el('button', { type: 'button' },
        el('strong', { textContent: `${i + 1}. ${field.name}` }), starRow(stars[field.id] || 0));
      btn.addEventListener('click', () => showQuiz(field));
      list.append(btn);
    });
    openPanel(el('h2', { textContent: '어느 밭에 비료를 줄까요?' }), list);
  }

  function showQuiz(field) {
    const quiz = QUIZ[field.id];
    const reply = el('p', { className: 'farm-reply' });
    reply.setAttribute('role', 'status');
    const start = el('button', { type: 'button', className: 'farm-main', textContent: '출발하기', hidden: true });
    start.addEventListener('click', () => startField(field));
    const choices = el('div', { className: 'farm-choices' });
    const buttons = quiz.choices.map((n) => {
      const btn = el('button', { type: 'button', textContent: `${n}줄` });
      btn.addEventListener('click', () => {
        buttons.forEach((b) => { b.disabled = true; });
        buttons[quiz.choices.indexOf(quiz.answer)].classList.add('right');
        if (n !== quiz.answer) btn.classList.add('wrong');
        reply.textContent = `${n === quiz.answer ? '맞아요!' : '아쉬워요.'} ${quiz.why}`;
        start.hidden = false;
      });
      return btn;
    });
    choices.append(...buttons);
    openPanel(el('h2', { textContent: field.name }), el('p', { textContent: quiz.ask }), choices, reply, start);
  }

  function startField(field) {
    const size = field.cols * field.rows;
    field.reset();
    run = {
      field,
      dose: new Float32Array(size),
      last: new Float32Array(size),
      over: new Uint8Array(size),
      covered: 0, overlapped: 0, sprayedDistance: 0, leftYard: false,
    };
    tank = 100;
    state.battery = 100;
    setSpraying(false);
    placeAtYard();
    beacon.position.set(field.id === 'corner' ? 40 : (field.minX + field.maxX) / 2, 7, field.minZ + 2);
    beacon.visible = true;
    btnDone.hidden = true;
    notice = null;
    closePanel();
  }

  function finish() {
    const { field } = run;
    setSpraying(false);
    const cover = run.covered / field.activeCount;
    const overlap = run.overlapped / field.activeCount;
    const shortest = (field.activeCount * CELL * CELL) / SWATH;
    const goals = [
      [cover >= CLEAR_RATE, '밭을 90% 이상 채우기'],
      [cover >= FULL_RATE, '빈 곳 없이 97% 이상 채우기'],
      [overlap <= 0.15, '겹친 곳을 15% 아래로 줄이기'],
    ];
    const count = goals.filter(([ok]) => ok).length;
    stars[field.id] = Math.max(stars[field.id] || 0, count);
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(stars));
    } catch {
      // 저장이 막힌 환경에서는 이번 세션에만 남긴다
    }

    const picture = el('canvas', { width: 260, height: 220 });
    picture.setAttribute('role', 'img');
    picture.setAttribute('aria-label', '비료를 뿌린 밭 지도');
    drawMap(picture.getContext('2d'), 260, 220, false);
    const legend = el('p', { className: 'farm-legend' });
    for (const [key, label] of [['fed', '채운 곳'], ['over', '겹친 곳'], ['dry', '빈 곳']]) {
      const dot = el('i');
      dot.style.background = `rgb(${MAP_COLORS[key].join(',')})`;
      legend.append(el('span', {}, dot, label));
    }
    const facts = el('dl', { className: 'farm-facts' });
    for (const [name, value] of [
      ['채운 넓이', `${Math.floor(cover * 100)}%`],
      ['겹친 넓이', `${Math.round(overlap * 100)}%`],
      ['뿌리며 난 거리', `${Math.round(run.sprayedDistance)}m`],
      ['가장 짧은 길', `${Math.round(shortest)}m`],
    ]) facts.append(el('dt', { textContent: name }), el('dd', { textContent: value }));
    const goalList = el('ul', { className: 'farm-goals' });
    for (const [ok, text] of goals) goalList.append(el('li', { className: ok ? 'on' : '', textContent: text }));

    const actions = el('div', { className: 'farm-actions' });
    const nextField = map.fields[map.fields.indexOf(field) + 1];
    const add = (text, action, main) => {
      const btn = el('button', { type: 'button', textContent: text, className: main ? 'farm-main' : '' });
      btn.addEventListener('click', action);
      actions.append(btn);
    };
    add('밭 고르기', showFields);
    add('다시 뿌리기', () => startField(field), !nextField);
    if (nextField) add('다음 밭으로', () => showQuiz(nextField), true);

    openPanel(
      el('h2', {}, `${field.name} 완료 `, starRow(count)),
      el('div', { className: 'farm-result' }, el('div', {}, picture, legend), el('div', {}, facts, goalList)),
      actions
    );
    run = null;
    btnDone.hidden = true;
  }
  btnDone.addEventListener('click', () => { if (run) finish(); });

  // ---- 뿌리기 ----
  function applySpray(dt, height, width) {
    const { field, dose, last, over } = run;
    const strength = THREE.MathUtils.clamp((TOO_HIGH - height) / (TOO_HIGH - GOOD_HIGH), 0, 1);
    if (strength <= 0) return;
    const { x, z } = drone.position;
    const sin = Math.sin(state.yaw);
    const cos = Math.cos(state.yaw);
    const reach = SWATH * 0.71;
    const c0 = Math.max(0, Math.floor((x - reach - field.minX) / CELL));
    const c1 = Math.min(field.cols - 1, Math.floor((x + reach - field.minX) / CELL));
    const r0 = Math.max(0, Math.floor((z - reach - field.minZ) / CELL));
    const r1 = Math.min(field.rows - 1, Math.floor((z + reach - field.minZ) / CELL));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * field.cols + c;
        if (!field.active[cell]) continue;
        const dx = field.minX + (c + 0.5) * CELL - x;
        const dz = field.minZ + (r + 0.5) * CELL - z;
        if (Math.abs(dx * sin + dz * cos) > SWATH / 2 || Math.abs(dx * cos - dz * sin) > width / 2) continue;
        if (dose[cell] >= 1) {
          if (!over[cell] && time - last[cell] > OVERLAP_GAP) {
            over[cell] = 1;
            run.overlapped += 1;
          }
        } else {
          const before = dose[cell];
          dose[cell] = Math.min(1, before + (dt * strength) / FULL_DOSE_TIME);
          if (before < COVERED && dose[cell] >= COVERED) run.covered += 1;
          field.feedCell(cell, dose[cell]);
        }
        last[cell] = time;
      }
    }
  }

  let shownTitle = '';
  let shownText = '';
  function say(title, text) {
    if (title === shownTitle && text === shownText) return;
    shownTitle = title;
    shownText = text;
    setMissionText(title, text);
  }

  function update(dt) {
    time += dt;
    const { x, z } = drone.position;
    const height = Math.max(0, drone.position.y - DRONE_RADIUS);
    const nearGround = 1 - THREE.MathUtils.smoothstep(height, 1, 6);
    map.update(dt, drone.position, height > 0.05 ? nearGround : 0);

    // 키보드 F와 컨트롤러 버튼은 누르는 순간에만 켜고 끈다
    const pressed = !!(state.keys['KeyF'] || (state.pad && state.pad.fire));
    if (pressed && !wasPressed) toggle();
    wasPressed = pressed;

    const width = SWATH * THREE.MathUtils.clamp(height / GOOD_LOW, 0.4, 1); // 너무 낮으면 좁게 뿌려진다
    spray.update(dt, spraying, drone.position, state.yaw, width, state.velocity);
    if (!run) {
      guide.group.visible = false;
      return;
    }
    const { field } = run;

    const over = (margin) => x > field.minX - margin && x < field.maxX + margin
      && z > field.minZ - margin && z < field.maxZ + margin;
    const inField = over(0);
    state.limits.maxSpeed = spraying || (over(5) && height < 9) ? FIELD_SPEED : TRAVEL_SPEED;

    if (spraying) {
      applySpray(dt, height, width);
      run.sprayedDistance += Math.hypot(state.velocity.x, state.velocity.z) * dt;
      tank = Math.max(0, tank - (100 / TANK_SECONDS) * dt);
      if (tank <= 0) setSpraying(false);
    }

    // ---- 마당: 물·비료와 배터리 채우기 ----
    const onPad = Math.hypot(x - YARD_PAD.x, z - YARD_PAD.z) < YARD_PAD.radius && height < 0.6;
    const cover = run.covered / field.activeCount;
    if (!onPad) run.leftYard = true;
    if (onPad) {
      if (spraying) setSpraying(false);
      tank = Math.min(100, tank + 25 * dt);
      state.battery = Math.min(100, state.battery + 18 * dt);
      if (run.leftYard && cover >= FULL_RATE) {
        finish();
        return;
      }
    }
    if (state.battery <= 0) {
      placeAtYard();
      setSpraying(false);
      state.battery = 40;
      notice = { text: '배터리가 떨어져 마당으로 돌아왔어요. 충전하고 다시 출발해요', until: time + 5 };
    }

    // ---- 화면 표시 ----
    guide.group.visible = height > 0.3 && over(5);
    guide.group.position.x = x;
    guide.group.position.z = z;
    guide.group.rotation.y = state.yaw;
    guide.group.scale.x = width / SWATH;
    guide.material.color.set(height > GOOD_HIGH ? 0xff7043 : spraying ? 0x8fe3ff : 0xffffff);
    beacon.visible = !inField && cover < 0.05;
    beacon.rotation.y += dt * 1.5;
    beacon.position.y = 7 + Math.sin(time * 2.2) * 0.4;

    hud.tank.style.width = `${tank}%`;
    hud.tankValue.textContent = `${Math.round(tank)}%`;
    hud.cover.style.width = `${cover * 100}%`;
    hud.coverValue.textContent = `${Math.floor(cover * 100)}%`;
    const heightState = height > GOOD_HIGH ? '너무 높아요' : height < GOOD_LOW ? '낮아요' : '알맞아요';
    hud.height.textContent = `${height.toFixed(1)}m ${heightState}`;
    hud.height.classList.toggle('good', height >= GOOD_LOW && height <= GOOD_HIGH);
    btnDone.hidden = cover < CLEAR_RATE;

    mapTimer -= dt;
    if (mapTimer <= 0) {
      mapTimer = 0.12;
      const w = Math.round(mapCanvas.clientWidth * 2);
      const h = Math.round(mapCanvas.clientHeight * 2);
      if (w > 0 && h > 0) {
        if (mapCanvas.width !== w || mapCanvas.height !== h) {
          mapCanvas.width = w;
          mapCanvas.height = h;
        }
        drawMap(mapCtx, w, h, true);
      }
    }

    const title = field.name;
    if (notice && time < notice.until) say(title, notice.text);
    else if (onPad && (tank < 99 || state.battery < 99)) say(title, '물통과 배터리를 채우는 중이에요');
    else if (tank <= 0) say(title, '물통이 비었어요. 마당의 물방울 표시에 내려앉으세요');
    else if (state.battery < 20) say(title, '배터리가 부족해요. 마당에 내려앉아 충전하세요');
    else if (cover >= FULL_RATE) say(title, '다 채웠어요! 마치기를 누르거나 마당에 내려앉으세요');
    else if (cover >= CLEAR_RATE) say(title, '거의 다 채웠어요! 남은 빈 곳은 조종기 지도에서 찾아보세요');
    else if (!inField && cover < 0.05) say(title, '주황색 화살표가 있는 밭으로 날아가세요');
    else if (inField && height > GOOD_HIGH) say(title, '너무 높아요. 3m 아래로 내려가세요');
    else if (inField && !spraying) say(title, "'뿌리기'를 켜고 줄을 맞춰 날아가세요");
    else say(title, '빈 곳 없이, 겹치지 않게 뿌리세요');
  }

  showFields();
  return { update };
}
