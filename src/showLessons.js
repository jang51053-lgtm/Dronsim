import { el, isNumber } from './dom.js';
import { SAFE_DISTANCE, SAFE_SPEED, checkMove, ease, matchNearest } from './showPlan.js';

// 과제에 들어가기 전에 원리를 작은 예로 만져 보는 설명. 한 쪽에 생각 하나만 담는다.
// 쪽 = { title, text, start() → 상태, draw(ctx, w, h, t, s), controls(s, act), tell(s), ready(s), tap(s, x, y) }

const RED = '#ff5c5c';
const GREEN = '#6fe89a';
const PALE = '#a9b8e6';

function disc(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
function stroke(ctx, x1, y1, x2, y2, color, width = 2, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);
}
function write(ctx, text, x, y, color = '#eef3ff', size = 15) {
  ctx.fillStyle = color;
  ctx.font = `700 ${size}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}
function lamp(ctx, x, y, r, color) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);
  glow.addColorStop(0, color);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 0.5;
  disc(ctx, x, y, r * 2.4, glow);
  ctx.globalAlpha = 1;
  disc(ctx, x, y, r, color);
}
function drone(ctx, x, y, s, alpha = 1) {
  ctx.globalAlpha = alpha;
  stroke(ctx, x - s, y - s * 0.35, x + s, y - s * 0.35, '#8b98b8', s * 0.16);
  disc(ctx, x, y - s * 0.2, s * 0.36, '#8b98b8');
  for (const side of [-1, 1]) stroke(ctx, x + side * s - s * 0.5, y - s * 0.55, x + side * s + s * 0.5, y - s * 0.55, '#c3cff0', s * 0.12);
  ctx.globalAlpha = 1;
}
// 0 → 1로 갔다가 잠시 머무는 되풀이
const loop = (t, time, rest = 1.2) => Math.min(1, Math.max(0, (t % (time + rest)) - 0.3) / time);

// ---- 길 그림: from[i] → to[order[i]] ----
const point = (x, y) => ({ x, y, z: 0 });
const report = (s) => checkMove(s.from, s.order.map((j) => s.to[j]), 4);
const total = (s) => s.from.reduce((sum, p, i) => sum + Math.hypot(p.x - s.to[s.order[i]].x, p.y - s.to[s.order[i]].y), 0);
function layout(s, w, h) {
  const all = [...s.from, ...s.to];
  const maxX = Math.max(...all.map((p) => p.x));
  const maxY = Math.max(...all.map((p) => p.y));
  const scale = Math.min((w - 90) / maxX, (h - 64) / maxY);
  return (p) => [w / 2 + (p.x - maxX / 2) * scale, h / 2 - (p.y - maxY / 2) * scale];
}
function drawPaths(ctx, w, h, t, s, picked = []) {
  const at = layout(s, w, h);
  const { bad } = report(s);
  const k = ease(loop(t, 3));
  for (const p of s.to) {
    const [x, y] = at(p);
    ctx.strokeStyle = PALE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    ctx.stroke();
  }
  const now = s.from.map((p, i) => {
    const q = s.to[s.order[i]];
    stroke(ctx, ...at(p), ...at(q), bad.has(i) ? RED : GREEN, 2.5);
    return point(p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k);
  });
  now.forEach((p, i) => {
    const near = now.some((q, j) => j !== i && Math.hypot(p.x - q.x, p.y - q.y) < SAFE_DISTANCE);
    const [x, y] = at(p);
    if (near) disc(ctx, x, y, 25, 'rgba(255,60,60,0.6)');
    disc(ctx, x, y, 13, picked.includes(i) ? '#fff' : '#ffd23f');
    write(ctx, i + 1, x, y + 0.5, '#17203f', 14);
  });
}
const swap = (s, i, j) => { [s.order[i], s.order[j]] = [s.order[j], s.order[i]]; };

const HEART = [[1, 4], [2, 5], [3, 4], [4, 5], [5, 4], [1, 3], [5, 3], [2, 2], [4, 2], [3, 1]];
const MIX = {
  '': ['꺼짐', '#1c2540'], r: ['빨강', '#ff3030'], g: ['초록', '#30ff30'], b: ['파랑', '#3050ff'],
  rg: ['노랑', '#ffff30'], rb: ['분홍빛 보라', '#ff40ff'], gb: ['하늘색', '#30ffff'], rgb: ['하양', '#ffffff'],
};

const LESSONS = {
  dots: [
    {
      title: '드론 한 대는 점 하나',
      text: '밤이 되면 드론의 몸은 안 보이고 불빛만 보여요. 그래서 드론 한 대가 그림의 점 하나가 돼요.',
      draw(ctx, w, h, t) {
        const night = Math.min(1, Math.max(0, Math.sin(t * 1.1 - 1.2) * 1.6 + 0.5));
        const g = Math.min(w / 8, h / 6.4);
        for (const [c, r] of HEART) {
          const x = w / 2 + (c - 3) * g * 1.25;
          const y = h / 2 - (r - 3) * g;
          drone(ctx, x, y, g * 0.36, 1 - night * 0.92);
          lamp(ctx, x, y + g * 0.1, g * 0.13, '#ff5a68');
        }
      },
    },
    {
      title: '자리는 두 수로 말해요',
      text: '(4, 3)은 오른쪽으로 4칸, 위로 3칸인 자리예요. 앞의 수가 가로, 뒤의 수가 세로예요. 드론을 (4, 3)으로 보내 보세요.',
      start: () => ({ c: 1, r: 1 }),
      draw(ctx, w, h, t, s) {
        const g = Math.min(w / 8.4, h / 5.8);
        const x = (c) => w / 2 + (c - 3.5) * g;
        const y = (r) => h / 2 - (r - 2.3) * g;
        for (let c = 0; c <= 6; c++) stroke(ctx, x(c + 0.5), y(0.5), x(c + 0.5), y(4.5), 'rgba(150,180,255,0.3)', 1);
        for (let r = 0; r <= 4; r++) stroke(ctx, x(0.5), y(r + 0.5), x(6.5), y(r + 0.5), 'rgba(150,180,255,0.3)', 1);
        for (let c = 1; c <= 6; c++) write(ctx, c, x(c), y(0.05), c === s.c ? '#ffd23f' : PALE);
        for (let r = 1; r <= 4; r++) write(ctx, r, x(0.05), y(r), r === s.r ? '#ffd23f' : PALE);
        stroke(ctx, x(0.5), y(0.5), x(s.c), y(0.5), '#ffd23f', 4);
        stroke(ctx, x(s.c), y(0.5), x(s.c), y(s.r), '#ffd23f', 4);
        lamp(ctx, x(s.c), y(s.r), g * 0.2, '#ff5a68');
      },
      controls: (s, act, stepper) => [
        stepper('가로', s.c, '', 1, 6, (v) => act(() => { s.c = v; })),
        stepper('세로', s.r, '', 1, 4, (v) => act(() => { s.r = v; })),
      ],
      ready: (s) => s.c === 4 && s.r === 3,
      tell: (s) => (s.c === 4 && s.r === 3 ? '맞아요! 여기가 (4, 3)이에요.'
        : s.c === 3 && s.r === 4 ? '여기는 (3, 4)예요. 앞의 수가 가로예요.' : `지금은 (${s.c}, ${s.r})${isNumber(s.r)}.`),
    },
  ],
  speed: [
    {
      title: '빠르기 = 거리 ÷ 시간',
      text: '20m를 날아가요. 시간을 늘리면 1초 동안 가는 거리가 줄어들어 천천히 날아요. 1초에 5m까지 안전해요. 안전한 시간을 찾아보세요.',
      start: () => ({ time: 1 }),
      draw(ctx, w, h, t, s) {
        const left = 44;
        const right = w - 44;
        const y = h * 0.56;
        const ok = 20 / s.time <= SAFE_SPEED;
        stroke(ctx, left, y, right, y, PALE, 3);
        // 1초마다 지나는 곳을 눈금으로
        for (let i = 0; i <= s.time; i++) {
          const x = left + ((right - left) * i) / s.time;
          stroke(ctx, x, y - 9, x, y + 9, PALE, 3);
          write(ctx, `${i}초`, x, y + 26, PALE, 14);
        }
        const x = left + (right - left) * loop(t, s.time, 1);
        drone(ctx, x, y - 26, 17);
        lamp(ctx, x, y - 18, 5, ok ? GREEN : '#ffb84d');
        write(ctx, '20m', w / 2, h * 0.16, '#eef3ff', 18);
      },
      controls: (s, act, stepper) => [stepper('걸리는 시간', s.time, '초', 1, 6, (v) => act(() => { s.time = v; }))],
      ready: (s) => 20 / s.time <= SAFE_SPEED,
      tell: (s) => `20m ÷ ${s.time}초 = 1초에 ${Math.round((200 / s.time)) / 10}m. ${20 / s.time <= SAFE_SPEED ? '안전해요!' : '아직 너무 빨라요.'}`,
    },
    {
      title: '모두 같은 시각에 도착해요',
      text: '드론 쇼에서는 모두 함께 출발하고 함께 도착해요. 그래서 멀리 가는 드론일수록 빨리 날아야 해요. 가장 멀리 가는 드론이 안전하면 모두 안전해요.',
      draw(ctx, w, h, t) {
        const k = loop(t, 3);
        [4, 8, 12].forEach((m, i) => {
          const y = h * (0.24 + i * 0.27);
          const end = 44 + ((w - 130) * m) / 12;
          stroke(ctx, 44, y, end, y, i === 2 ? '#ffd23f' : PALE, 3);
          write(ctx, `${m}m`, end + 28, y, i === 2 ? '#ffd23f' : PALE);
          lamp(ctx, 44 + (end - 44) * k, y, 8, i === 2 ? '#ffd23f' : '#7cc4ff');
        });
      },
    },
  ],
  cross: [
    {
      title: '길이 엇갈리면 부딪혀요',
      text: '1번과 2번이 같은 시각에 가운데를 지나요. 두 드론의 도착 자리를 맞바꿔 보세요. 누가 어디로 가든 완성된 그림은 똑같아요.',
      start: () => ({ from: [point(0, 7), point(0, 0)], to: [point(18, 7), point(18, 0)], order: [1, 0] }),
      draw: (ctx, w, h, t, s) => drawPaths(ctx, w, h, t, s),
      controls: (s, act, stepper, button) => [button('도착 자리 맞바꾸기', () => act(() => swap(s, 0, 1)))],
      ready: (s) => !report(s).conflicts,
      tell: (s) => `두 길을 더하면 ${total(s).toFixed(1)}m. ${report(s).conflicts ? '가운데에서 부딪혀요.' : '길이 짧아지고, 엇갈리지 않아요!'}`,
    },
    {
      title: '네 대를 직접 고쳐 보세요',
      text: '드론 두 대를 고르면 도착 자리가 서로 바뀌어요. 빨간 길이 모두 초록이 될 때까지 바꿔 보세요.',
      start: () => ({
        from: [9, 6, 3, 0].map((y) => point(0, y)), to: [9, 6, 3, 0].map((y) => point(18, y)), order: [2, 3, 0, 1], picked: [],
      }),
      draw: (ctx, w, h, t, s) => drawPaths(ctx, w, h, t, s, s.picked),
      controls: (s, act, stepper, button) => [0, 1, 2, 3].map((i) => {
        const b = button(`${i + 1}번`, () => act(() => {
          s.picked = s.picked.includes(i) ? [] : [...s.picked, i];
          if (s.picked.length === 2) { swap(s, ...s.picked); s.picked = []; }
        }));
        b.setAttribute('aria-pressed', String(s.picked.includes(i)));
        return b;
      }),
      ready: (s) => !report(s).conflicts,
      tell(s) {
        const n = report(s).conflicts;
        if (!n) return `모두 안전해요! 길을 모두 더하면 ${total(s).toFixed(1)}m로 가장 짧아졌어요.`;
        const more = s.picked.length ? ` ${s.picked[0] + 1}번과 바꿀 드론을 고르세요.` : ' 길이 엇갈린 두 대를 고르세요.';
        return `부딪힐 위험 ${n}쌍.${more}`;
      },
    },
    {
      title: '48대는 컴퓨터가 짝을 지어요',
      text: '길이 짧아지게 짝을 지으면 엇갈리는 길이 사라져요. 48대를 손으로 하기는 어려우니 컴퓨터가 계산해요. 그 방법이 ‘가까운 자리로’예요. 시간만 늘리면 길은 그대로라 부딪힘도 그대로예요.',
      draw(ctx, w, h, t) {
        const near = t % 8.4 > 4.2;
        const s = {
          from: Array.from({ length: 7 }, (_, i) => point(i * 4, 0)),
          to: Array.from({ length: 7 }, (_, i) => point(i * 4, 11 - Math.abs(i - 3) * 1.2)),
          order: [4, 6, 1, 5, 0, 3, 2],
        };
        if (near) s.order = matchNearest(s.from, s.to);
        ctx.save();
        ctx.translate(0, 12);
        drawPaths(ctx, w, h - 14, t, s);
        ctx.restore();
        write(ctx, near ? '가까운 자리로' : '아무렇게나', w / 2, 13, near ? GREEN : RED);
      },
    },
  ],
  color: [
    {
      title: '세 가지 빛을 섞어요',
      text: '드론에는 빨강, 초록, 파랑 불빛이 들어 있어요. 켜는 빛을 바꾸면 여러 색이 나와요. 두 가지를 켜서 노랑을 만들어 보세요.',
      start: () => ({ r: true, g: false, b: false }),
      key: (s) => ['r', 'g', 'b'].filter((k) => s[k]).join(''),
      draw(ctx, w, h, t, s) {
        const size = Math.min(h * 0.26, w * 0.12);
        const cx = w * 0.3;
        const circles = [['r', 0, -0.55, '#ff0000'], ['g', -0.6, 0.45, '#00ff00'], ['b', 0.6, 0.45, '#0000ff']];
        for (const [k, dx, dy] of circles) if (!s[k]) disc(ctx, cx + dx * size, h / 2 + dy * size, size, '#1c2540');
        const lit = circles.filter(([k]) => s[k]);
        for (const [, dx, dy] of lit) disc(ctx, cx + dx * size, h / 2 + dy * size, size, '#000');
        ctx.globalCompositeOperation = 'lighter';
        for (const [, dx, dy, color] of lit) disc(ctx, cx + dx * size, h / 2 + dy * size, size, color);
        ctx.globalCompositeOperation = 'source-over';
        const [name, color] = MIX[this.key(s)];
        drone(ctx, w * 0.72, h * 0.46, size * 0.8);
        lamp(ctx, w * 0.72, h * 0.48, size * 0.32, color);
        write(ctx, name, w * 0.72, h * 0.82, '#eef3ff', 17);
      },
      controls: (s, act, stepper, button) => [['r', '빨강'], ['g', '초록'], ['b', '파랑']].map(([k, name]) => {
        const b = button(`${name} ${s[k] ? '켜짐' : '꺼짐'}`, () => act(() => { s[k] = !s[k]; }));
        b.setAttribute('aria-pressed', String(s[k]));
        return b;
      }),
      ready(s) { return this.key(s) === 'rg'; },
      tell(s) { return this.key(s) === 'rg' ? '맞아요! 빨간빛과 초록빛이 만나면 노랑이에요.' : `지금 불빛은 ${MIX[this.key(s)][0]}이에요.`.replace('꺼짐이에요', '꺼져 있어요').replace('보라이에요', '보라예요'); },
    },
    {
      title: '움직이지 않아도 바뀌어요',
      text: '같은 자리에 있는 장면을 하나 더 만들고 색만 바꾸면, 드론은 제자리에서 불빛만 바꿔요. 움직인 거리가 0m라서 아주 짧은 시간에 바꿔도 안전해요.',
      draw(ctx, w, h, t) {
        const colors = ['#ff5a68', '#ffd23f', '#4fa8ff'];
        const g = Math.min(w / 8, h / 6.4);
        const now = Math.floor(t / 1.3) % 3;
        for (const [c, r] of HEART) lamp(ctx, w / 2 + (c - 3) * g * 1.25, h / 2 - (r - 3) * g, g * 0.17, colors[now]);
      },
    },
  ],
};

export function createLessonView({ button, stepper }) {
  const step = el('small');
  const title = el('h2');
  const canvas = el('canvas', { className: 'show-lesson-art' });
  canvas.setAttribute('aria-hidden', 'true');
  const text = el('p');
  const controls = el('div', { className: 'show-lesson-controls' });
  const tell = el('p', { className: 'show-lesson-tell' });
  tell.setAttribute('role', 'status');
  const nav = el('div', { className: 'show-actions' });
  const card = el('div', { className: 'show-lesson-card', tabIndex: -1 }, step, title, canvas, text, controls, tell, nav);
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', '원리 알아보기');
  const node = el('section', { className: 'show-lesson', hidden: true }, card);
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let pages = [];
  let index = 0;
  let state = null;
  let free = false;   // 이미 배운 설명을 다시 볼 때는 조작하지 않아도 넘어갈 수 있다
  let onDone = null;
  let begin = 0;

  function frame(now) {
    if (node.hidden) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    pages[index].draw(ctx, w, h, still ? 1.8 : Math.max(0, (now - begin) / 1000), state);
    requestAnimationFrame(frame);
  }

  function act(change) {
    change();
    begin = performance.now();
    render();
  }
  function render() {
    const page = pages[index];
    // 버튼을 새로 만들어도 키보드 초점은 같은 자리에 남긴다
    const focused = [...controls.querySelectorAll('button')].indexOf(document.activeElement);
    controls.replaceChildren(...(page.controls?.(state, act, stepper, button) || []));
    controls.hidden = !page.controls;
    if (focused >= 0) controls.querySelectorAll('button')[focused]?.focus();
    const ready = !page.ready || page.ready(state);
    tell.textContent = page.tell?.(state) || '';
    tell.hidden = !page.tell;
    tell.classList.toggle('good', ready);
    const last = index === pages.length - 1;
    const next = button(last ? '해 보기' : '다음', () => (last ? close() : go(index + 1)), 'show-main-btn');
    next.disabled = !ready && !free;
    const items = [];
    if (free) items.push(button('닫기', close));
    if (index > 0) items.push(button('이전', () => go(index - 1)));
    nav.replaceChildren(...items, next);
  }
  function go(i) {
    index = i;
    const page = pages[i];
    state = page.start?.() || null;
    step.textContent = `원리 ${i + 1} / ${pages.length}`;
    title.textContent = page.title;
    text.textContent = page.text;
    begin = performance.now();
    render();
    card.scrollTop = 0;
    card.focus({ preventScroll: true });
  }
  function close() {
    node.hidden = true;
    onDone();
  }

  return {
    node,
    open(id, { review, done }) {
      pages = LESSONS[id];
      free = review;
      onDone = done;
      node.hidden = false;
      go(0);
      requestAnimationFrame(frame);
    },
  };
}
