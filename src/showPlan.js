// 드론 쇼의 계산: 모눈 그림 → 드론마다 "몇 초에 어디" → 안전 점검.
// 화면과 상관없는 순수한 계산만 둔다.
// 좌표는 관객이 본 방향이다: x는 오른쪽, y는 높이, z는 관객 쪽(단위 m).

export const COLS = 16;
export const ROWS = 12;
export const DRONES = 48;
export const GAP = 3;             // 모눈 한 칸(m)
export const MAX_SCENES = 5;
export const SAFE_DISTANCE = 1.5; // 두 드론이 이보다 가까워지면 부딪힐 위험(m)
export const SAFE_SPEED = 5;      // 거리 ÷ 시간이 이보다 크면 너무 빠름(m/s)
export const WAIT_ROWS = 3;       // 쉬는 드론이 불을 끄고 기다리는 줄(모눈 아래)
const BASE_HEIGHT = 34;           // 모눈 첫째 줄의 높이
const LIFT_SPEED = 8;             // 이륙·착륙은 자동으로 정한다

export const COLORS = {
  r: { name: '빨강', hex: '#ff3a4a' },
  y: { name: '노랑', hex: '#ffd23f' },
  g: { name: '초록', hex: '#2fe06a' },
  b: { name: '파랑', hex: '#4fa8ff' },
  p: { name: '보라', hex: '#c57dff' },
  w: { name: '하양', hex: '#ffffff' },
};

const PATTERNS = {
  heart: ['하트', [
    '...rrr....rrr...', '..r...r..r...r..', '.r.....rr.....r.', '.r............r.', '.r............r.', '..r..........r..',
    '...r........r...', '....r......r....', '.....r....r.....', '......r..r......', '.......rr.......', '................']],
  star: ['별', [
    '.......yy.......', '......y..y......', '......y..y......', 'yyyyyy....yyyyyy', '.y............y.', '..yy........yy..',
    '....y......y....', '...y........y...', '...y...yy...y...', '..y..yy..yy..y..', '..yyy......yyy..', '................']],
  smile: ['웃는 얼굴', [
    '.....yyyyyy.....', '...yy......yy...', '..y..........y..', '.y...w....w...y.', '.y...w....w...y.', '.y............y.',
    '.y............y.', '.y..r......r..y.', '..y..rrrrrr..y..', '...yy......yy...', '.....yyyyyy.....', '................']],
  tree: ['나무', [
    '.......yy.......', '......g..g......', '.....g....g.....', '....ggg..ggg....', '.....g....g.....', '....g......g....',
    '...ggg....ggg...', '....g......g....', '...g........g...', '..gggggggggggg..', '.......ww.......', '.......ww.......']],
};
export const TEMPLATES = Object.entries(PATTERNS).map(([id, [name]]) => ({ id, name }));

// 그림은 { "가로,세로": 색 } 으로 저장한다. 왼쪽 아래가 (1, 1)
export function patternDots(id) {
  const dots = {};
  PATTERNS[id][1].forEach((line, i) => [...line].forEach((ch, c) => {
    if (ch !== '.') dots[`${c + 1},${ROWS - i}`] = ch;
  }));
  return dots;
}

const slot = (c, r) => ({ c, r, x: (c - (COLS + 1) / 2) * GAP, y: BASE_HEIGHT + (r - 1) * GAP, z: 0 });

// 출발 자리: 8 x 6으로 땅에 놓인 드론
export const GROUND = Array.from({ length: DRONES }, (_, i) => ({
  x: ((i % 8) - 3.5) * GAP, y: 0.35, z: (Math.floor(i / 8) - 2.5) * GAP, color: null,
}));

// 쉬는 자리: 위쪽 줄, 가운데부터 채운다
const WAITING = [];
for (let r = 0; r > -WAIT_ROWS; r--) {
  const row = Array.from({ length: COLS }, (_, c) => slot(c + 1, r));
  WAITING.push(...row.sort((a, b) => Math.abs(a.x) - Math.abs(b.x)));
}

// 장면 하나에 필요한 48자리. 점은 왼쪽 위부터 읽는 순서, 남는 드론은 쉬는 자리
export function sceneSlots(scene) {
  const dots = Object.entries(scene.dots).map(([key, color]) => {
    const [c, r] = key.split(',').map(Number);
    return { ...slot(c, r), color };
  });
  dots.sort((a, b) => b.r - a.r || a.c - b.c);
  return [...dots, ...WAITING.slice(0, DRONES - dots.length).map((s) => ({ ...s, color: null }))];
}

// 이동 거리 제곱의 합이 가장 작은 짝짓기(헝가리안 알고리즘).
// 자리 간격이 충분하면 이렇게 짝지은 직선 길은 서로 부딪히지 않는다.
export function matchNearest(from, to) {
  const n = from.length;
  const cost = (i, j) => (from[i].x - to[j].x) ** 2 + (from[i].y - to[j].y) ** 2 + (from[i].z - to[j].z) ** 2;
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const owner = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let j0 = 0;
    const best = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      let delta = Infinity;
      let next = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const reduced = cost(owner[j0] - 1, j - 1) - u[owner[j0]] - v[j];
        if (reduced < best[j]) { best[j] = reduced; way[j] = j0; }
        if (best[j] < delta) { delta = best[j]; next = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[owner[j]] += delta; v[j] -= delta; } else best[j] -= delta;
      }
      j0 = next;
    } while (owner[j0]);
    do {
      owner[j0] = owner[way[j0]];
      j0 = way[j0];
    } while (j0);
  }
  const result = new Array(n);
  for (let j = 1; j <= n; j++) result[owner[j] - 1] = j - 1;
  return result;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// 모두 같은 시각에 출발해 같은 시각에 도착할 때, 가장 가까워지는 순간의 거리를 구한다
export function checkMove(from, to, time) {
  const bad = new Set();
  const fast = new Set();
  const pairs = []; // 부딪힐 위험이 있는 두 드론과 그 순간 { i, j, k: 길을 간 정도, gap }
  let longest = 0;
  for (let i = 0; i < from.length; i++) {
    const d = distance(from[i], to[i]);
    longest = Math.max(longest, d);
    if (d / time > SAFE_SPEED + 1e-6) fast.add(i);
    for (let j = 0; j < i; j++) {
      const p = [from[i].x - from[j].x, from[i].y - from[j].y, from[i].z - from[j].z];
      const m = [to[i].x - to[j].x - p[0], to[i].y - to[j].y - p[1], to[i].z - to[j].z - p[2]];
      const len = m[0] ** 2 + m[1] ** 2 + m[2] ** 2;
      const t = len ? Math.max(0, Math.min(1, -(p[0] * m[0] + p[1] * m[1] + p[2] * m[2]) / len)) : 0;
      const gap = Math.hypot(p[0] + m[0] * t, p[1] + m[1] * t, p[2] + m[2] * t);
      if (gap < SAFE_DISTANCE) {
        pairs.push({ i: j, j: i, k: t, gap });
        bad.add(i);
        bad.add(j);
      }
    }
  }
  const conflicts = pairs.length;
  return { bad, fast, pairs, conflicts, longest, speed: longest / time, safe: conflicts === 0 && fast.size === 0 };
}

// 쇼 전체의 시간표. segments[k]: 드론 i가 start초부터 duration초 동안 from[i] → to[i]
export function planShow(show) {
  const segments = [];
  let time = 0;
  const add = (seg) => {
    segments.push({ ...seg, start: time });
    time += seg.duration;
  };
  const lift = (from, to, type) => {
    const longest = Math.max(...from.map((p, i) => distance(p, to[i])));
    add({ type, from, to, duration: Math.ceil(longest / LIFT_SPEED) });
  };
  // swaps: 번호 순서대로 정한 뒤 손으로 도착 자리를 맞바꾼 드론들 [[i, j], …]
  const go = (from, targets, match, swaps = []) => {
    const order = match === 'order' ? targets.map((_, i) => i) : matchNearest(from, targets);
    if (match === 'order') for (const [i, j] of swaps) [order[i], order[j]] = [order[j], order[i]];
    return order.map((j) => targets[j]);
  };

  let now = go(GROUND, sceneSlots(show.scenes[0]), 'near');
  lift(GROUND, now, 'takeoff');
  const moves = [];
  show.scenes.forEach((scene, k) => {
    if (k > 0) {
      const move = show.moves[k - 1];
      const to = go(now, sceneSlots(scene), move.match, move.swaps);
      const report = checkMove(now, to, move.time);
      moves.push({ from: now, to, report });
      add({ type: 'move', from: now, to, duration: move.time, scene: k });
      now = to;
    }
    add({ type: 'hold', from: now, to: now, duration: scene.hold, scene: k });
  });
  const home = go(now, GROUND, 'near');
  lift(now, home, 'land');

  let travelled = 0;
  for (const s of segments) if (s.from !== s.to) s.from.forEach((p, i) => { travelled += distance(p, s.to[i]); });
  return {
    segments, moves, total: time, travelled,
    empty: show.scenes.findIndex((s) => Object.keys(s.dots).length === 0),
    safe: moves.every((m) => m.report.safe),
  };
}

// 출발과 도착이 부드럽게. 모든 드론이 같은 값을 쓰므로 길 위의 순서는 그대로다
export const ease = (t) => t * t * (3 - 2 * t);
// 길을 k만큼 간 때가 전체 시간의 얼마인지(ease의 반대)
export function easeAt(k) {
  let low = 0;
  let high = 1;
  for (let n = 0; n < 24; n++) {
    const mid = (low + high) / 2;
    if (ease(mid) < k) low = mid;
    else high = mid;
  }
  return high;
}
