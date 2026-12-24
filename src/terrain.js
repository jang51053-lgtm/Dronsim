import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// 블렌더 대지(training-field.glb)의 색칠.
// 원본은 면마다 네 가지 재질 중 하나라 경계가 네모난 타일처럼 보인다.
// 높이와 부드러운 노이즈로 정점 색을 계산해 풀밭 → 숲 → 바위가 자연스럽게 이어지게 한다.

const GRASS_LIGHT = new THREE.Color(0x6fa344);
const GRASS_DARK = new THREE.Color(0x3f7d35);
const FOREST = new THREE.Color(0x2c5e33);
const ROCK = new THREE.Color(0x7d786c);
const DETAIL_TILE = 9; // 잔디 무늬 한 장이 덮는 거리(m)

const hash = (x, z) => {
  const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
};
function smoothNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = THREE.MathUtils.smoothstep(x - ix, 0, 1);
  const fz = THREE.MathUtils.smoothstep(z - iz, 0, 1);
  const top = THREE.MathUtils.lerp(hash(ix, iz), hash(ix + 1, iz), fx);
  const bottom = THREE.MathUtils.lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), fx);
  return THREE.MathUtils.lerp(top, bottom, fz);
}

function paintTerrain(geometry) {
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const uvs = new Float32Array(pos.count * 2);
  const color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const broad = smoothNoise(x / 70 + 40, z / 70 + 40);
    const fine = smoothNoise(x / 22 + 90, z / 22 + 90);
    const wobble = (fine - 0.5) * 8; // 경계선이 등고선처럼 반듯하지 않게
    color.lerpColors(GRASS_DARK, GRASS_LIGHT, broad * 0.65 + fine * 0.35);
    color.lerp(FOREST, THREE.MathUtils.smoothstep(y + wobble, 4, 16));
    color.lerp(ROCK, THREE.MathUtils.smoothstep(y + wobble, 24, 38));
    color.toArray(colors, i * 3);
    uvs[i * 2] = x / DETAIL_TILE;
    uvs[i * 2 + 1] = z / DETAIL_TILE;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

// 가까이서 고도와 속도를 느낄 수 있도록 잔디 결을 얹는다
function createGrassTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e6e6e6';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i++) {
    const shade = 195 + Math.floor(Math.random() * 60);
    ctx.strokeStyle = `rgba(${shade}, ${shade}, ${shade}, 0.7)`;
    const x = Math.random() * size;
    const y = Math.random() * size;
    const dx = (Math.random() - 0.5) * 5;
    const dy = 3 + Math.random() * 5;
    // 가장자리를 넘는 획은 반대편에도 그려 이음매를 없앤다
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox < -10 || x + ox > size + 10 || y + oy < -10 || y + oy > size + 10) continue;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + dx, y + oy + dy);
        ctx.stroke();
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// 저폴리 대지 (훈련장·코딩 비행 공용).
// 로드 전에도 비행할 수 있도록 단색 평면을 먼저 깔고, 도착하면 교체한다.
export function loadTrainingTerrain(scene, assetUrl) {
  const placeholder = new THREE.Mesh(
    new THREE.PlaneGeometry(680, 680),
    new THREE.MeshStandardMaterial({ color: 0x5a9440 })
  );
  placeholder.rotation.x = -Math.PI / 2;
  placeholder.receiveShadow = true;
  scene.add(placeholder);

  new GLTFLoader().load(
    assetUrl('assets/terrain/training-field.glb'),
    (gltf) => {
      const material = new THREE.MeshStandardMaterial({
        map: createGrassTexture(), vertexColors: true, roughness: 1, metalness: 0,
      });
      gltf.scene.traverse((c) => {
        if (!c.isMesh) return;
        paintTerrain(c.geometry);
        c.material = material;
        c.receiveShadow = true;
      });
      scene.add(gltf.scene);
      scene.remove(placeholder);
      placeholder.geometry.dispose();
      placeholder.material.dispose();
    },
    undefined,
    (err) => console.warn('대지 로드 실패, 단색 평면을 유지합니다', err)
  );
}
