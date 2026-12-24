import * as THREE from 'three';

// 농장에 놓는 물건들. 단순한 도형을 조립해 만들고, StaticBatcher가 한 덩어리로 합쳐 그린다.
// 모두 바닥이 y=0, 가운데가 원점이다.

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, ...extra });

function part(group, geometry, material, x, y, z, rot = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(...rot);
  group.add(mesh);
  return mesh;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (top, bottom, h, seg = 10) => new THREE.CylinderGeometry(top, bottom, h, seg);

// 맞배지붕: 폭 w(X), 높이 h, 길이 d(Z)의 삼각기둥
function gable(w, h, d) {
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  return new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
}

// 파란 지붕 창고. 문은 +Z 쪽
export function barn() {
  const g = new THREE.Group();
  const wall = mat(0xe4dcc8);
  const rib = mat(0xd2c8b0);
  const roof = mat(0x2f6fb5);
  const roofRib = mat(0x285f9c);
  part(g, box(12, 5, 14), wall, 0, 2.5, 0);
  for (let z = -6.5; z <= 6.5; z += 1.3) for (const s of [-1, 1]) part(g, box(0.12, 5, 0.18), rib, s * 6.03, 2.5, z);
  part(g, gable(12, 2.6, 14), wall, 0, 5, 0);
  const slope = Math.atan2(2.6, 6);
  const len = Math.hypot(6, 2.6) + 0.7;
  for (const s of [-1, 1]) {
    const cx = s * (Math.cos(slope) * len) / 2;
    const cy = 7.72 - (Math.sin(slope) * len) / 2;
    part(g, box(len, 0.18, 15), roof, cx, cy, 0, [0, 0, -s * slope]);
    for (let z = -7; z <= 7; z += 1.4) part(g, box(len, 0.1, 0.14), roofRib, cx, cy + 0.13, z, [0, 0, -s * slope]);
  }
  part(g, box(0.5, 0.2, 15), roofRib, 0, 7.8, 0);
  part(g, box(5.4, 3.9, 0.14), mat(0x39424c), 0, 1.95, 7.02); // 열린 문 안쪽
  part(g, box(2.8, 4, 0.16), mat(0x9c5a3c), -3.9, 2, 7.14);
  part(g, box(8.8, 0.22, 0.24), mat(0x6b6f74), -1.2, 4.1, 7.16);
  for (const s of [-1, 1]) part(g, box(0.14, 1.1, 1.8), mat(0x9fc4d8), s * 6.07, 3.2, 2.5);
  part(g, box(1.5, 0.9, 0.14), mat(0x9fc4d8), 0, 5.9, 7.04);
  return g;
}

// 농가: 기와지붕, 툇마루, 장독대
export function farmhouse() {
  const g = new THREE.Group();
  const wall = mat(0xf3ead8);
  const wood = mat(0x7a5236);
  const tile = mat(0x4b5560);
  part(g, box(11, 0.5, 7.6), mat(0xa9a49a), 0, 0.25, 0);
  part(g, box(10, 2.9, 5.4), wall, 0, 1.95, -0.4);
  for (let x = -5; x <= 5; x += 2.5) part(g, box(0.24, 2.9, 0.24), wood, x, 1.95, 2.35);
  part(g, box(10, 0.16, 1.5), mat(0x9a6b45), 0, 0.75, 3);
  for (const x of [-3.7, 1.3]) {
    part(g, box(1.9, 1.9, 0.1), mat(0xe9d9b0), x, 1.7, 2.34);
    for (const dx of [-0.95, 0, 0.95]) part(g, box(0.09, 1.95, 0.14), wood, x + dx, 1.7, 2.36);
    for (const dy of [-0.95, -0.3, 0.35, 0.95]) part(g, box(1.95, 0.07, 0.14), wood, x, 1.7 + dy, 2.36);
  }
  part(g, box(1.3, 2.1, 0.12), wood, -1.2, 1.6, 2.34);
  // 우진각 지붕: 위를 좁힌 사각뿔대
  const roof = new THREE.CylinderGeometry(0.42, 1, 1, 4, 1).rotateY(Math.PI / 4);
  roof.scale(9.1, 2.1, 6.2);
  part(g, roof, tile, 0, 4.4, 0);
  part(g, box(6.2, 0.35, 0.45), mat(0x39424c), 0, 5.55, 0);
  part(g, box(13, 0.16, 8.9), mat(0x3f4852), 0, 3.36, 0);
  const jar = mat(0x5a3423);
  [[7.2, 1.2, 0.55], [8.3, 1.6, 0.7], [7.6, 2.7, 0.62], [8.9, 2.9, 0.48], [7.1, 3.9, 0.42]].forEach(([x, z, r]) => {
    part(g, new THREE.SphereGeometry(r, 9, 6), jar, x, r * 0.95, z);
    part(g, cyl(r * 0.6, r * 0.7, 0.14, 9), mat(0x44271a), x, r * 1.85, z);
  });
  return g;
}

// 비닐하우스: 속이 비치는 반원통과 철제 골조
export function vinylHouse(length = 20) {
  const g = new THREE.Group();
  const r = 2.9;
  const tunnel = new THREE.CylinderGeometry(r, r, length, 16, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2);
  // 반원통의 열린 쪽이 땅을 향하도록 돌린다
  const film = mat(0xf4faf8, { transparent: true, opacity: 0.5, side: THREE.DoubleSide, flatShading: false });
  tunnel.computeBoundingBox();
  if (tunnel.boundingBox.min.y < -0.5) tunnel.rotateZ(Math.PI);
  const size = new THREE.Vector3();
  tunnel.computeBoundingBox();
  tunnel.boundingBox.getSize(size);
  if (size.y > r + 0.5) tunnel.rotateZ(Math.PI / 2);
  tunnel.computeBoundingBox();
  if (tunnel.boundingBox.min.y < -0.5) tunnel.rotateZ(Math.PI);
  part(g, tunnel, film, 0, 0, 0);
  const steel = mat(0xb9c2c6);
  for (let z = -length / 2; z <= length / 2 + 0.01; z += length / 8) {
    part(g, new THREE.TorusGeometry(r + 0.02, 0.055, 5, 14, Math.PI), steel, 0, 0, z);
  }
  part(g, box(0.07, 0.07, length), steel, 0, r, 0);
  for (const s of [-1, 1]) {
    part(g, new THREE.CircleGeometry(r, 16, 0, Math.PI), film, 0, 0, (s * length) / 2);
    part(g, box(1.7, 2, 0.08), mat(0xd9e6e6), 0, 1, (s * length) / 2 + s * 0.05);
  }
  const leaf = mat(0x4d9a3f);
  part(g, box(5.4, 0.1, length - 0.6), mat(0x6d4c33), 0, 0.05, 0);
  for (const x of [-1.7, 0, 1.7]) part(g, box(0.8, 0.6, length - 2), leaf, x, 0.35, 0);
  return g;
}

export function tractor() {
  const g = new THREE.Group();
  const red = mat(0xd2382c);
  const dark = mat(0x24282d);
  part(g, box(1.1, 0.9, 2.1), red, 0, 1.25, 1);
  part(g, box(0.9, 0.5, 0.1), dark, 0, 1.25, 2.08);
  part(g, box(1.3, 0.35, 1.7), dark, 0, 0.85, -0.6);
  part(g, box(1.45, 1.5, 1.4), mat(0x9fc4d8), 0, 2, -0.75);
  part(g, box(1.7, 0.14, 1.7), red, 0, 2.82, -0.75);
  part(g, cyl(0.06, 0.06, 1, 6), dark, 0.35, 2.1, 1.4);
  for (const s of [-1, 1]) {
    part(g, cyl(0.85, 0.85, 0.5, 14), dark, s * 0.98, 0.85, -0.85, [0, 0, Math.PI / 2]);
    part(g, cyl(0.42, 0.42, 0.54, 10), mat(0xf0c23c), s * 0.98, 0.85, -0.85, [0, 0, Math.PI / 2]);
    part(g, cyl(0.5, 0.5, 0.34, 12), dark, s * 0.75, 0.5, 1.45, [0, 0, Math.PI / 2]);
    part(g, cyl(0.24, 0.24, 0.38, 8), mat(0xf0c23c), s * 0.75, 0.5, 1.45, [0, 0, Math.PI / 2]);
  }
  return g;
}

export function scarecrow() {
  const g = new THREE.Group();
  const wood = mat(0x7a5236);
  part(g, cyl(0.05, 0.06, 2.2, 6), wood, 0, 1.1, 0);
  part(g, box(1.9, 0.09, 0.09), wood, 0, 1.55, 0);
  part(g, box(0.62, 0.85, 0.34), mat(0xc4442f), 0, 1.35, 0);
  for (const s of [-1, 1]) part(g, box(0.62, 0.28, 0.26), mat(0xc4442f), s * 0.6, 1.57, 0);
  part(g, new THREE.IcosahedronGeometry(0.26, 1), mat(0xe9cf9a), 0, 2.08, 0);
  part(g, new THREE.ConeGeometry(0.52, 0.36, 9), mat(0xd9b04f), 0, 2.38, 0);
  return g;
}

export const POLE_HEIGHT = 9;
export function powerPole() {
  const g = new THREE.Group();
  const concrete = mat(0xb5b2aa);
  part(g, cyl(0.15, 0.24, POLE_HEIGHT, 8), concrete, 0, POLE_HEIGHT / 2, 0);
  part(g, box(2.4, 0.14, 0.14), mat(0x6b6f74), 0, POLE_HEIGHT - 0.6, 0);
  for (const x of [-1.05, 0, 1.05]) part(g, cyl(0.07, 0.09, 0.28, 6), mat(0xece7da), x, POLE_HEIGHT - 0.38, 0);
  part(g, box(0.5, 0.75, 0.45), mat(0x8d959b), 0, POLE_HEIGHT - 2, 0.35);
  // 아이들이 멀리서도 알아보게 아래쪽에 노랑·검정 띠를 두른다
  for (let i = 0; i < 4; i++) part(g, cyl(0.27, 0.27, 0.45, 8), mat(i % 2 ? 0x24282d : 0xf2c230), 0, 0.9 + i * 0.45, 0);
  return g;
}

// 곤포 사일리지: 가을 논에 놓인 하얀 짚 뭉치
export function baleRoll() {
  const g = new THREE.Group();
  part(g, cyl(0.75, 0.75, 1.3, 14), mat(0xf1f2ee), 0, 0.75, 0, [0, 0, Math.PI / 2]);
  for (const s of [-1, 1]) part(g, cyl(0.55, 0.55, 0.04, 12), mat(0xdcdfd8), s * 0.66, 0.75, 0, [0, 0, Math.PI / 2]);
  return g;
}

export function waterTank() {
  const g = new THREE.Group();
  const frame = mat(0x6b6f74);
  for (const x of [-0.9, 0.9]) for (const z of [-0.9, 0.9]) part(g, box(0.14, 1.5, 0.14), frame, x, 0.75, z);
  part(g, box(2.3, 0.14, 2.3), frame, 0, 1.55, 0);
  part(g, cyl(1.15, 1.15, 1.9, 16), mat(0x2b7fc4), 0, 2.55, 0);
  part(g, cyl(0.5, 1.15, 0.4, 16), mat(0x2570ae), 0, 3.7, 0);
  part(g, cyl(0.06, 0.06, 1.6, 6), frame, 1.05, 0.85, 0.4);
  return g;
}

export function sackPallet() {
  const g = new THREE.Group();
  part(g, box(2, 0.16, 1.5), mat(0x9a6b45), 0, 0.12, 0);
  for (let y = 0; y < 3; y++) {
    for (const [x, z] of [[-0.5, -0.36], [0.5, -0.36], [-0.5, 0.36], [0.5, 0.36]]) {
      if (y === 2 && x > 0) continue;
      part(g, box(0.92, 0.28, 0.66), mat((x > 0) === (z > 0) ? 0xf4f2ea : 0xe7efe0), x, 0.35 + y * 0.29, z);
      part(g, box(0.5, 0.29, 0.3), mat(0x3d9a4a), x, 0.352 + y * 0.29, z);
    }
  }
  return g;
}

// 원두막
export function pavilion() {
  const g = new THREE.Group();
  const wood = mat(0x8a5d3b);
  for (const x of [-1.6, 1.6]) for (const z of [-1.6, 1.6]) part(g, box(0.18, 3, 0.18), wood, x, 1.5, z);
  part(g, box(3.8, 0.18, 3.8), mat(0xa9784d), 0, 1, 0);
  for (const s of [-1, 1]) {
    part(g, box(3.6, 0.09, 0.09), wood, 0, 1.6, s * 1.6);
    part(g, box(0.09, 0.09, 3.6), wood, s * 1.6, 1.6, 0);
  }
  part(g, new THREE.ConeGeometry(3.4, 1.7, 4).rotateY(Math.PI / 4), mat(0xc9a35c), 0, 3.8, 0);
  return g;
}

export function flag() {
  const g = new THREE.Group();
  part(g, cyl(0.04, 0.04, 1.5, 5), mat(0xf4f2ea), 0, 0.75, 0);
  part(g, box(0.62, 0.38, 0.03), mat(0xff7a1a), 0.33, 1.28, 0);
  return g;
}

// 드론 아래에 다는 살포기: 물통과 노즐 네 개가 달린 막대
export function createSprayer() {
  const g = new THREE.Group();
  const tank = new THREE.MeshStandardMaterial({ color: 0x4aa3df, roughness: 0.35 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2f34, roughness: 0.6 });
  part(g, new THREE.CapsuleGeometry(0.17, 0.42, 6, 14), tank, 0, -0.36, -0.12, [0, 0, Math.PI / 2]);
  part(g, cyl(0.07, 0.07, 0.06, 12), metal, 0.12, -0.17, -0.12);
  part(g, cyl(0.028, 0.028, 2.5, 8), metal, 0, -0.42, -0.36, [0, 0, Math.PI / 2]);
  part(g, cyl(0.02, 0.02, 0.26, 6), metal, 0, -0.4, -0.25, [Math.PI / 2, 0, 0]);
  for (const x of [-1.15, -0.385, 0.385, 1.15]) part(g, cyl(0.045, 0.02, 0.12, 8), tank, x, -0.49, -0.36);
  g.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  return g;
}

// ---- 작물 한 포기 ----
// 정점 색은 밝기 차이만 담고, 실제 색은 인스턴스마다 따로 입힌다(비료를 뿌리면 초록으로 바뀐다)
function shade(geometry, low, high) {
  const pos = geometry.attributes.position;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - min.y) / Math.max(1e-6, max.y - min.y);
    colors.fill(low + (high - low) * t, i * 3, i * 3 + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function ricePlant() {
  const verts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + (i % 2) * 0.4;
    const lean = 0.16 + (i % 3) * 0.1;
    const h = 0.62 + (i % 4) * 0.08;
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const w = 0.06;
    verts.push(
      cx * 0.05 - cz * w, 0, cz * 0.05 + cx * w,
      cx * 0.05 + cz * w, 0, cz * 0.05 - cx * w,
      cx * lean * 1.6, h, cz * lean * 1.6,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  // 잎이 어느 쪽을 보든 하늘빛을 고르게 받도록 노멀을 위로 둔다
  g.setAttribute('normal', new THREE.Float32BufferAttribute(verts.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return shade(g, 0.55, 1.1);
}

function cabbagePlant() {
  const g = new THREE.IcosahedronGeometry(0.3, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const flare = y < 0.02 ? 1.35 : 1; // 아래쪽 겉잎은 바깥으로 벌어진다
    pos.setXYZ(i, pos.getX(i) * flare, Math.max(0, y * 0.85 + 0.2), pos.getZ(i) * flare);
  }
  g.computeVertexNormals();
  return shade(g, 0.62, 1.15);
}

function beanPlant() {
  const verts = [];
  for (const [x, y, z, r] of [[0, 0.3, 0, 0.3], [0.17, 0.52, 0.1, 0.22], [-0.14, 0.6, -0.1, 0.2]]) {
    const ball = new THREE.IcosahedronGeometry(r, 0);
    const p = ball.attributes.position;
    for (let i = 0; i < p.count; i++) verts.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeVertexNormals();
  return shade(g, 0.6, 1.12);
}

export const PLANTS = { rice: ricePlant, cabbage: cabbagePlant, bean: beanPlant };
