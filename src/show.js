import { el } from './dom.js';
import { createLessonView } from './showLessons.js';
import { MISSING, MISSIONS, sceneOf } from './showMissions.js';
import { createShowStage } from './showStage.js';
import {
  COLORS, COLS, DRONES, GAP, MAX_SCENES, ROWS, SAFE_DISTANCE, SAFE_SPEED, TEMPLATES, WAIT_ROWS,
  ease, easeAt, patternDots, planShow,
} from './showPlan.js';

// 드론 쇼 모드: 고르기 → (과제면 원리 설명) → 그리기·장면 잇기·안전 점검(한 화면) → 밤하늘 공연.
// 과제를 모두 마쳐야 나만의 쇼가 열린다.

const SAVE_KEY = 'dronsim.shows';
const WORKS = 3;
function loadSave() {
  try {
    const data = JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
    return { done: data.done || {}, seen: data.seen || {}, works: data.works || [] };
  } catch {
    return { done: {}, seen: {}, works: [] };
  }
}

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
  let hint = { level: 0, key: '' }; // 지금 단계에서 연 힌트
  let looked = false;    // 과제에서 부딪히는 순간을 찾아봤는지
  let focus = null;      // 살펴보는 두 드론 { i, j, gap: 거리, n: 몇 번째 쌍, stop: 멈출 때, fixed: 맞바꾼 뒤 }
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
  const allDone = () => MISSIONS.every((m) => save.done[m.id]);
  const home = el('section', { className: 'show-home' });
  function showHome() {
    stage.stop();
    stopPreview();
    show = null;
    const missionList = el('div', { className: 'show-missions' });
    const nextUp = MISSIONS.find((m) => !save.done[m.id]);
    MISSIONS.forEach((m, i) => {
      const card = button('', () => openMission(m));
      card.append(
        el('small', { textContent: save.done[m.id] ? '해냈어요 ★' : `과제 ${i + 1}` }),
        el('strong', { textContent: m.title }), el('span', { textContent: m.note })
      );
      card.classList.toggle('done', !!save.done[m.id]);
      card.classList.toggle('next', m === nextUp);
      missionList.append(card);
    });
    const open = allDone();
    const works = el('div', { className: 'show-missions show-works' });
    for (let i = 0; i < WORKS; i++) {
      const work = save.works[i];
      const card = button('', () => openWork(i));
      const thumb = el('canvas', { width: 128, height: 96 });
      if (open) drawThumb(thumb, work ? work.scenes[0] : null);
      else drawLock(thumb);
      card.disabled = !open;
      card.append(thumb, el('strong', { textContent: `작품 ${i + 1}` }),
        el('span', { textContent: !open ? '아직 잠겨 있어요' : work ? `장면 ${work.scenes.length}개` : '새로 만들기' }));
      works.append(card);
    }
    home.replaceChildren(
      el('h2', { textContent: '드론 쇼' }),
      el('p', { textContent: '드론 48대로 밤하늘에 그림을 그려요. 과제로 원리를 배우고 나면 나만의 쇼를 만들 수 있어요.' }),
      missionList, el('h3', { textContent: '나만의 쇼' }),
      ...(open ? [] : [el('p', { textContent: `과제 ${MISSIONS.length}개를 모두 마치면 열려요. 지금까지 ${MISSIONS.filter((m) => save.done[m.id]).length}개 해냈어요.` })]), works
    );
    setScreen('home');
  }
  function openMission(m) {
    mission = m;
    workIndex = -1;
    show = m.make();
    looked = false;
    openEditor(m.open || { scene: 0 });
    if (!save.seen[m.id]) openLesson(m.id);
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
  btnPlay.dataset.point = 'play';
  const steps = el('ol', { className: 'show-steps' });
  const btnHint = button('힌트', nextHint);
  const coach = el('div', { className: 'show-coach' }, steps, btnHint, button('원리 다시 보기', () => openLesson(mission.id)));
  const board = el('canvas', { className: 'show-board', tabIndex: 0 });
  board.setAttribute('role', 'img');
  const side = el('aside', { className: 'show-side' });
  const line = el('div', { className: 'show-line' });
  const notice = el('p', { className: 'show-notice' });
  notice.setAttribute('role', 'status');
  const editor = el('section', { className: 'show-editor' },
    el('header', {}, button('목록으로', () => showHome()), el('div', { className: 'show-title' }, title, guideText), btnPlay),
    coach, notice, el('div', { className: 'show-work' }, el('div', { className: 'show-board-box' }, board), side), line);

  function openEditor(nextView) {
    stage.stop();
    past = [];
    title.textContent = mission ? mission.title : `작품 ${workIndex + 1}`;
    guideText.textContent = '점을 찍어 그림을 만들고 장면을 이어 보세요. 장면을 복사하면 제자리에서 색만 바꿀 수 있어요.';
    editor.classList.toggle('coached', !!mission);
    coach.hidden = !mission;
    message = '';
    hint = { level: 0, key: '' };
    setScreen('edit');
    setView(nextView);
  }
  function setView(next) {
    view = next;
    focus = null;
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
    if (mission) drawCoach();
    notice.textContent = message;
    notice.hidden = !message;
    drawSide();
    drawLine();
    const point = openHint()?.point;
    for (const node of editor.querySelectorAll('[data-point]')) {
      node.classList.toggle('show-point', node.dataset.point === point);
      if (node.dataset.point === point) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (view.move === undefined) stopPreview();
    else startPreview();
    drawBoard();
  }

  // ---- 과제 안내: 단계와 힌트 ----
  const situation = () => ({ show, plan, view, looked, pair: !!focus && !focus.fixed });
  const stepNow = () => mission.steps.find((s) => !s.done(situation()));
  function drawCoach() {
    const c = situation();
    const now = stepNow();
    const at = mission.steps.indexOf(now);
    // 단계나 채울 자리가 바뀌면 힌트를 처음부터 다시 연다
    const key = `${at}:${now.target?.(c) || ''}`;
    if (key !== hint.key) {
      if (hint.level) message = '';
      hint = { level: 0, key };
    }
    guideText.textContent = now.text;
    steps.replaceChildren(...mission.steps.map((s, i) => {
      const li = el('li', { textContent: s.label, className: i < at ? 'done' : i === at ? 'now' : '' });
      li.dataset.n = i + 1;
      if (i === at) li.setAttribute('aria-current', 'step');
      return li;
    }));
    const shown = openHint();
    if (shown) message = shown.text;
    btnHint.textContent = hint.level ? '힌트 더 보기' : '힌트';
    btnHint.disabled = hint.level >= now.hints(c).length;
  }
  function openHint() {
    if (!mission || !hint.level) return null;
    const list = stepNow().hints(situation());
    return list[Math.min(hint.level, list.length) - 1];
  }
  function nextHint() {
    hint.level += 1;
    refresh();
  }
  // 힌트를 접고 다른 말을 보여 준다
  function say(text) {
    message = text;
    hint.level = 0;
  }

  const lesson = createLessonView({ button, stepper });
  function openLesson(id) {
    stopPreview();
    editor.inert = true;
    lesson.open(id, {
      review: !!save.seen[id] || !!save.done[id],
      done() {
        save.seen[id] = true;
        store();
        editor.inert = false;
        refresh();
      },
    });
  }

  function stepper(label, value, unit, min, max, change) {
    const minus = button('−', () => change(value - 1));
    const plus = button('+', () => change(value + 1));
    minus.disabled = value <= min;
    plus.disabled = value >= max;
    minus.dataset.point = 'minus';
    plus.dataset.point = 'plus';
    minus.setAttribute('aria-label', `${label} 줄이기`);
    plus.setAttribute('aria-label', `${label} 늘리기`);
    return el('div', { className: 'show-stepper' }, el('span', { textContent: label }), minus,
      el('output', { textContent: `${value}${unit}` }), plus);
  }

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
      const b = button('', () => { brush = key; refresh(); });
      b.style.setProperty('--dot', c.hex);
      b.dataset.point = `color-${key}`;
      b.setAttribute('aria-label', c.name);
      b.setAttribute('aria-pressed', String(brush === key));
      palette.append(b);
    }
    const eraser = button('지우개', () => { brush = null; refresh(); }, 'show-eraser');
    eraser.dataset.point = 'eraser';
    eraser.setAttribute('aria-pressed', String(brush === null));
    if (!mission?.recolor) palette.append(eraser);

    const parts = [el('h3', { textContent: `장면 ${view.scene + 1}` }),
      el('p', { className: 'show-count' }, '드론 ', el('b', { textContent: count }), ` / ${DRONES}대`), palette];
    const tools = el('div', { className: 'show-templates' });
    if (mission?.id === 'dots') {
      const list = el('ul', { className: 'show-coords' });
      for (const key of MISSING) {
        list.append(el('li', { textContent: `(${key.replace(',', ', ')})`, className: scene.dots[key] ? 'on' : '' }));
      }
      parts.push(el('p', { textContent: '빠진 자리' }), list);
    } else if (!mission) {
      const templates = el('div', { className: 'show-templates' });
      for (const t of TEMPLATES) {
        templates.append(button(t.name, () => { remember(); scene.dots = patternDots(t.id); message = ''; refresh(); }));
      }
      parts.push(el('p', { textContent: '본보기 그림' }), templates);
      const fill = button('모두 색칠', () => {
        remember();
        for (const key of Object.keys(scene.dots)) scene.dots[key] = brush;
        refresh();
      });
      fill.disabled = brush === null || count === 0;
      const copy = button('장면 복사', () => {
        // 바로 뒤에 똑같은 장면을 넣는다. 색만 바꾸면 드론은 제자리에서 불빛만 바뀐다
        remember();
        show.scenes.splice(view.scene + 1, 0, structuredClone(scene));
        show.moves.splice(view.scene, 0, { time: 2, match: 'near' });
        setView({ scene: view.scene + 1 });
      });
      copy.disabled = count === 0 || show.scenes.length >= MAX_SCENES;
      tools.append(fill, copy,
        button('모두 지우기', () => { remember(); scene.dots = {}; message = ''; refresh(); }));
    }
    const undo = button('되돌리기', () => {
      show = past.pop();
      message = '';
      setView({ scene: Math.min(view.scene, show.scenes.length - 1) });
    });
    undo.disabled = past.length === 0;
    tools.append(undo);
    parts.push(tools, stepper('머무는 시간', scene.hold, '초', 2, 10, (v) => { scene.hold = v; refresh(); }));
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
      const b = button('', () => { move.match = match; delete move.swaps; focus = null; say(''); refresh(); });
      b.dataset.point = match;
      b.append(el('strong', { textContent: text }), el('span', { textContent: note }));
      b.setAttribute('aria-pressed', String(move.match === match));
      return b;
    };
    const far = Math.round(report.longest * 10) / 10;
    const speed = (Math.ceil(report.speed * 10 - 1e-6) / 10).toFixed(1);
    const pair = focus && !focus.fixed;
    const crash = focus?.fixed
      ? ['good', `${focus.i + 1}번과 ${focus.j + 1}번은 이제 안전`, report.conflicts ? `아직 다른 드론이 ${report.conflicts}쌍 남았어요` : '남은 부딪힘도 없어요']
      : pair
        ? ['bad', `${focus.i + 1}번과 ${focus.j + 1}번`, `${(focus.stop * move.time).toFixed(1)}초 뒤 ${focus.gap < 0.1 ? '같은 곳에서 만나요' : `${focus.gap.toFixed(1)}m까지 가까워져요`}. 초록 점선은 도착 자리를 맞바꾼 길이에요.`]
        : report.conflicts
          ? ['bad', `부딪힐 위험 ${report.conflicts}쌍`, `${SAFE_DISTANCE}m보다 가까워지는 드론을 빨간색으로 보여 줘요`]
          : ['good', '부딪힐 위험 없음', report.longest ? '엇갈리는 길이 없어요' : '드론이 움직이지 않고 불빛만 바뀌어요'];
    const fixes = el('div', { className: `show-fixes${focus ? ' pair' : ''}` });
    if (pair) {
      const change = button('두 드론 자리 맞바꾸기', swapPair, 'show-main-btn');
      change.dataset.point = 'swap';
      fixes.append(change);
    }
    if (report.conflicts) {
      const find = button(focus ? '다른 순간' : '부딪히는 순간 보기', () => lookAt(focus && !focus.fixed ? focus.n + 1 : 0));
      find.dataset.point = 'moment';
      fixes.append(find);
    }
    if (focus) fixes.append(button('모두 보기', () => { focus = null; refresh(); }));
    if (!mission && report.conflicts && !focus) fixes.append(button('왜 부딪힐까요?', () => openLesson('cross')));
    if (!mission && report.fast.size && !report.conflicts) fixes.append(button('빠르기 원리 보기', () => openLesson('speed')));
    side.replaceChildren(
      el('h3', { textContent: `장면 ${view.move + 1} → ${view.move + 2}` }),
      el('div', { className: 'show-match' },
        choose('order', '번호 순서대로', '1번 드론이 1번 점으로'),
        choose('near', '가까운 자리로', '모두의 길이 짧아지게')),
      el('div', { className: `show-check ${crash[0]}` }, el('strong', { textContent: crash[1] }), el('span', { textContent: crash[2] })),
      fixes,
      stepper('바뀌는 시간', move.time, '초', 1, 15, (v) => {
        move.time = v;
        focus = null;
        say(report.conflicts ? '시간을 바꿔도 지나가는 길은 그대로라 부딪힘은 없어지지 않아요. 자리를 정하는 방법을 바꿔 보세요.' : '');
        refresh();
      }),
      el('div', { className: `show-check ${report.fast.size ? 'warn' : 'good'}` },
        el('strong', { textContent: report.fast.size ? `너무 빠른 드론 ${report.fast.size}대` : '빠르기 안전' }),
        el('span', { textContent: `가장 멀리 가는 드론: ${far}m ÷ ${move.time}초 = 1초에 ${speed}m (${SAFE_SPEED}m까지 안전)` }))
    );
  }

  // 부딪히는 두 드론을 골라 가장 가까워지는 순간에 멈춘다. 불을 켠 드론끼리인 쌍을 먼저 보여 준다
  function lookAt(n) {
    const { from, to, report } = plan.moves[view.move];
    const lit = ({ i, j }) => (from[i].color && from[j].color && to[i].color && to[j].color ? 0 : 1);
    report.pairs.sort((a, b) => lit(a) - lit(b) || a.gap - b.gap);
    const at = n % report.pairs.length;
    const { i, j, k, gap } = report.pairs[at];
    focus = { i, j, gap, n: at, stop: easeAt(k) };
    looked = true;
    say('');
    refresh();
  }
  function swapPair() {
    const move = show.moves[view.move];
    const before = plan.moves[view.move].report.conflicts;
    const { i, j } = focus;
    move.swaps = [...(move.swaps || []), [i, j]];
    focus = { i, j, fixed: true };
    say('');
    refresh();
    const after = plan.moves[view.move].report.conflicts;
    message = `${i + 1}번과 ${j + 1}번의 도착 자리를 바꿨어요. 부딪힐 위험 ${before}쌍 → ${after}쌍`;
    notice.textContent = message;
    notice.hidden = false;
  }

  function drawLine() {
    const items = [];
    show.scenes.forEach((scene, i) => {
      if (i > 0) {
        const { report } = plan.moves[i - 1];
        const state = report.conflicts ? 'bad' : report.fast.size ? 'warn' : 'good';
        const text = report.conflicts ? `부딪힘 ${report.conflicts}` : report.fast.size ? '너무 빠름' : '안전';
        const b = button('', () => { message = ''; setView({ move: i - 1 }); }, `show-move ${state}`);
        b.append(el('span', { textContent: `${show.moves[i - 1].time}초 →` }), el('strong', { textContent: text }));
        b.setAttribute('aria-pressed', String(view.move === i - 1));
        b.dataset.point = `move${i - 1}`;
        items.push(b);
      }
      const b = button('', () => { message = ''; setView({ scene: i }); }, 'show-scene');
      const thumb = el('canvas', { width: 128, height: 96 });
      drawThumb(thumb, scene);
      b.append(thumb, el('span', { textContent: `장면 ${i + 1}` }));
      b.setAttribute('aria-pressed', String(view.scene === i));
      b.dataset.point = `scene${i}`;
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

  function drawLock(canvas) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1430';
    ctx.fillRect(0, 0, 128, 96);
    ctx.fillStyle = ctx.strokeStyle = '#8b98c4';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 42, 11, Math.PI, 0);
    ctx.stroke();
    ctx.fillRect(46, 43, 36, 28);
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

  function drawBoard(u = focus?.stop ?? 0) {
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

  // 힌트가 짚어 주는 줄과 칸
  function drawMark(ctx, mark) {
    ctx.fillStyle = 'rgba(255,210,63,0.2)';
    const band = (c1, r1, c2, r2) => ctx.fillRect(px(c1 - 0.5), py(r2 + 0.5), (c2 - c1 + 1) * cell, (r2 - r1 + 1) * cell);
    if (mark.cols) band(mark.cols[0], 1, mark.cols[1], ROWS);
    if (mark.col) band(mark.col, 1, mark.col, ROWS);
    if (mark.row) band(1, mark.row, COLS, mark.row);
    if (mark.cell) {
      band(mark.cell[0], mark.cell[1], mark.cell[0], mark.cell[1]);
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 4;
      ctx.strokeRect(px(mark.cell[0] - 0.5), py(mark.cell[1] + 0.5), cell, cell);
    }
  }

  function drawDots(ctx) {
    const mark = openHint()?.mark;
    if (mark) drawMark(ctx, mark);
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
    const pair = focus ? [focus.i, focus.j] : null;
    const path = (p, q, color, width, dash = []) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(col(p), row(p));
      ctx.lineTo(col(q), row(q));
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (pair) {
      // 두 드론만 또렷하게: 지금 길과, 도착 자리를 맞바꾼 길(점선)
      const [i, j] = pair;
      if (!focus.fixed) {
        path(from[i], to[j], '#6fe89a', 2.5, [7, 7]);
        path(from[j], to[i], '#6fe89a', 2.5, [7, 7]);
      }
      for (const n of pair) {
        path(from[n], to[n], focus.fixed ? '#6fe89a' : '#ff5c5c', 3.5);
        ctx.strokeStyle = '#c3cff0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(col(to[n]), row(to[n]), cell * 0.36, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else for (const pass of ['safe', 'warn']) {
      for (let i = 0; i < DRONES; i++) {
        const hot = report.bad.has(i) || report.fast.has(i);
        if ((pass === 'warn') !== hot) continue;
        path(from[i], to[i], report.bad.has(i) ? 'rgba(255,92,92,0.6)'
          : report.fast.has(i) ? 'rgba(255,176,64,0.75)' : 'rgba(130,200,255,0.4)', hot ? 1.6 : 1.2);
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
      if (pair && !pair.includes(i)) {
        ctx.globalAlpha = 0.25;
        dot(ctx, col(p), row(p), color ? COLORS[color].hex : '#5a6890', 0.14);
        ctx.globalAlpha = 1;
        return;
      }
      if (hit.has(i)) {
        dot(ctx, col(p), row(p), 'rgba(255,40,40,0.45)', 0.62);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      dot(ctx, col(p), row(p), color ? COLORS[color].hex : '#5a6890', color ? 0.24 : 0.14);
    });
    // 부딪히는 순간에는 두 점이 겹치므로 번호를 양옆에 적는다
    const tag = Math.min(13, Math.max(8, cell * 0.5));
    if (pair) pair.forEach((n, side) => {
      const x = col(now[n]) + (side ? 1 : -1) * (cell * 0.62 + tag);
      const y = row(now[n]);
      dot(ctx, x, y, '#fff', tag / cell);
      ctx.fillStyle = '#17203f';
      ctx.font = `700 ${tag + 1}px sans-serif`;
      ctx.fillText(n + 1, x, y + 0.5);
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
      const gone = Math.max(0, (now - start) / 1000);
      if (focus?.stop !== undefined) {
        const u = Math.min(focus.stop, gone / time);
        drawBoard(u);
        if (u < focus.stop) requestAnimationFrame(step);
        return;
      }
      const t = gone % (time + 1.6);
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
    if (mission?.recolor && !dots[key]) return; // 색만 바꾸는 과제에서는 점을 더하지 않는다
    if (stroke === 'erase') delete dots[key];
    else if (dots[key] || Object.keys(dots).length < DRONES) dots[key] = stroke;
    else message = `드론 ${DRONES}대를 모두 썼어요. 다른 점을 지우면 옮길 수 있어요.`;
  }
  const strokeFor = (at) => {
    const now = show.scenes[view.scene].dots[`${at.c},${at.r}`];
    if (mission?.recolor) return brush || 'y';
    return brush === null || now === brush ? 'erase' : brush;
  };
  board.addEventListener('pointerdown', (e) => {
    if (view.move !== undefined) return;
    const at = cellAt(e);
    if (!at) return;
    board.setPointerCapture(e.pointerId);
    if (!hint.level) message = '';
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
      if (!hint.level) message = '';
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
      say(text);
      setView(next);
    };
    const step = mission && stepNow();
    if (step?.stop) { stop(step.stop(situation()), step.view); return; }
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
    const wasOpen = allDone();
    if (mission) {
      save.done[mission.id] = true;
      store();
    }
    const opened = !wasOpen && allDone();
    const next = mission && (MISSIONS.slice(MISSIONS.indexOf(mission) + 1).find((m) => !save.done[m.id])
      || MISSIONS.find((m) => !save.done[m.id]));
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
    const learned = mission ? [el('p', { className: 'show-learned' }, el('strong', { textContent: '알게 된 것' }), mission.learned)] : [];
    if (opened) learned.push(el('p', { className: 'show-opened', textContent: '과제를 모두 마쳐서 나만의 쇼가 열렸어요!' }));
    ending.replaceChildren(el('h2', { textContent: mission ? '해냈어요!' : '공연이 끝났어요!' }), ...learned, facts, actions);
    setScreen('end');
  }

  function setScreen(name) {
    home.hidden = name !== 'home';
    editor.hidden = name !== 'edit';
    playing.hidden = name !== 'play';
    ending.hidden = name !== 'end';
    app.classList.toggle('covering', name === 'home' || name === 'edit');
  }

  app.append(home, editor, playing, ending, lesson.node);
  showHome();
  return { stage };
}
