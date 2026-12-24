import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { StaticBatcher } from './instancing.js';
import { loadTrainingTerrain } from './terrain.js';
import { wrapNormalized } from './normalize.js';
import * as props from './farmProps.js';

// 농장 맵. 출발은 마당(원점)이고 +Z 쪽에 밭 세 곳이 나란히 있다.
// 화면에서 오른쪽은 -X 방향이다.

export const CELL = 0.5; // 뿌린 양을 기록하는 칸의 크기(m)
export const YARD_PAD = { x: 0, z: 0, radius: 4.5 };

// 밭의 칸 (x, z)가 작물이 자라는 자리인지 — keep이 false면 밭이 아니다
export const FIELDS = [
  {
    id: 'square', name: '네모 논', crop: 'rice', rowGap: 0.75, plantGap: 0.6,
    minX: -12, maxX: 12, minZ: 19, maxZ: 49,
    keep: () => true, obstacles: [],
  },
  {
    id: 'corner', name: 'ㄱ자 밭', crop: 'cabbage', rowGap: 1, plantGap: 0.9,
    minX: 32, maxX: 64, minZ: 20, maxZ: 52,
    keep: (x, z) => !(x > 48 && z < 36), obstacles: [],
  },
  {
    id: 'trees', name: '나무 밭', crop: 'bean', rowGap: 1, plantGap: 0.85,
    minX: -64, maxX: -32, minZ: 20, maxZ: 50,
    keep: () => true,
    obstacles: [
      { kind: 'tree', x: -46, z: 37, radius: 3.4 },
      { kind: 'pole', x: -56, z: 27, radius: 1.1 },
      { kind: 'pole', x: -56, z: 45, radius: 1.1 },
    ],
  },
];

const CROP_COLORS = {
  // [영양이 부족한 색, 비료를 받은 색]
  rice: [new THREE.Color(0xc9b95c), new THREE.Color(0x4fb331)],
  cabbage: [new THREE.Color(0xc3bd73), new THREE.Color(0x5cbf45)],
  bean: [new THREE.Color(0xb3a552), new THREE.Color(0x3a9a34)],
};

const seeded = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// 작물 재질: 바람에 살랑이고, 드론이 낮게 지나가면 바깥으로 눕는다
function createCropMaterial(uniforms) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `uniform float uTime;\nuniform vec4 uWash;\n${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      `
      vec4 cropWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
      float bend = position.y * position.y;
      cropWorld.x += sin(uTime * 1.7 + cropWorld.x * 0.35 + cropWorld.z * 0.2) * 0.12 * bend;
      vec2 away = cropWorld.xz - uWash.xy;
      float dist = length(away) + 0.001;
      float push = uWash.z * smoothstep(3.6, 0.6, dist) * (0.75 + 0.25 * sin(uTime * 23.0 + dist * 5.0));
      cropWorld.xz += away / dist * push * bend * 1.1;
      cropWorld.y -= push * bend * 0.45;
      vec4 mvPosition = viewMatrix * cropWorld;
      gl_Position = projectionMatrix * mvPosition;
      `
    );
  };
  return material;
}

export async function buildFarmMap({ scene, assetUrl, collisionBoxes }) {
  const rand = seeded(20261224);
  const batch = new StaticBatcher(scene);
  const uniforms = { uTime: { value: 0 }, uWash: { value: new THREE.Vector4(0, 0, 0, 0) } };
  const cropMaterial = createCropMaterial(uniforms);
  const plantGeometry = Object.fromEntries(Object.entries(props.PLANTS).map(([k, make]) => [k, make()]));

  loadTrainingTerrain(scene, assetUrl);
  collisionBoxes.push(new THREE.Box3(new THREE.Vector3(-400, -20, -400), new THREE.Vector3(400, 0, 400)));

  const solid = (x, z, halfX, halfZ, height) => collisionBoxes.push(new THREE.Box3(
    new THREE.Vector3(x - halfX, 0, z - halfZ), new THREE.Vector3(x + halfX, height, z + halfZ)
  ));

  // ---- 바닥: 마당, 농로, 물길 ----
  function slab(minX, maxX, minZ, maxZ, y, material) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(maxX - minX, maxZ - minZ), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((minX + maxX) / 2, y, (minZ + maxZ) / 2);
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }
  const speckled = (base, spots, repeatX, repeatZ) => {
    const map = canvasTexture(256, 256, (c, w, h) => {
      c.fillStyle = base;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        c.fillStyle = spots[i % spots.length];
        c.globalAlpha = 0.35;
        c.fillRect(rand() * w, rand() * h, 1 + rand() * 4, 1 + rand() * 4);
      }
    });
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeatX, repeatZ);
    return new THREE.MeshStandardMaterial({ map, roughness: 1 });
  };
  const dirt = ['#b08d60', '#8c6b45', '#c2a273'];
  slab(-31, 31, -15, 12, 0.03, speckled('#a48258', dirt, 8, 4));
  const lane = '#c9c4b6';
  const laneSpots = ['#b5b0a2', '#dad6c9', '#a39e90'];
  slab(-112, 112, 12, 16, 0.05, speckled(lane, laneSpots, 40, 1));
  slab(-112, 112, 57, 61, 0.05, speckled(lane, laneSpots, 40, 1));
  for (const x of [-25, 19]) slab(x, x + 3.6, 16, 118, 0.045, speckled(lane, laneSpots, 1, 18));
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa7a59c, roughness: 1 });
  const water = new THREE.MeshStandardMaterial({ color: 0x4f9fc4, roughness: 0.15, metalness: 0.1 });
  for (const x of [-18, 26.5]) {
    slab(x - 1.1, x + 1.1, 16, 57, 0.06, concrete);
    slab(x - 0.7, x + 0.7, 16, 57, 0.075, water);
  }

  // ---- 건물과 물건 ----
  const place = (template, x, z, rotY = 0, opts) => batch.add(template, x, 0, z, rotY, opts);
  const barn = props.barn();
  place(barn, -21, -5, 0);
  solid(-21, -5, 6.4, 7.4, 7.6);
  place(props.farmhouse(), 21, -5, 0);
  solid(21, -4.6, 6.2, 4.4, 5.4);
  place(props.waterTank(), -11.5, -9);
  solid(-11.5, -9, 1.2, 1.2, 4);
  const sacks = props.sackPallet();
  place(sacks, -11.5, -4.5, 0.1);
  place(sacks, -11.8, -1.9, -0.08);
  place(props.tractor(), 10.5, -8, 0.7);
  solid(10.5, -8, 1.6, 1.6, 2.8);
  const vinyl = props.vinylHouse(20);
  for (const [x, z] of [[41, -6], [49, -6], [57, -6]]) {
    place(vinyl, x, z, 0);
    solid(x, z, 2.9, 10.2, 2.9);
  }
  place(props.pavilion(), 56, 27.5, 0.2); // ㄱ자 밭의 빈 모퉁이
  solid(56, 27.5, 2.2, 2.2, 4.4);
  const bale = props.baleRoll();
  for (const [x, z, r] of [[-38, 5, 0.3], [-40.4, 6.2, 1.1], [-43, 4.6, 0.1], [-39.6, 3.2, 0.8], [15, 64.5, 0.5]]) place(bale, x, z, r);
  const scarecrow = props.scarecrow();
  for (const [x, z, r] of [[14.2, 47, 0.4], [30, 50, -0.3], [-30.3, 48, 0.2], [40, 74, 0], [-8, 80, 0.5]]) place(scarecrow, x, z, r + Math.PI);

  // 전봇대와 전선. 나무 밭 안의 두 개도 같은 줄에 이어진다
  const pole = props.powerPole();
  const poleSpots = [[-56, 9], [-56, 27], [-56, 45], [-56, 66], [-56, 90], [-56, 114]];
  const wirePoints = [];
  poleSpots.forEach(([x, z], i) => {
    place(pole, x, z);
    solid(x, z, 0.35, 0.35, props.POLE_HEIGHT);
    if (i === 0) return;
    const [px, pz] = poleSpots[i - 1];
    for (const dx of [-1.05, 0, 1.05]) {
      for (let s = 0; s < 10; s++) {
        for (const t of [s / 10, (s + 1) / 10]) {
          const sag = 4 * t * (1 - t) * 0.7;
          wirePoints.push(px + (x - px) * t + dx, props.POLE_HEIGHT - 0.25 - sag, pz + (z - pz) * t);
        }
      }
    }
  });
  const wires = new THREE.BufferGeometry();
  wires.setAttribute('position', new THREE.Float32BufferAttribute(wirePoints, 3));
  scene.add(new THREE.LineSegments(wires, new THREE.LineBasicMaterial({ color: 0x2b2f34 })));

  // ---- 나무 ----
  const treeSource = (await new GLTFLoader().loadAsync(assetUrl('assets/city/tree.glb'))).scene;
  const tree = wrapNormalized(treeSource, 6, 'y');
  const treeTints = [0xffffff, 0xe8f2c8, 0xd2e8c4, 0xf6e7b8].map((c) => new THREE.Color(c));
  const plantTree = (x, z, scale) => place(tree, x, z, rand() * Math.PI * 2, {
    scale, tint: treeTints[Math.floor(rand() * treeTints.length)], chunked: true,
  });
  for (let i = 0; i < 150; i++) {
    const a = rand() * Math.PI * 2;
    const r = 1 + rand() * 0.5;
    plantTree(Math.cos(a) * 128 * r, 48 + Math.sin(a) * 112 * r, 0.9 + rand() * 1.1);
  }
  for (let x = -34; x <= 66; x += 7.5) plantTree(x + rand() * 3, -20 - rand() * 6, 0.8 + rand() * 0.6);
  for (const f of FIELDS) {
    for (const o of f.obstacles) {
      if (o.kind !== 'tree') continue;
      place(tree, o.x, o.z, 0.4, { scale: 1.45 });
      solid(o.x, o.z, 2.2, 2.2, 8.5);
    }
  }

  // ---- 작물 ----
  const dummy = new THREE.Object3D();
  function plantCrops(crop, spots, color) {
    const mesh = new THREE.InstancedMesh(plantGeometry[crop], cropMaterial, spots.length);
    spots.forEach(([x, z], i) => {
      dummy.position.set(x, 0.05, z);
      dummy.rotation.y = rand() * Math.PI * 2;
      dummy.scale.setScalar(0.85 + rand() * 0.3);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color);
    });
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
    return mesh;
  }
  const soilMaterial = (crop, w, d, rowGap) => new THREE.MeshStandardMaterial({
    roughness: crop === 'rice' ? 0.55 : 1,
    map: canvasTexture(Math.min(1024, Math.round(w * 24)), Math.min(1024, Math.round(d * 24)), (c, cw, ch) => {
      c.fillStyle = crop === 'rice' ? '#7b7a5a' : '#80593a';
      c.fillRect(0, 0, cw, ch);
      // 이랑: 줄마다 밝은 능선과 어두운 고랑
      const step = (rowGap / w) * cw;
      for (let x = step / 2; x < cw; x += step) {
        c.fillStyle = crop === 'rice' ? 'rgba(150,160,130,0.35)' : 'rgba(170,122,82,0.7)';
        c.fillRect(x - step * 0.28, 0, step * 0.56, ch);
      }
    }),
  });

  // 장식용 밭: 이미 잘 자란 초록 들판이라, 비료가 필요한 노란 밭이 눈에 띈다
  const patches = [
    [-12, 16, 63, 88, 'rice', 0x7fb93f], [-12, 16, 91, 116, 'rice', 0x5f9f3a],
    [26, 62, 63, 84, 'cabbage', 0x5fae49], [26, 62, 87, 116, 'rice', 0x86b844],
    [-52, -28, 63, 90, 'rice', 0x6fae3c], [-52, -28, 93, 116, 'bean', 0x4d9440],
    [70, 104, 19, 55, 'rice', 0x7db540], [-104, -70, 19, 55, 'cabbage', 0x68b552],
    [-104, -62, 63, 100, 'rice', 0x69a63b], [68, 104, 63, 100, 'bean', 0x4a8f3f],
  ];
  const ridge = new THREE.MeshStandardMaterial({ color: 0x5f8f3c, roughness: 1 });
  const borders = (minX, maxX, minZ, maxZ) => ridges([
    [minX - 1, maxX + 1, minZ - 1, minZ], [minX - 1, maxX + 1, maxZ, maxZ + 1],
    [minX - 1, minX, minZ, maxZ], [maxX, maxX + 1, minZ, maxZ],
  ]);
  function ridges(list) {
    for (const [x0, x1, z0, z1] of list) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.24, z1 - z0), ridge);
      mesh.position.set((x0 + x1) / 2, 0.1, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
  }
  const decorSpots = new Map();
  for (const [minX, maxX, minZ, maxZ, crop, color] of patches) {
    slab(minX, maxX, minZ, maxZ, 0.04, soilMaterial(crop, maxX - minX, maxZ - minZ, 1.3));
    const key = `${crop}|${color}`;
    if (!decorSpots.has(key)) decorSpots.set(key, []);
    for (let x = minX + 0.6; x < maxX; x += 1.3) {
      for (let z = minZ + 0.6; z < maxZ; z += 1.15) decorSpots.get(key).push([x, z + rand() * 0.3]);
    }
  }
  for (const [key, spots] of decorSpots) {
    const [crop, color] = key.split('|');
    plantCrops(crop, spots, new THREE.Color(Number(color)));
  }

  // 미션용 밭: 칸마다 뿌린 양을 기록하고, 칸 위의 작물 색을 바꾼다
  const flag = props.flag();
  const fields = FIELDS.map((def) => {
    const cols = Math.round((def.maxX - def.minX) / CELL);
    const rows = Math.round((def.maxZ - def.minZ) / CELL);
    const active = new Uint8Array(cols * rows);
    let activeCount = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = def.minX + (c + 0.5) * CELL;
        const z = def.minZ + (r + 0.5) * CELL;
        const blocked = def.obstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius);
        if (def.keep(x, z) && !blocked) {
          active[r * cols + c] = 1;
          activeCount += 1;
        }
      }
    }
    const isField = (x, z) => {
      const c = Math.floor((x - def.minX) / CELL);
      const r = Math.floor((z - def.minZ) / CELL);
      return c >= 0 && r >= 0 && c < cols && r < rows && active[r * cols + c] === 1;
    };

    // 흙바닥 (ㄱ자 밭은 두 조각으로 깐다)
    const pieces = def.id === 'corner'
      ? [[32, 48, 20, 52], [48, 64, 36, 52]]
      : [[def.minX, def.maxX, def.minZ, def.maxZ]];
    for (const [x0, x1, z0, z1] of pieces) slab(x0, x1, z0, z1, 0.055, soilMaterial(def.crop, x1 - x0, z1 - z0, def.rowGap));
    if (def.id === 'corner') {
      ridges([[31, 49, 19, 20], [48, 49, 20, 36], [49, 65, 35, 36], [64, 65, 36, 53], [31, 64, 52, 53], [31, 32, 20, 52]]);
    } else {
      borders(def.minX, def.maxX, def.minZ, def.maxZ);
    }

    const spots = [];
    const cellPlants = new Map(); // 칸 번호 → 그 칸의 작물 번호들
    for (let x = def.minX + def.rowGap / 2; x < def.maxX; x += def.rowGap) {
      for (let z = def.minZ + def.plantGap / 2; z < def.maxZ; z += def.plantGap) {
        if (!isField(x, z)) continue;
        const cell = Math.floor((z - def.minZ) / CELL) * cols + Math.floor((x - def.minX) / CELL);
        if (!cellPlants.has(cell)) cellPlants.set(cell, []);
        cellPlants.get(cell).push(spots.length);
        spots.push([x, z]);
      }
    }
    const [dry, fed] = CROP_COLORS[def.crop];
    const mesh = plantCrops(def.crop, spots, dry);
    const color = new THREE.Color();
    return {
      ...def, cols, rows, active, activeCount,
      // amount: 0(그대로) ~ 1(비료를 충분히 받음)
      feedCell(cell, amount) {
        const plants = cellPlants.get(cell);
        if (!plants) return;
        color.lerpColors(dry, fed, amount);
        for (const i of plants) mesh.setColorAt(i, color);
        mesh.instanceColor.needsUpdate = true;
      },
      reset() {
        for (let i = 0; i < spots.length; i++) mesh.setColorAt(i, dry);
        mesh.instanceColor.needsUpdate = true;
      },
    };
  });
  // 네모 논에는 4m 줄의 가운데마다 깃발을 세워 줄 맞추기를 돕는다
  for (let x = -10; x <= 10; x += 4) {
    place(flag, x, 18.2);
    place(flag, x, 50);
  }

  // ---- 충전·보급 패드 ----
  const pad = new THREE.Mesh(
    new THREE.CircleGeometry(YARD_PAD.radius, 40),
    new THREE.MeshStandardMaterial({
      map: canvasTexture(256, 256, (c) => {
        c.fillStyle = '#f1f1ec';
        c.fillRect(0, 0, 256, 256);
        c.strokeStyle = '#43a047';
        c.lineWidth = 14;
        c.beginPath();
        c.arc(128, 128, 116, 0, Math.PI * 2);
        c.stroke();
        // 물방울: 비료와 물을 채우는 곳
        c.fillStyle = '#2f8fd0';
        c.beginPath();
        c.moveTo(128, 52);
        c.bezierCurveTo(150, 100, 178, 122, 178, 156);
        c.arc(128, 156, 50, 0, Math.PI);
        c.bezierCurveTo(78, 122, 106, 100, 128, 52);
        c.fill();
      }),
    })
  );
  pad.rotation.set(-Math.PI / 2, 0, Math.PI);
  pad.position.set(YARD_PAD.x, 0.06, YARD_PAD.z);
  pad.receiveShadow = true;
  scene.add(pad);

  batch.build();

  return {
    fields,
    // wash: 드론 바람의 세기 0~1
    update(dt, dronePosition, wash) {
      uniforms.uTime.value += dt;
      uniforms.uWash.value.set(dronePosition.x, dronePosition.z, wash, 0);
    },
  };
}
