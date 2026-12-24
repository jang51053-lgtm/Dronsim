import { el } from './dom.js';
import { createShowStage } from './showStage.js';
import {
  COLORS, COLS, DRONES, GAP, MAX_SCENES, ROWS, SAFE_DISTANCE, SAFE_SPEED, TEMPLATES, WAIT_ROWS,
  ease, patternDots, planShow,
} from './showPlan.js';

// 드론 쇼 모드: 고르기 → 그리기·장면 잇기·안전 점검(한 화면) → 밤하늘 공연.

const SAVE_KEY = 'dronsim.shows';
const WORKS = 3;
function loadSave() {
  try {
    const data = JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
    return { done: data.done || {}, works: data.works || [] };
  } catch {
    return { done: {}, works: [] };
  }
}

const sceneOf = (id, hold = 4) => ({ dots: id ? patternDots(id) : {}, hold });
const MISSING = ['3,11', '14,11', '2,8', '13,6', '6,4'];

const MISSIONS = [
  {
    id: 'dots', title: '좌표로 그림 채우기', note: '드론 한 대가 점 하나',
    text: '하트에서 드론 5대가 빠졌어요. 좌표를 보고 빈자리에 점을 찍으세요. (가로, 세로) 순서예요.',
    make() {
      const scene = sceneOf('heart', 5);
      for (const key of MISSING) delete scene.dots[key];
      return { scenes: [scene], moves: [] };
    },
    // 공연을 시작할 수 없으면 까닭을 돌려준다
    check(show) {
      const goal = Object.keys(patternDots('heart'));
      const dots = Object.keys(show.scenes[0].dots);
      const left = goal.filter((k) => !dots.includes(k)).length;
      if (left) return `아직 ${left}자리가 비었어요. 오른쪽 좌표를 다시 보세요.`;
      if (dots.length > goal.length) return '하트에 없는 점이 있어요. 한 번 더 누르면 지워져요.';
      return '';
    },
  },
  {
    id: 'speed', title: '알맞은 시간 정하기', note: '거리 ÷ 시간 = 빠르기',
    text: '하트가 별로 바뀌는 시간이 1초뿐이라 드론이 너무 빨라요. 안전한 빠르기가 되도록 시간을 늘려 보세요.',
    make: () => ({ scenes: [sceneOf('heart'), sceneOf('star')], moves: [{ time: 1, match: 'near' }] }),
    open: { move: 0 },
  },
  {
    id: 'cross', title: '부딪힘 없애기', note: '자리를 나누는 방법',
    text: '번호 순서대로 자리를 정했더니 드론 길이 서로 엇갈려요. 장면 사이마다 자리 정하는 방법을 바꿔 보세요.',
    make: () => ({
      scenes: [sceneOf('heart'), sceneOf('star'), sceneOf('smile')],
      moves: [{ time: 5, match: 'order' }, { time: 5, match: 'order' }],
    }),
    open: { move: 0 },
  },
];
const newWork = () => ({ scenes: [sceneOf(null)], moves: [] });

export function startShow({ assetUrl }) {
  document.body.classList.add('show-mode');
  const app = document.getElementById('showApp');
  app.hidden = false;
  const save = loadSave();
  const store = () => {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch {
      // 저장이 막힌 환경에서는 이번 세션에만 남긴다
    }
  };

  let show = null;       // 지금 고치는 쇼 { scenes: [{dots, hold}], moves: [{time, match}] }
  let mission = null;    // 과제 중이면 그 과제
  let workIndex = -1;    // 내 작품이면 몇 번째인지
  let plan = null;
  let view = { scene: 0 }; // { scene: n } 또는 { move: n }
  let brush = 'r';
  let message = '';
  let past = [];         // 되돌리기용: 바꾸기 전의 쇼
  const remember = () => {
    past.push(structuredClone(show));
    if (past.length > 30) past.shift();
  };

  const button = (text, onClick, className = '') => {
    const node = el('button', { type: 'button', textContent: text, className });
    node.addEventListener('click', onClick);
    return node;
  };

  // ================= 고르기 화면 =================
  const home = el('section', { className: 'show-home' });
  function showHome() {
    stage.stop();
    stopPreview();
    show = null;
    const missionList = el('div', { className: 'show-missions' });
    MISSIONS.forEach((m, i) => {
      const card = button('', () => openMission(m));
      card.append(
        el('small', { textContent: save.done[m.id] ? '해냈어요 ★' : `과제 ${i + 1}` }),
        el('strong', { textContent: m.title }), el('span', { textContent: m.note })
      );
      card.classList.toggle('done', !!save.done[m.id]);
      missionList.append(card);
    });
    const works = el('div', { className: 'show-missions' });
    for (let i = 0; i < WORKS; i++) {
      const work = save.works[i];
      const card = button('', () => openWork(i));
      const thumb = el('canvas', { width: 128, height: 96 });
      drawThumb(thumb, work ? work.scenes[0] : null);
      card.append(thumb, el('strong', { textContent: `작품 ${i + 1}` }),
        el('span', { textContent: work ? `장면 ${work.scenes.length}개` : '새로 만들기' }));
      works.append(card);
    }
    home.replaceChildren(
      el('h2', { textContent: '드론 쇼' }),
      el('p', { textContent: '드론 48대로 밤하늘에 그림을 그려요. 과제로 원리를 배우고, 나만의 쇼를 만들어 공연하세요.' }),
      missionList, el('h3', { textContent: '나만의 쇼' }), works
    );
    setScreen('home');
  }
  function openMission(m) {
    mission = m;
    workIndex = -1;
    show = m.make();
    openEditor(m.open || { scene: 0 });
  }
  function openWork(i) {
    mission = null;
    workIndex = i;
    show = save.works[i] ? structuredClone(save.works[i]) : newWork();
    openEditor({ scene: 0 });
  }

  // ================= 편집 화면 =================
  const title = el('h2');
  const guideText = el('p', { className: 'show-guide' });
  const btnPlay = button('공연 시작', tryPlay, 'show-main-btn');
  const board = el('canvas', { className: 'show-board', tabIndex: 0 });
  board.setAttribute('role', 'img');
  const side = el('aside', { className: 'show-side' });
  const line = el('div', { className: 'show-line' });
  const notice = el('p', { className: 'show-notice' });
  notice.setAttribute('role', 'status');
  const editor = el('section', { className: 'show-editor' },
    el('header', {}, button('목록으로', () => showHome()), el('div', { className: 'show-title' }, title, guideText), btnPlay),
    notice, el('div', { className: 'show-work' }, el('div', { className: 'show-board-box' }, board), side), line);

  function openEditor(nextView) {
    stage.stop();
    past = [];
    title.textContent = mission ? mission.title : `작품 ${workIndex + 1}`;
    guideText.textContent = mission ? mission.text : '점을 찍어 그림을 만들고, 장면을 이어 보세요.';
    message = '';
    setScreen('edit');
    setView(nextView);
  }
  function setView(next) {
    view = next;
    refresh();
  }

  // 바뀔 때마다 시간표를 다시 짜고 화면을 새로 그린다
  function refresh() {
    plan = planShow(show);
    const started = show.scenes.length > 1 || Object.keys(show.scenes[0].dots).length > 0;
    if (workIndex >= 0 && (started || save.works[workIndex])) {
      save.works[workIndex] = structuredClone(show);
      store();
    }
    notice.textContent = message;
    notice.hidden = !message;
    drawSide();
    drawLine();
    if (view.move === undefined) stopPreview();
    else startPreview();
    drawBoard();
  }

  const stepper = (label, value, unit, min, max, change) => {
    const minus = button('−', () => change(value - 1));
    const plus = button('+', () => change(value + 1));
    minus.disabled = value <= min;
    plus.disabled = value >= max;
    minus.setAttribute('aria-label', `${label} 줄이기`);
    plus.setAttribute('aria-label', `${label} 늘리기`);
    return el('div', { className: 'show-stepper' }, el('span', { textContent: label }), minus,
      el('output', { textContent: `${value}${unit}` }), plus);
  };

  function drawSide() {
    if (view.move !== undefined) {
      drawMoveSide();
      return;
    }
    const scene = show.scenes[view.scene];
    const count = Object.keys(scene.dots).length;
    const palette = el('div', { className: 'show-palette', role: 'group' });
    palette.setAttribute('aria-label', '불빛 색');
    for (const [key, c] of Object.entries(COLORS)) {
      const b = button('', () => { brush = key; drawSide(); });
      b.style.setProperty('--dot', c.hex);
      b.setAttribute('aria-label', c.name);
      b.setAttribute('aria-pressed', String(brush === key));
      palette.append(b);
    }
    const eraser = button('지우개', () => { brush = null; drawSide(); }, 'show-eraser');
    eraser.setAttribute('aria-pressed', String(brush === null));
    palette.append(eraser);

    const parts = [el('h3', { textContent: `장면 ${view.scene + 1}` }),
      el('p', { className: 'show-count' }, '드론 ', el('b', { textContent: count }), ` / ${DRONES}대`), palette];
    if (mission?.id === 'dots') {
      const list = el('ul', { className: 'show-coords' });
      for (const key of MISSING) {
        list.append(el('li', { textContent: `(${key.replace(',', ', ')})`, className: scene.dots[key] ? 'on' : '' }));
      }
      parts.push(el('p', { textContent: '빠진 자리' }), list);
    } else {
      const templates = el('div', { className: 'show-templates' });
      for (const t of TEMPLATES) {
        templates.append(button(t.name, () => { remember(); scene.dots = patternDots(t.id); message = ''; refresh(); }));
      }
      parts.push(el('p', { textContent: '본보기 그림' }), templates,
        button('모두 지우기', () => { remember(); scene.dots = {}; message = ''; refresh(); }));
    }
    const undo = button('되돌리기', () => {
      show = past.pop();
      message = '';
      setView({ scene: Math.min(view.scene, show.scenes.length - 1) });
    });
    undo.disabled = past.length === 0;
    parts.push(undo, stepper('머무는 시간', scene.hold, '초', 2, 10, (v) => { scene.hold = v; refresh(); }));
    if (!mission && show.scenes.length > 1) {
      parts.push(button('이 장면 빼기', () => {
        remember();
        show.scenes.splice(view.scene, 1);
        show.moves.splice(Math.max(0, view.scene - 1), 1);
        setView({ scene: Math.max(0, view.scene - 1) });
      }));
    }
    side.replaceChildren(...parts);
  }

  function drawMoveSide() {
    const move = show.moves[view.move];
    const { report } = plan.moves[view.move];
    const choose = (match, text, note) => {
      const b = button('', () => { move.match = match; message = ''; refresh(); });
      b.append(el('strong', { textContent: text }), el('span', { textContent: note }));
      b.setAttribute('aria-pressed', String(move.match === match));
      return b;
    };
    const far = Math.round(report.longest * 10) / 10;
    const speed = (Math.ceil(report.speed * 10 - 1e-6) / 10).toFixed(1);
    side.replaceChildren(
      el('h3', { textContent: `장면 ${view.move + 1} → ${view.move + 2}` }),
      el('div', { className: 'show-match' },
        choose('order', '번호 순서대로', '1번 드론이 1번 점으로'),
        choose('near', '가까운 자리로', '모두의 길이 짧아지게')),
      stepper('바뀌는 시간', move.time, '초', 1, 15, (v) => { move.time = v; message = ''; refresh(); }),
      el('div', { className: `show-check ${report.conflicts ? 'bad' : 'good'}` },
        el('strong', { textContent: report.conflicts ? `부딪힐 위험 ${report.conflicts}쌍` : '부딪힐 위험 없음' }),
        el('span', { textContent: `${SAFE_DISTANCE}m보다 가까워지는 드론을 빨간색으로 보여 줘요` })),
      el('div', { className: `show-check ${report.fast.size ? 'warn' : 'good'}` },
        el('strong', { textContent: report.fast.size ? `너무 빠른 드론 ${report.fast.size}대` : '빠르기 안전' }),
        el('span', { textContent: `가장 멀리 가는 드론: ${far}m ÷ ${move.time}초 = 1초에 ${speed}m (${SAFE_SPEED}m까지 안전)` }))
    );
  }

  function drawLine() {
    const items = [];
    show.scenes.forEach((scene, i) => {
      if (i > 0) {
        const { report } = plan.moves[i - 1];
        const state = report.conflicts ? 'bad' : report.fast.size ? 'warn' : 'good';
        const text = report.conflicts ? `부딪힘 ${report.conflicts}` : report.fast.size ? '너무 빠름' : '안전';
        const b = button('', () => setView({ move: i - 1 }), `show-move ${state}`);
        b.append(el('span', { textContent: `${show.moves[i - 1].time}초 →` }), el('strong', { textContent: text }));
        b.setAttribute('aria-pressed', String(view.move === i - 1));
        items.push(b);
      }
      const b = button('', () => setView({ scene: i }), 'show-scene');
      const thumb = el('canvas', { width: 128, height: 96 });
      drawThumb(thumb, scene);
      b.append(thumb, el('span', { textContent: `장면 ${i + 1}` }));
      b.setAttribute('aria-pressed', String(view.scene === i));
      items.push(b);
    });
    if (!mission && show.scenes.length < MAX_SCENES) {
      items.push(button('+ 장면', () => {
        show.scenes.push(sceneOf(null));
        show.moves.push({ time: 5, match: 'order' });
        message = '';
        setView({ scene: show.scenes.length - 1 });
      }, 'show-add'));
    }
    line.replaceChildren(...items);
    line.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function drawThumb(canvas, scene) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1430';
    ctx.fillRect(0, 0, 128, 96);
    if (!scene) {
      ctx.fillStyle = '#5a6890';
      ctx.fillRect(46, 45, 36, 6);
      ctx.fillRect(61, 30, 6, 36);
      return;
    }
    for (const [key, color] of Object.entries(scene.dots)) {
      const [c, r] = key.split(',').map(Number);
      ctx.fillStyle = COLORS[color].hex;
      ctx.beginPath();
      ctx.arc(c * 7.5, 96 - r * 7.4, 2.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---- 모눈 ----
  const bctx = board.getContext('2d');
  let cell = 20;
  let originX = 0;
  let originY = 0;
  let cursor = null; // 손가락·마우스·방향키가 가리키는 칸
  const px = (c) => originX + c * cell;
  const py = (r) => originY - r * cell;

  function drawBoard(u = 0) {
    const box = board.parentElement;
    const w = box.clientWidth;
    const h = box.clientHeight;
    if (!w || !h || !show) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (board.width !== Math.round(w * ratio) || board.height !== Math.round(h * ratio)) {
      board.width = Math.round(w * ratio);
      board.height = Math.round(h * ratio);
    }
    const moving = view.move !== undefined;
    const below = moving ? WAIT_ROWS : 0;
    cell = Math.min(w / (COLS + 1.4), h / (ROWS + below + 1.4));
    originX = (w - (COLS + 1) * cell) / 2;
    originY = h / 2 + ((ROWS + (moving ? 1 - below : 0)) * cell) / 2;
    const ctx = bctx;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#0b1430';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(150,180,255,0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= COLS; c++) { ctx.moveTo(px(c + 0.5), py(0.5)); ctx.lineTo(px(c + 0.5), py(ROWS + 0.5)); }
    for (let r = 0; r <= ROWS; r++) { ctx.moveTo(px(0.5), py(r + 0.5)); ctx.lineTo(px(COLS + 0.5), py(r + 0.5)); }
    ctx.stroke();
    ctx.font = `600 ${Math.max(10, Math.min(15, cell * 0.42))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = (text, x, y, on) => {
      ctx.fillStyle = on ? '#ffd23f' : 'rgba(200,215,255,0.7)';
      ctx.fillText(text, x, y);
    };
    if (!moving) for (let c = 1; c <= COLS; c++) label(c, px(c), py(0) + cell * 0.02, cursor?.c === c);
    for (let r = 1; r <= ROWS; r++) label(r, px(0) + cell * 0.02, py(r), !moving && cursor?.r === r);

    if (moving) drawMove(ctx, u);
    else drawDots(ctx);
    board.setAttribute('aria-label', moving
      ? `장면 ${view.move + 1}에서 ${view.move + 2}로 바뀌는 길`
      : `장면 ${view.scene + 1} 모눈, 점 ${Object.keys(show.scenes[view.scene].dots).length}개`);
  }

  function dot(ctx, x, y, color, size = 0.3) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, cell * size, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawDots(ctx) {
    // 앞 장면을 흐리게 비춰 다음 그림을 맞춰 그리게 돕는다
    const before = show.scenes[view.scene - 1];
    if (before) for (const key of Object.keys(before.dots)) {
      const [c, r] = key.split(',').map(Number);
      dot(ctx, px(c), py(r), 'rgba(170,190,240,0.2)', 0.16);
    }
    for (const [key, color] of Object.entries(show.scenes[view.scene].dots)) {
      const [c, r] = key.split(',').map(Number);
      dot(ctx, px(c), py(r), COLORS[color].hex);
    }
    if (!cursor) return;
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = 2;
    ctx.strokeRect(px(cursor.c - 0.5), py(cursor.r + 0.5), cell, cell);
    const text = `(${cursor.c}, ${cursor.r})`;
    ctx.font = '700 15px sans-serif';
    const tw = ctx.measureText(text).width + 14;
    const tx = Math.min(px(COLS + 0.5) - tw, Math.max(px(0.5), px(cursor.c) - tw / 2));
    const ty = cursor.r > ROWS - 2 ? py(cursor.r - 0.5) + 6 : py(cursor.r + 0.5) - 32;
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(tx, ty, tw, 26);
    ctx.fillStyle = '#17203f';
    ctx.fillText(text, tx + tw / 2, ty + 13.5);
  }

  function drawMove(ctx, u) {
    const { from, to, report } = plan.moves[view.move];
    const col = (p) => px(p.x / GAP + (COLS + 1) / 2);
    const row = (p) => py((p.y - 34) / GAP + 1);
    for (const pass of ['safe', 'warn']) {
      for (let i = 0; i < DRONES; i++) {
        const hot = report.bad.has(i) || report.fast.has(i);
        if ((pass === 'warn') !== hot) continue;
        ctx.strokeStyle = report.bad.has(i) ? 'rgba(255,92,92,0.6)'
          : report.fast.has(i) ? 'rgba(255,176,64,0.75)' : 'rgba(130,200,255,0.4)';
        ctx.lineWidth = hot ? 1.6 : 1.2;
        ctx.beginPath();
        ctx.moveTo(col(from[i]), row(from[i]));
        ctx.lineTo(col(to[i]), row(to[i]));
        ctx.stroke();
      }
    }
    const k = ease(u);
    const now = from.map((p, i) => ({ x: p.x + (to[i].x - p.x) * k, y: p.y + (to[i].y - p.y) * k }));
    const hit = new Set();
    if (report.conflicts) for (let i = 0; i < DRONES; i++) for (let j = 0; j < i; j++) {
      if (Math.hypot(now[i].x - now[j].x, now[i].y - now[j].y) < SAFE_DISTANCE) { hit.add(i); hit.add(j); }
    }
    now.forEach((p, i) => {
      const color = u < 0.55 ? from[i].color : to[i].color;
      if (hit.has(i)) {
        dot(ctx, col(p), row(p), 'rgba(255,40,40,0.45)', 0.62);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      dot(ctx, col(p), row(p), color ? COLORS[color].hex : '#5a6890', color ? 0.24 : 0.14);
    });
  }

  // 장면 사이를 고르면 길을 따라 움직이는 모습을 되풀이해 보여 준다
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let previewId = 0;
  function stopPreview() { previewId += 1; }
  function startPreview() {
    stopPreview();
    if (still) return;
    const id = previewId;
    const start = performance.now() + 500;
    const { time } = show.moves[view.move];
    requestAnimationFrame(function step(now) {
      if (id !== previewId) return;
      const t = Math.max(0, (now - start) / 1000) % (time + 1.6);
      drawBoard(Math.min(1, t / time));
      requestAnimationFrame(step);
    });
  }

  // ---- 점 찍기: 누른 채 끌면 이어서 칠한다 ----
  let stroke = null;
  function cellAt(e) {
    const rect = board.getBoundingClientRect();
    const c = Math.round((e.clientX - rect.left - originX) / cell);
    const r = Math.round((originY - (e.clientY - rect.top)) / cell);
    return c >= 1 && r >= 1 && c <= COLS && r <= ROWS ? { c, r } : null;
  }
  function paint(at) {
    const { dots } = show.scenes[view.scene];
    const key = `${at.c},${at.r}`;
    if (stroke === 'erase') delete dots[key];
    else if (dots[key] || Object.keys(dots).length < DRONES) dots[key] = stroke;
    else message = `드론 ${DRONES}대를 모두 썼어요. 다른 점을 지우면 옮길 수 있어요.`;
  }
  const strokeFor = (at) => {
    const now = show.scenes[view.scene].dots[`${at.c},${at.r}`];
    return brush === null || now === brush ? 'erase' : brush;
  };
  board.addEventListener('pointerdown', (e) => {
    if (view.move !== undefined) return;
    const at = cellAt(e);
    if (!at) return;
    board.setPointerCapture(e.pointerId);
    message = '';
    remember();
    stroke = strokeFor(at);
    cursor = at;
    paint(at);
    drawBoard();
  });
  board.addEventListener('pointermove', (e) => {
    if (view.move !== undefined) return;
    const at = cellAt(e);
    if (at?.c === cursor?.c && at?.r === cursor?.r) return;
    cursor = at;
    if (stroke && at) paint(at);
    drawBoard();
  });
  const endStroke = () => {
    if (!stroke) return;
    stroke = null;
    refresh();
  };
  board.addEventListener('pointerup', endStroke);
  board.addEventListener('pointercancel', endStroke);
  board.addEventListener('pointerleave', () => { if (!stroke) { cursor = null; drawBoard(); } });
  board.addEventListener('keydown', (e) => {
    if (view.move !== undefined) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!step && e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    cursor ??= { c: 8, r: 6 };
    if (step) {
      cursor = { c: Math.min(COLS, Math.max(1, cursor.c + step[0])), r: Math.min(ROWS, Math.max(1, cursor.r + step[1])) };
      drawBoard();
    } else {
      message = '';
      remember();
      stroke = strokeFor(cursor);
      paint(cursor);
      endStroke();
    }
  });
  window.addEventListener('resize', () => drawBoard());

  // ================= 공연 =================
  const overlay = el('canvas', { className: 'show-overlay' });
  const caption = el('p', { className: 'show-caption' });
  const clockText = el('p', { className: 'show-clock' });
  const progress = el('i');
  const btnPause = button('잠시 멈춤', () => {
    stage.setPlaying(!stage.isPlaying());
    btnPause.textContent = stage.isPlaying() ? '잠시 멈춤' : '이어서 보기';
  });
  const btnPrinciple = button('원리 보기', () => setPrinciple(btnPrinciple.getAttribute('aria-pressed') !== 'true'));
  const controlsBar = el('div', { className: 'show-controls' },
    btnPause, btnPrinciple, button('관객석으로', () => stage.sitInAudience()), button('그만 보기', () => openEditor(view)));
  const playing = el('section', { className: 'show-play' }, overlay, clockText, caption,
    el('div', { className: 'show-progress' }, progress), controlsBar);
  const ending = el('section', { className: 'show-ending' });

  let chosen = -1;
  function setPrinciple(on) {
    btnPrinciple.setAttribute('aria-pressed', String(on));
    playing.classList.toggle('principle', on);
    stage.setPrinciple(on);
  }

  const place = (p) => (p.r === undefined ? '출발 자리' : p.r < 1 ? '쉬는 자리' : `(${p.c}, ${p.r})`);
  function explain(seg) {
    if (chosen >= 0) {
      const from = seg.from[chosen];
      const to = seg.to[chosen];
      return seg.from === seg.to
        ? `${chosen + 1}번 드론은 ${place(from)}에 있어요.`
        : `${chosen + 1}번 드론: ${place(from)} → ${place(to)}, ${seg.duration}초 동안 가요.`;
    }
    if (seg.type === 'takeoff') return '사람이 하나씩 조종하지 않아요. 미리 정한 길을 따라 48대가 같은 시각에 떠올라요.';
    if (seg.type === 'land') return '올라온 때처럼 가까운 자리를 나눠 맡아, 부딪히지 않고 내려가요.';
    if (seg.type === 'move') return `모두 같은 시계를 보고 ${seg.duration}초 동안 다음 자리로 움직여요.`;
    return '드론 한 대가 점 하나예요. 드론을 누르면 번호와 좌표를 볼 수 있어요.';
  }
  const phaseName = (seg) => ({
    takeoff: '이륙', land: '착륙', hold: `장면 ${seg.scene + 1}`, move: `장면 ${seg.scene} → ${seg.scene + 1}`,
  }[seg.type]);

  const stage = createShowStage({
    canvas: document.getElementById('scene'), overlay, assetUrl,
    onTime(time, seg) {
      clockText.textContent = `${time.toFixed(1)}초 · ${phaseName(seg)}`;
      const text = explain(seg);
      if (caption.textContent !== text) caption.textContent = text;
      progress.style.width = `${(time / plan.total) * 100}%`;
    },
    onSelect(i) { chosen = i; },
    onEnd: finish,
  });
  let cityReady = false;
  stage.ready.then(() => { cityReady = true; }).catch((err) => {
    console.error('도시 로드 실패', err);
    cityReady = true; // 도시 없이 밤하늘에서라도 공연한다
  });

  async function tryPlay() {
    const stop = (text, next) => {
      message = text;
      setView(next);
    };
    const why = mission?.check?.(show);
    if (why) { stop(why, { scene: 0 }); return; }
    if (plan.empty >= 0) { stop(`장면 ${plan.empty + 1}에 점을 찍어 주세요.`, { scene: plan.empty }); return; }
    if (!plan.safe) {
      const k = plan.moves.findIndex((m) => !m.report.safe);
      const { report } = plan.moves[k];
      stop(report.conflicts ? '부딪힐 위험이 있어 띄울 수 없어요. 자리 정하는 방법을 바꿔 보세요.'
        : '너무 빠른 드론이 있어요. 바뀌는 시간을 늘려 보세요.', { move: k });
      return;
    }
    if (!cityReady) {
      btnPlay.disabled = true;
      btnPlay.textContent = '준비 중…';
      await stage.ready.catch(() => {});
      btnPlay.disabled = false;
      btnPlay.textContent = '공연 시작';
      if (!show) return;
    }
    perform();
  }

  function perform() {
    stopPreview();
    setPrinciple(false);
    btnPause.textContent = '잠시 멈춤';
    setScreen('play');
    stage.play(plan);
  }

  function finish() {
    if (mission) {
      save.done[mission.id] = true;
      store();
    }
    const next = mission && MISSIONS[MISSIONS.indexOf(mission) + 1];
    const facts = el('p', {
      textContent: `드론 ${DRONES}대가 ${Math.round(plan.total)}초 동안 모두 합쳐 ${(plan.travelled / 1000).toFixed(1)}km를 날았고, 한 번도 부딪히지 않았어요.`,
    });
    const actions = el('div', { className: 'show-actions' },
      button('목록으로', () => showHome()), button('고치기', () => openEditor({ scene: 0 })), button('다시 보기', perform));
    if (next) actions.append(button('다음 과제', () => openMission(next), 'show-main-btn'));
    else if (mission) {
      const free = save.works.findIndex((w) => !w);
      const slot = free >= 0 ? free : save.works.length < WORKS ? save.works.length : 0;
      actions.append(button('나만의 쇼 만들기', () => openWork(slot), 'show-main-btn'));
    }
    ending.replaceChildren(el('h2', { textContent: mission ? '해냈어요!' : '공연이 끝났어요!' }), facts, actions);
    setScreen('end');
  }

  function setScreen(name) {
    home.hidden = name !== 'home';
    editor.hidden = name !== 'edit';
    playing.hidden = name !== 'play';
    ending.hidden = name !== 'end';
    app.classList.toggle('covering', name === 'home' || name === 'edit');
  }

  app.append(home, editor, playing, ending);
  showHome();
  return { stage };
}
