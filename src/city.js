import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { StaticBatcher } from './instancing.js';
import { createCityTraffic } from './traffic.js';

// 도심 맵: 5x5 블록. 블록마다 건물을 도로변에 붙여 세워 거리 양쪽에 벽처럼 이어지게 한다.

const BLOCKS = 5;
const CELL = 30;          // 블록 한 변
const TILE = 14;          // 도로 폭(타일 한 변)
const SPACING = CELL + TILE;
const TREE_LINE = 1.2;    // 연석에서 가로수까지
const WALK_LINE = 2.7;    // 연석에서 행인 동선까지
const SETBACK = 4.2;      // 연석에서 건물 앞면까지(인도 폭)
const HALF_LOT = CELL / 2 - SETBACK; // 블록 중심에서 건물 앞면까지

const STATION = [2, 0];
const PLAZAS = [[1, 1], [3, 3]];
// 큰 건물 한 채가 블록을 다 쓰는 곳: [bi, bj, 앞면 방향]. 앞면만 장식이 있어 도심 쪽을 보게 한다
const LANDMARKS = [[0, 2, Math.PI / 2], [4, 1, -Math.PI / 2], [2, 3, Math.PI], [0, 4, Math.PI / 2]];
const COURTYARDS = [[3, 0], [1, 3], [4, 3]];        // 안쪽에 온실이 있는 블록

const TINTS = [
  [1, 1, 1], [1.25, 1.12, 0.95], [0.85, 0.92, 1.1], [1.35, 1.3, 1.2], [0.8, 0.78, 0.76], [1.15, 0.95, 0.85],
].map(([r, g, b]) => new THREE.Color(r, g, b));

const FILES = [
  'big-building', 'brown-building', 'building-green', 'building-red-corner', 'building-red', 'pizza-corner', 'greenhouse',
  'road-bits', 'tree', 'bench', 'traffic-light', 'mailbox', 'trash-can', 'fire-hydrant', 'bus-stop', 'planter', 'atm',
  'billboard', 'flower-pot', 'power-box', 'stop-sign', 'cone',
  'car', 'van', 'bus', 'motorcycle', 'pickup-truck', 'suv', 'police-car',
];

// 매번 같은 도시가 나오도록 시드를 고정한 난수
function seededRandom(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sizeOf = (obj) => new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
const has = (list, bi, bj) => list.some(([a, b]) => a === bi && b === bj);

export async function buildCityMap({ scene, assetUrl, collisionBoxes, wrapNormalized, wrapRescaled }) {
  const loader = new GLTFLoader();
  const loaded = await Promise.all(
    FILES.map((f) => loader.loadAsync(assetUrl(`assets/city/${f}.glb`)).then((g) => g.scene))
  );
  const raw = Object.fromEntries(FILES.map((f, i) => [f, loaded[i]]));
  const rand = seededRandom(20261224);
  const range = (lo, hi) => lo + rand() * (hi - lo);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const batch = new StaticBatcher(scene);

  // ---- 격자 ----
  const lines = Array.from({ length: BLOCKS + 1 }, (_, i) => (i - BLOCKS / 2) * SPACING);
  const cityMin = lines[0] - TILE / 2;
  const cityMax = lines[BLOCKS] + TILE / 2;
  const blockCenter = (bi, bj) => ({ x: (lines[bi] + lines[bi + 1]) / 2, z: (lines[bj] + lines[bj + 1]) / 2 });

  // ---- 도로 ----
  const roadScale = TILE / Math.max(sizeOf(raw['road-bits'].getObjectByName('road_straight')).x, 1e-6);
  const road = {};
  for (const name of ['road_straight', 'road_junction', 'road_corner', 'road_tsplit', 'road_straight_crossing']) {
    road[name] = wrapRescaled(raw['road-bits'].getObjectByName(name).clone(true), roadScale);
  }
  // 연석 윗면을 인도 높이(y=0)에 맞추면 아스팔트는 그만큼 아래로 내려간다
  const curbTop = batch.flat(road.road_straight).bounds.max.y;
  road.road_straight.updateMatrixWorld(true);
  const hit = new THREE.Raycaster(new THREE.Vector3(2, 10, 1), new THREE.Vector3(0, -1, 0))
    .intersectObject(road.road_straight, true)[0];
  const tileY = -curbTop;
  const roadY = hit ? hit.point.y - curbTop : tileY;

  const layRoad = (name, x, z, rotY, scaleZ = 1) => batch.add(road[name], x, tileY, z, rotY, { scaleZ, shadow: false });

  lines.forEach((x, i) => lines.forEach((z, j) => {
    const west = i === 0;
    const east = i === BLOCKS;
    const north = j === 0;
    const south = j === BLOCKS;
    if ((west || east) && (north || south)) {
      const rot = west ? (north ? 0 : Math.PI / 2) : (north ? -Math.PI / 2 : Math.PI);
      layRoad('road_corner', x, z, rot);
    } else if (west || east || north || south) {
      const rot = west ? 0 : east ? Math.PI : north ? -Math.PI / 2 : Math.PI / 2;
      layRoad('road_tsplit', x, z, rot);
    } else {
      layRoad('road_junction', x, z, 0);
    }
  }));
  // 교차로 사이 30m: 횡단보도 - 직선 - 횡단보도 (타일은 기본이 Z축 방향)
  for (const line of lines) {
    for (let b = 0; b < BLOCKS; b++) {
      const mid = (lines[b] + lines[b + 1]) / 2;
      for (const k of [-1, 0, 1]) {
        const name = k === 0 ? 'road_straight' : 'road_straight_crossing';
        layRoad(name, line, mid + k * 10, 0, 10 / TILE);
        layRoad(name, mid + k * 10, line, Math.PI / 2, 10 / TILE);
      }
    }
  }

  // ---- 지면: 도시 바깥 풀밭 + 블록별 인도 바닥 ----
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400),
    new THREE.MeshStandardMaterial({ color: 0x5f8f56, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = tileY - 0.3;
  ground.receiveShadow = true;
  scene.add(ground);
  collisionBoxes.push(new THREE.Box3(new THREE.Vector3(-700, -20, -700), new THREE.Vector3(700, 0, 700)));

  const paving = new THREE.MeshStandardMaterial({ color: 0xa9a59b, roughness: 1 });
  const lawn = new THREE.MeshStandardMaterial({ color: 0x6f9e5e, roughness: 1 });
  const addSlab = (x, z, w, d, material, y = 0) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    scene.add(mesh);
  };

  // ---- 모델 크기 맞추기 ----
  // 건물은 높이 1로 맞춰 두고, 놓을 때 필요한 폭에 맞춰 키운다
  const b = {};
  for (const [key, file] of [
    ['big', 'big-building'], ['brown', 'brown-building'], ['green', 'building-green'],
    ['redCorner', 'building-red-corner'], ['red', 'building-red'], ['pizzaCorner', 'pizza-corner'],
  ]) {
    const obj = wrapNormalized(raw[file], 1, 'y');
    const size = sizeOf(obj);
    b[key] = { obj, w: size.x, d: size.z };
  }
  const greenhouse = wrapNormalized(raw.greenhouse, 5, 'y');

  const prop = (file, height) => wrapNormalized(raw[file], height, 'y');
  const tree = prop('tree', 5.6);
  const bench = prop('bench', 1);
  const trafficLight = prop('traffic-light', 5);
  const busStop = prop('bus-stop', 2.6);
  const billboard = prop('billboard', 5);
  const smallProps = [
    prop('mailbox', 1.2), prop('trash-can', 1), prop('fire-hydrant', 0.8), prop('planter', 0.9),
    prop('atm', 1.7), prop('flower-pot', 0.7), prop('power-box', 1.1), bench,
  ];
  // 오토바이만 앞이 -Z라서 다른 차와 같은 방향(+Z)으로 돌려놓는다
  raw.motorcycle.rotation.y += Math.PI;
  const vehicles = {
    car: prop('car', 1.5), van: prop('van', 2), bus: prop('bus', 3), motorcycle: prop('motorcycle', 1.2),
    pickup: prop('pickup-truck', 1.8), suv: prop('suv', 1.9), police: prop('police-car', 1.5),
  };

  // ---- 건물 ----
  const addBuilding = (def, x, z, rotY, scale, stretch) => {
    const bounds = batch.add(def.obj, x, 0, z, rotY, {
      scale, scaleY: stretch, tint: pick(TINTS), chunked: true, shadow: false,
    });
    collisionBoxes.push(bounds);
    batch.addShadowBox(bounds);
  };

  // 앞면이 rotY 방향을 보는 건물들을 한 줄로 붙여 세운다.
  // origin에서 앞면까지의 거리가 front, 줄 전체 길이가 length가 되도록 크기를 맞춘다.
  const addRow = (origin, rotY, front, length, defs) => {
    const scale = length / defs.reduce((sum, d) => sum + d.w, 0);
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    let cursor = -length / 2;
    let depth = 0;
    for (const def of defs) {
      const lx = cursor + (def.w * scale) / 2;
      const lz = front - (def.d * scale) / 2;
      cursor += def.w * scale;
      depth = Math.max(depth, def.d * scale);
      addBuilding(def, origin.x + lx * cos + lz * sin, origin.z - lx * sin + lz * cos, rotY, scale, range(0.85, 1.4));
    }
    return depth;
  };
  // 모퉁이 건물은 두 면에 가게가 있어 줄의 양 끝에 둔다
  const ROW_TYPES = [
    () => [b.redCorner, b.green, b.pizzaCorner],
    () => [b.redCorner, b.red, b.pizzaCorner],
    () => [b.brown, b.red],
    () => [b.green, b.brown],
    () => [b.green, b.red],
  ];

  // ---- 거리 소품: 블록 네 변의 연석을 따라 가로수와 소품을 번갈아 둔다 ----
  const addStreetSide = (c, rotY, keepClear) => {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const lz = CELL / 2 - TREE_LINE;
    const place = (template, lx, opts) => {
      if (Math.abs(lx) < keepClear) return;
      batch.add(template, c.x + lx * cos + lz * sin, 0, c.z - lx * sin + lz * cos, opts.rot ?? rotY, opts);
    };
    for (const lx of [-8.5, 0, 8.5]) {
      place(tree, lx + range(-0.6, 0.6), { rot: range(0, Math.PI * 2), scale: range(0.85, 1.2) });
    }
    for (const lx of [-4.2, 4.2]) {
      if (rand() < 0.12) place(busStop, lx, {});
      else if (rand() < 0.75) place(pick(smallProps), lx, { shadow: false });
    }
    // 신호등은 모델이 무거워 교차로마다 대각선 두 곳에만 세운다
    if (rotY === 0 || rotY === Math.PI) place(trafficLight, CELL / 2 - TREE_LINE, { shadow: false });
  };

  const SIDES = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const plazas = [];
  let station = null;

  for (let bi = 0; bi < BLOCKS; bi++) {
    for (let bj = 0; bj < BLOCKS; bj++) {
      const c = blockCenter(bi, bj);
      const isStation = bi === STATION[0] && bj === STATION[1];
      const isPlaza = has(PLAZAS, bi, bj);
      addSlab(c.x, c.z, CELL, CELL, isPlaza ? lawn : paving);

      // 출발지와 광장은 드나들기 쉽도록 변의 가운데를 비운다
      for (const rot of SIDES) addStreetSide(c, rot, isStation ? 12 : isPlaza ? 7 : 0);

      if (isStation) {
        station = c;
      } else if (isPlaza) {
        plazas.push(c);
        addSlab(c.x, c.z, 15, 15, paving, 0.015);
        for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          batch.add(tree, c.x + sx * 10.5, 0, c.z + sz * 10.5, range(0, 6), { scale: 1.2 });
          batch.add(bench, c.x + sx * 7, 0, c.z + sz * 4, sx > 0 ? -Math.PI / 2 : Math.PI / 2);
        }
        batch.add(billboard, c.x + 11.5, 0, c.z - 6, -Math.PI / 2);
      } else if (has(LANDMARKS, bi, bj)) {
        addRow(c, LANDMARKS.find(([i, j]) => i === bi && j === bj)[2], HALF_LOT, HALF_LOT * 2, [b.big]);
      } else {
        const south = addRow(c, 0, HALF_LOT, HALF_LOT * 2, pick(ROW_TYPES)());
        const north = addRow(c, Math.PI, HALF_LOT, HALF_LOT * 2, pick(ROW_TYPES)());
        // 남은 가운데 틈을 동서쪽 건물로 메운다
        const gap = HALF_LOT * 2 - south - north;
        const mid = { x: c.x, z: c.z + (north - south) / 2 };
        if (has(COURTYARDS, bi, bj)) {
          collisionBoxes.push(batch.add(greenhouse, mid.x, 0, mid.z));
          for (const sx of [-1, 1]) batch.add(tree, mid.x + sx * 8, 0, mid.z, range(0, 6));
        } else {
          addRow(mid, Math.PI / 2, HALF_LOT, gap, [b.brown]);
          addRow(mid, -Math.PI / 2, HALF_LOT, gap, [b.brown]);
        }
      }
    }
  }

  // ---- 외곽: 도시가 뚝 끊겨 보이지 않게 바깥 도로 너머에도 한 줄 세운다 ----
  const edge = cityMax;
  const outer = edge + SETBACK;
  for (const rot of SIDES) {
    // 삼각함수 오차(1e-16)가 남지 않게 정수로 맞춘다
    const cos = Math.round(Math.cos(rot));
    const sin = Math.round(Math.sin(rot));
    // 바깥 인도
    addSlab(sin * (edge + 10), cos * (edge + 10), sin ? 20 : edge * 2 + 40, sin ? edge * 2 : 20, paving);
    const pieces = 9;
    const length = (edge * 2) / pieces;
    for (let k = 0; k < pieces; k++) {
      const along = -edge + length * (k + 0.5);
      // 안쪽(도로)을 바라보도록 반대로 돌려 세운다
      const origin = { x: along * cos - outer * sin, z: -along * sin - outer * cos };
      addRow(origin, rot, 0, length, rand() < 0.5 ? [b.brown, b.green] : [b.green, b.brown]);
    }
  }

  // ---- 갓길 주차 (노란 선과 연석 사이) ----
  const PARK_OFFSET = TILE * 0.37;
  const parkable = [vehicles.car, vehicles.suv, vehicles.van, vehicles.car];
  const park = (x, z, rotY) => {
    batch.addShadowBox(batch.add(pick(parkable), x, roadY, z, rotY, { shadow: false }));
  };
  for (const line of lines) {
    for (let s = 0; s < BLOCKS; s++) {
      const mid = (lines[s] + lines[s + 1]) / 2;
      for (const dir of [1, -1]) {
        if (rand() < 0.3) park(line - dir * PARK_OFFSET, mid + range(-3, 3), dir > 0 ? 0 : Math.PI);
        if (rand() < 0.3) park(mid + range(-3, 3), line + dir * PARK_OFFSET, dir * Math.PI / 2);
      }
    }
  }

  batch.build();

  const traffic = await createCityTraffic({
    scene, assetUrl, lines, laneOffset: TILE * 0.15, walkOffset: TILE / 2 + WALK_LINE, roadHalf: TILE / 2, roadY,
    rangeMin: cityMin + 5, rangeMax: cityMax - 5, vehicleTemplates: Object.values(vehicles),
  });

  return { station, plazas, traffic };
}
