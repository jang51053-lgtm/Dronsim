import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 같은 모델을 수십~수백 개 놓을 때 드로우콜을 줄이는 도구.
// 1) 모델 안의 여러 재질 조각을 "정점 색"으로 구워 한 덩어리로 합치고
// 2) 같은 모델끼리 InstancedMesh로 묶어 한 번에 그린다.

// 메시 하나를 월드 변환과 재질 색이 구워진 단순 지오메트리로 바꾼다
function bakeMesh(mesh) {
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  let src = mesh.geometry;
  // 노멀이 없는 모델은 GLTFLoader가 flatShading으로 처리하므로 면 단위 노멀로 굽는다
  const flat = material.flatShading || !src.attributes.normal;
  if (flat && src.index) src = src.toNonIndexed();

  const count = src.attributes.position.count;
  const read = (attr, size) => {
    const out = new Float32Array(count * size);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < size; k++) out[i * size + k] = attr.getComponent(i, k);
    }
    return new THREE.BufferAttribute(out, size);
  };

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', read(src.attributes.position, 3));
  if (!flat) geo.setAttribute('normal', read(src.attributes.normal, 3));
  if (material.map) geo.setAttribute('uv', read(src.attributes.uv, 2));

  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) material.color.toArray(colors, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const index = src.index
    ? Array.from(src.index.array)
    : Array.from({ length: count }, (_, i) => i);
  // 좌우 반전(음수 스케일)된 조각은 면이 뒤집히므로 감는 순서를 되돌린다
  if (mesh.matrixWorld.determinant() < 0) {
    for (let i = 0; i < index.length; i += 3) {
      [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    }
  }
  geo.setIndex(index);
  geo.applyMatrix4(mesh.matrixWorld);
  if (flat) geo.computeVertexNormals();
  return { geo, material };
}

// 모델 전체를 재질 종류(텍스처/투명 여부)별로 합친 조각 목록으로 만든다
export function flattenTemplate(root) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  root.traverse((c) => {
    if (!c.isMesh) return;
    const { geo, material } = bakeMesh(c);
    const key = `${material.map ? material.map.uuid : '-'}|${material.transparent}|${material.side}`;
    if (!groups.has(key)) groups.set(key, { geos: [], material });
    groups.get(key).geos.push(geo);
  });

  const bounds = new THREE.Box3();
  const parts = [...groups.values()].map(({ geos, material }) => {
    const geometry = geos.length === 1 ? geos[0] : mergeGeometries(geos);
    geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox);
    return {
      geometry,
      // 금속성/낮은 거칠기가 햇빛을 하얗게 반사하던 문제가 있어 무광으로 통일한다
      material: new THREE.MeshStandardMaterial({
        map: material.map,
        vertexColors: true,
        side: material.side,
        transparent: material.transparent,
        opacity: material.opacity,
        depthWrite: !material.transparent,
        metalness: 0,
        roughness: 0.88,
      }),
    };
  });
  return { parts, bounds };
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpQuat = new THREE.Quaternion();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();

function composeMatrix(out, x, y, z, rotY, scaleX = 1, scaleY = 1, scaleZ = 1) {
  return out.compose(
    tmpPos.set(x, y, z),
    tmpQuat.setFromAxisAngle(UP, rotY),
    tmpScale.set(scaleX, scaleY, scaleZ)
  );
}

// 움직이지 않는 물체 모음: add()로 쌓아 두고 build()에서 한 번에 InstancedMesh로 만든다
export class StaticBatcher {
  // chunkSize: 물체를 이 크기의 구역으로 나눠, 화면 밖 구역은 통째로 건너뛰게 한다
  constructor(scene, chunkSize = 80) {
    this.scene = scene;
    this.chunkSize = chunkSize;
    this.flats = new Map();
    this.batches = new Map();
    this.shadowBoxes = [];
  }

  // 건물처럼 거의 상자 모양인 물체는 그림자만 단순한 상자로 대신 그린다(삼각형 수천 개 → 12개)
  addShadowBox(bounds) {
    this.shadowBoxes.push(bounds);
  }

  flat(template) {
    if (!this.flats.has(template)) this.flats.set(template, flattenTemplate(template));
    return this.flats.get(template);
  }

  // 놓은 물체의 월드 바운딩 박스를 돌려준다(충돌 등록용)
  add(template, x, y, z, rotY = 0, opts = {}) {
    const { scale = 1, scaleX = 1, scaleY = 1, scaleZ = 1, tint = null, chunked = false, shadow = true } = opts;
    const flat = this.flat(template);
    const matrix = composeMatrix(new THREE.Matrix4(), x, y, z, rotY, scale * scaleX, scale * scaleY, scale * scaleZ);
    const chunk = chunked
      ? `${Math.floor(x / this.chunkSize + 0.5)},${Math.floor(z / this.chunkSize + 0.5)}`
      : 'all';
    const key = `${template.uuid}|${chunk}|${shadow}`;
    if (!this.batches.has(key)) this.batches.set(key, { flat, shadow, items: [] });
    this.batches.get(key).items.push({ matrix, tint });
    return flat.bounds.clone().applyMatrix4(matrix);
  }

  build() {
    const white = new THREE.Color(1, 1, 1);
    for (const { flat, shadow, items } of this.batches.values()) {
      const tinted = items.some((it) => it.tint);
      for (const part of flat.parts) {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, items.length);
        items.forEach((it, i) => {
          mesh.setMatrixAt(i, it.matrix);
          if (tinted) mesh.setColorAt(i, it.tint || white);
        });
        mesh.castShadow = shadow && !part.material.transparent;
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        this.scene.add(mesh);
      }
    }
    this.batches.clear();
    this.buildShadowBoxes();
  }

  buildShadowBoxes() {
    if (this.shadowBoxes.length === 0) return;
    // 화면에는 아무것도 쓰지 않고 그림자 맵에만 나타난다
    const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, this.shadowBoxes.length);
    const matrix = new THREE.Matrix4();
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    this.shadowBoxes.forEach((box, i) => {
      box.getCenter(center);
      box.getSize(size);
      // 처마 등 튀어나온 부분만큼 살짝 줄여 벽면에 얼룩 그림자가 생기지 않게 한다
      matrix.makeScale(size.x - 0.8, size.y - 0.3, size.z - 0.8).setPosition(center);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    this.scene.add(mesh);
    this.shadowBoxes = [];
  }
}

// 매 프레임 움직이는 물체 묶음(차량): set(i, ...)으로 위치를 갱신한다
export class DynamicInstances {
  constructor(scene, template, count) {
    this.matrix = new THREE.Matrix4();
    this.meshes = flattenTemplate(template).parts.map((part) => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // 도시 전체에 흩어져 움직이므로 묶음 단위 컬링은 의미가 없다
      scene.add(mesh);
      return mesh;
    });
  }

  set(i, x, y, z, rotY) {
    composeMatrix(this.matrix, x, y, z, rotY);
    for (const mesh of this.meshes) {
      mesh.setMatrixAt(i, this.matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

// 여러 재질 조각으로 나뉜 스킨드 메시(행인)를 한 덩어리로 합친다
export function mergeSkinned(root) {
  const skinned = [];
  root.traverse((c) => { if (c.isSkinnedMesh) skinned.push(c); });
  if (skinned.length < 2) return;
  const [first] = skinned;
  // 골격·부모·변환이 같고 텍스처가 없을 때만 안전하게 합칠 수 있다
  const mergeable = skinned.every((m) => m.skeleton.bones.length === first.skeleton.bones.length
    && m.skeleton.bones.every((b, i) => b === first.skeleton.bones[i])
    && m.parent === first.parent
    && m.matrix.equals(first.matrix)
    && !m.material.map);
  if (!mergeable) return;

  const geos = skinned.map((m) => {
    const geo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'skinIndex', 'skinWeight']) {
      geo.setAttribute(name, m.geometry.attributes[name]);
    }
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) m.material.color.toArray(colors, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(m.geometry.index);
    return geo;
  });
  const merged = mergeGeometries(geos);
  if (!merged) return; // 조각마다 속성 형식이 다르면 원래대로 둔다

  const mesh = new THREE.SkinnedMesh(
    merged,
    new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.88, side: first.material.side })
  );
  mesh.position.copy(first.position);
  mesh.quaternion.copy(first.quaternion);
  mesh.scale.copy(first.scale);
  mesh.bind(first.skeleton, first.bindMatrix);
  first.parent.add(mesh);
  for (const m of skinned) m.removeFromParent();
}
