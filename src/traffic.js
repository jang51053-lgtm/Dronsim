import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

// 도심에 생활감을 주는 통행 시스템: 차량은 도로를 따라 달리고, 행인은 인도를 걷는다.
// 드론과 충돌 판정은 하지 않는다(장식 — 끼임 방지).

const CAR_COUNT = 16;
const WALKER_COUNT = 12;
const CAR_SPEED = [9, 15];      // m/s
const WALK_SPEED = [1.1, 1.7];
const WALKER_HEIGHT = 1.7;

const randRange = ([lo, hi]) => lo + Math.random() * (hi - lo);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 진행 축에 맞춰 차량의 긴 축을 돌려놓는다
function headingYaw(longAxisIsX, movingAxis, dir) {
  let rot = movingAxis === 'x'
    ? (longAxisIsX ? 0 : Math.PI / 2)
    : (longAxisIsX ? Math.PI / 2 : 0);
  if (dir < 0) rot += Math.PI;
  return rot;
}

export async function createCityTraffic(ctx) {
  const {
    scene, assetUrl, roadPositions, ROAD_WIDTH, cityMin, cityMax,
    vehicleTemplates, walkerYawOffset = 0,
  } = ctx;

  const span = cityMax - cityMin;
  const laneOffset = ROAD_WIDTH * 0.22;
  const sidewalkOffset = ROAD_WIDTH * 0.5 + 2.0;

  // ---- 차량 ----
  const cars = [];
  const longAxisOf = new Map();
  for (const tpl of vehicleTemplates) {
    const size = new THREE.Box3().setFromObject(tpl).getSize(new THREE.Vector3());
    longAxisOf.set(tpl, size.x >= size.z);
  }

  for (let i = 0; i < CAR_COUNT; i++) {
    const tpl = pick(vehicleTemplates);
    const movingAxis = i % 2 === 0 ? 'x' : 'z';
    const dir = Math.random() < 0.5 ? 1 : -1;
    // 교차로 라인은 피하고 중간 도로를 쓴다
    const line = roadPositions[1 + Math.floor(Math.random() * (roadPositions.length - 2))];
    const car = tpl.clone(true);
    car.traverse((c) => { if (c.isMesh) c.castShadow = true; });
    car.rotation.y = headingYaw(longAxisOf.get(tpl), movingAxis, dir);
    const along = cityMin + Math.random() * span;
    const cross = line - dir * laneOffset; // 진행 방향 기준 한쪽 차선
    if (movingAxis === 'x') car.position.set(along, 0, cross);
    else car.position.set(cross, 0, along);
    scene.add(car);
    cars.push({ obj: car, movingAxis, dir, speed: randRange(CAR_SPEED) });
  }

  // ---- 행인 ----
  const walkers = [];
  const mixers = [];
  try {
    const gltf = await new GLTFLoader().loadAsync(assetUrl('assets/city/walker.glb'));
    const source = gltf.scene;

    // 키를 사람 크기로 맞춘다
    const rawSize = new THREE.Box3().setFromObject(source).getSize(new THREE.Vector3());
    const scale = rawSize.y > 1e-6 ? WALKER_HEIGHT / rawSize.y : 1;

    const walkClip = gltf.animations.find((a) => /walk/i.test(a.name)) || gltf.animations[0];

    for (let i = 0; i < WALKER_COUNT; i++) {
      // 스킨드 메시는 일반 clone으로는 스켈레톤이 공유돼 망가지므로 SkeletonUtils를 쓴다
      const person = cloneSkinned(source);
      person.scale.setScalar(scale);
      person.traverse((c) => { if (c.isMesh) c.castShadow = true; });

      const movingAxis = i % 2 === 0 ? 'x' : 'z';
      const dir = Math.random() < 0.5 ? 1 : -1;
      const line = roadPositions[1 + Math.floor(Math.random() * (roadPositions.length - 2))];
      const cross = line + (Math.random() < 0.5 ? sidewalkOffset : -sidewalkOffset);
      const along = cityMin + Math.random() * span;
      if (movingAxis === 'x') person.position.set(along, 0, cross);
      else person.position.set(cross, 0, along);

      const wrapper = { obj: person, movingAxis, dir, speed: randRange(WALK_SPEED) };
      person.rotation.y = headingYaw(false, movingAxis, dir) + walkerYawOffset;
      scene.add(person);
      walkers.push(wrapper);

      if (walkClip) {
        const mixer = new THREE.AnimationMixer(person);
        const action = mixer.clipAction(walkClip);
        action.timeScale = wrapper.speed / 1.3; // 걷는 속도에 발 맞추기
        action.time = Math.random() * walkClip.duration; // 모두 같은 포즈로 걷지 않게
        action.play();
        mixers.push(mixer);
      }
    }
  } catch (err) {
    console.warn('행인 에셋 로드 실패 — 차량만 통행합니다', err);
  }

  function advance(entity, dt, turnAround) {
    const axis = entity.movingAxis;
    const pos = entity.obj.position;
    const next = (axis === 'x' ? pos.x : pos.z) + entity.dir * entity.speed * dt;

    if (next > cityMax || next < cityMin) {
      if (turnAround) {
        // 행인은 끝에서 돌아선다
        entity.dir *= -1;
        entity.obj.rotation.y += Math.PI;
      } else {
        // 차량은 반대편에서 다시 들어온다
        const wrapped = next > cityMax ? cityMin : cityMax;
        if (axis === 'x') pos.x = wrapped;
        else pos.z = wrapped;
        return;
      }
    }
    if (axis === 'x') pos.x += entity.dir * entity.speed * dt;
    else pos.z += entity.dir * entity.speed * dt;
  }

  function update(dt) {
    for (const car of cars) advance(car, dt, false);
    for (const walker of walkers) advance(walker, dt, true);
    for (const mixer of mixers) mixer.update(dt);
  }

  return { update, carCount: cars.length, walkerCount: walkers.length };
}
