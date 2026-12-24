import { isNumber } from './dom.js';
import { COLS, patternDots } from './showPlan.js';

// 드론 쇼 과제: 할 일을 작은 단계로 나누고, 단계마다 점점 자세해지는 힌트를 둔다.
// 단계의 함수는 모두 c = { show, plan, view, looked, pair: 두 드론을 살펴보는 중 } 을 받는다.
//   done  이 단계를 마쳤는지      text  지금 할 일(머리글 아래)
//   hints 힌트 목록 { text, point: 짚어 줄 버튼, mark: 모눈에 표시할 곳 }
//   stop  마치지 않고 공연을 누르면 보여 줄 말    view  그때 옮겨 갈 화면

export const sceneOf = (id, hold = 4) => ({ dots: id ? patternDots(id) : {}, hold });
export const MISSING = ['3,11', '14,11', '2,8', '13,6', '6,4'];

const say = (key) => `(${key.replace(',', ', ')})`;
const missing = (c) => MISSING.filter((key) => !c.show.scenes[0].dots[key]);
const extra = (c) => {
  const goal = patternDots('heart');
  return Object.keys(c.show.scenes[0].dots).filter((key) => !goal[key]);
};
const cellOf = (key) => key.split(',').map(Number);

const findCell = (key) => {
  const [col, row] = cellOf(key);
  return [
    { text: `${say(key)}에서 앞의 수는 ${col}${isNumber(col)}. 모눈 아래쪽 숫자에서 ${col}번 줄을 찾으세요.`, mark: { col } },
    { text: `뒤의 수는 ${row}${isNumber(row)}. ${col}번 줄을 따라 ${row}까지 올라가면 두 노란 줄이 만나요.`, mark: { col, row } },
    { text: `노란 네모 칸이 ${say(key)}${isNumber(row)}. 여기에 점을 찍으세요.`, mark: { cell: [col, row] } },
  ];
};

const PERFORM = {
  label: '공연하기', text: '준비가 다 됐어요. 공연 시작을 눌러 밤하늘에 띄워 보세요.',
  done: () => false,
  hints: () => [{ text: '오른쪽 위의 ‘공연 시작’을 누르세요.', point: 'play' }],
};

const conflicts = (c, k) => c.plan.moves[k].report.conflicts;
const inMove = (c, k) => c.view.move === k;
const fixAll = (k) => (c) => (inMove(c, k) ? [
  { text: `아직 ${conflicts(c, k)}쌍이 남았어요. 한 쌍씩 고치면 오래 걸려요. 48대를 한꺼번에 짝지을 방법이 있을까요?` },
  { text: '바뀌는 시간을 늘려도 지나가는 길은 그대로라 부딪힘은 없어지지 않아요. 자리를 정하는 방법을 바꿔야 해요.' },
  { text: '‘가까운 자리로’를 누르세요. 컴퓨터가 48대의 길이 짧아지게 짝을 지어 줘요.', point: 'near' },
] : [{ text: `아래쪽 띠에서 장면 ${k + 1}, ${k + 2} 사이에 있는 칸을 누르세요.`, point: `move${k}` }]);

const half = (c, left, color) => Object.entries(c.show.scenes[1].dots)
  .every(([key, now]) => (cellOf(key)[0] <= COLS / 2) !== left || now === color);
const paintHalf = (left, color, name) => (c) => (c.view.scene === 1 ? [
  { text: `모눈 아래 숫자 ${left ? '1부터 8' : '9부터 16'}까지가 ${left ? '왼쪽' : '오른쪽'} 절반이에요.`, mark: { cols: left ? [1, 8] : [9, 16] } },
  { text: `${name}을 고르고, 점 위를 누른 채 쭉 그으면 색이 이어서 바뀌어요.`, mark: { cols: left ? [1, 8] : [9, 16] }, point: `color-${color}` },
] : [{ text: '아래에서 장면 2를 누르세요. 장면 1은 그대로 두어요.', point: 'scene1' }]);

export const MISSIONS = [
  {
    id: 'dots', title: '좌표로 그림 채우기', note: '드론 한 대가 점 하나',
    learned: '드론 한 대가 점 하나가 되고, 점의 자리는 (가로, 세로) 두 수로 정해요.',
    make() {
      const scene = sceneOf('heart', 5);
      for (const key of MISSING) delete scene.dots[key];
      return { scenes: [scene], moves: [] };
    },
    steps: [
      {
        label: '(3, 11) 찍기', text: '하트에서 드론 5대가 빠졌어요. 먼저 (3, 11)에 점을 찍으세요. 오른쪽으로 3, 위로 11이에요.',
        done: (c) => !missing(c).includes('3,11'),
        hints: () => findCell('3,11'),
        stop: () => '아직 빈자리가 있어요. (3, 11)부터 찍어 보세요.', view: { scene: 0 },
      },
      {
        label: '나머지 네 자리', text: '같은 방법으로 나머지 자리도 채우세요. 오른쪽 목록에서 초록색이 되면 맞은 거예요.',
        done: (c) => !missing(c).length && !extra(c).length,
        target: (c) => missing(c)[0] || extra(c)[0],
        hints(c) {
          if (missing(c).length) return findCell(missing(c)[0]);
          const key = extra(c)[0];
          return [{ text: `${say(key)}에 하트에 없는 점이 있어요. 지우개를 고르고 그 점을 누르세요.`, mark: { cell: cellOf(key) }, point: 'eraser' }];
        },
        stop: (c) => (missing(c).length
          ? `아직 ${missing(c).length}자리가 비었어요. 오른쪽 좌표를 다시 보세요.`
          : `${say(extra(c)[0])}에 하트에 없는 점이 있어요. 지우개로 지워 주세요.`),
        view: { scene: 0 },
      },
      PERFORM,
    ],
  },
  {
    id: 'speed', title: '알맞은 시간 정하기', note: '거리 ÷ 시간 = 빠르기',
    learned: '빠르기는 거리 ÷ 시간이에요. 모두 같은 시각에 도착하니까, 가장 멀리 가는 드론에 맞춰 시간을 정해요.',
    make: () => ({ scenes: [sceneOf('heart'), sceneOf('star')], moves: [{ time: 1, match: 'near' }] }),
    open: { move: 0 },
    steps: [
      {
        label: '시간 1초 늘려 보기', text: '하트가 별로 바뀌는 시간이 1초뿐이에요. 1초 늘리면 빠르기가 어떻게 달라지는지 보세요.',
        done: (c) => c.show.moves[0].time >= 2,
        hints: (c) => (inMove(c, 0) ? [
          { text: '주황색 계산을 보세요. 12m를 1초 만에 가서 1초에 12m예요. 시간이 길어지면 이 수는 어떻게 될까요?' },
          { text: '‘바뀌는 시간’ 옆의 +를 누르세요.', point: 'plus' },
        ] : [{ text: '아래쪽 띠에서 장면 1, 2 사이에 있는 칸을 누르세요.', point: 'move0' }]),
      },
      {
        label: '1초에 5m 아래로', text: '드론은 1초에 5m까지 안전해요. 가장 멀리 가는 드론도 안전해지는 시간을 찾으세요.',
        done: (c) => c.plan.safe,
        hints: (c) => (inMove(c, 0) ? [
          { text: '12 ÷ 2 = 6이라 아직 5보다 커요. 12를 얼마로 나누면 5보다 작아질까요?' },
          { text: '12 ÷ 3 = 4예요. 바뀌는 시간을 3초로 맞추세요.', point: 'plus' },
        ] : [{ text: '아래쪽 띠에서 장면 1, 2 사이에 있는 칸을 누르세요.', point: 'move0' }]),
      },
      PERFORM,
    ],
  },
  {
    id: 'cross', title: '부딪힘 없애기', note: '자리를 나누는 방법',
    learned: '길이 엇갈리는 두 드론은 도착 자리를 맞바꾸면 돼요. 48대를 모두 이렇게 짝지은 것이 ‘가까운 자리로’예요.',
    make: () => ({
      scenes: [sceneOf('heart'), sceneOf('star'), sceneOf('smile')],
      moves: [{ time: 5, match: 'order' }, { time: 5, match: 'order' }],
    }),
    open: { move: 0 },
    steps: [
      {
        label: '부딪히는 순간 찾기', text: '번호 순서대로 자리를 정했더니 길이 엇갈려요. 어떤 드론끼리 언제 부딪히는지 찾아보세요.',
        done: (c) => c.looked || !conflicts(c, 0),
        hints: (c) => (inMove(c, 0) ? [
          { text: '빨간 선이 부딪힐 위험이 있는 길이에요. 빨간 동그라미가 나타나는 곳을 보세요.' },
          { text: '‘부딪히는 순간 보기’를 누르면 그 순간에 멈춰서 보여 줘요.', point: 'moment' },
        ] : [{ text: '아래쪽 띠에서 장면 1, 2 사이에 있는 칸을 누르세요.', point: 'move0' }]),
      },
      {
        label: '자리 맞바꿔 보기', text: '두 드론이 서로를 가로질러 가요. 도착 자리를 맞바꾸면 어떻게 될까요?',
        done: (c) => !!c.show.moves[0].swaps?.length || !conflicts(c, 0),
        hints: (c) => (c.pair ? [
          { text: '초록 점선이 도착 자리를 맞바꾼 길이에요. 두 점선도 서로 만나나요?' },
          { text: '‘두 드론 자리 맞바꾸기’를 누르세요.', point: 'swap' },
        ] : inMove(c, 0) ? [{ text: '‘부딪히는 순간 보기’를 눌러 두 드론을 먼저 고르세요.', point: 'moment' }] : [{ text: '아래쪽 띠에서 장면 1, 2 사이에 있는 칸을 누르세요.', point: 'move0' }]),
      },
      {
        label: '1 → 2 모두 고치기', text: '두 대는 고쳤지만 아직 많이 남았어요. 48대를 한꺼번에 고칠 방법을 찾으세요.',
        done: (c) => !conflicts(c, 0), hints: fixAll(0),
      },
      {
        label: '2 → 3 고치기', text: '이제 아래쪽 띠에서 장면 2, 3 사이 칸을 눌러, 그곳의 부딪힘도 없애 보세요.',
        done: (c) => !conflicts(c, 1), hints: fixAll(1),
      },
      PERFORM,
    ],
  },
  {
    id: 'color', title: '제자리에서 색 바꾸기', note: '움직이지 않고 불빛만',
    learned: '드론은 제자리에 있어도 불빛 색을 바꿀 수 있어요. 움직이는 거리가 0m라 금방 바꿔도 안전해요.',
    recolor: true, // 점을 더하거나 지우지 않고 색만 바꾼다
    make: () => ({ scenes: [sceneOf('heart', 3), sceneOf('heart', 4)], moves: [{ time: 5, match: 'near' }] }),
    open: { scene: 1 },
    steps: [
      {
        label: '왼쪽 절반 노랑', text: '장면 1과 2는 같은 하트예요. 장면 2에서 왼쪽 절반(가로 1~8)을 노랑으로 바꾸세요.',
        done: (c) => half(c, true, 'y'), hints: paintHalf(true, 'y', '노랑'),
        stop: () => '장면 2의 왼쪽 절반을 모두 노랑으로 바꿔 주세요.', view: { scene: 1 },
      },
      {
        label: '오른쪽 절반 파랑', text: '이번에는 오른쪽 절반(가로 9~16)을 파랑으로 바꾸세요.',
        done: (c) => half(c, false, 'b'), hints: paintHalf(false, 'b', '파랑'),
        stop: () => '장면 2의 오른쪽 절반을 모두 파랑으로 바꿔 주세요.', view: { scene: 1 },
      },
      {
        label: '1초 만에 바꾸기', text: '색만 바뀌면 드론은 얼마나 움직일까요? 바뀌는 시간을 1초로 줄여도 안전한지 확인하세요.',
        done: (c) => c.show.moves[0].time === 1,
        hints: (c) => (inMove(c, 0) ? [
          { text: '‘가장 멀리 가는 드론’이 0m예요. 0 ÷ 1은 얼마일까요?' },
          { text: '‘바뀌는 시간’ 옆의 −를 눌러 1초로 맞추세요.', point: 'minus' },
        ] : [{ text: '아래쪽 띠에서 장면 1, 2 사이에 있는 칸을 누르세요.', point: 'move0' }]),
        stop: () => '바뀌는 시간을 1초로 줄여 보세요. 움직이지 않으니 안전해요.', view: { move: 0 },
      },
      PERFORM,
    ],
  },
];
