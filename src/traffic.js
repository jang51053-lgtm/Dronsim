import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { DynamicInstances, mergeSkinned } from './instancing.js';

// 도심에 생활감을 주는 통행 시스템: 차량은 도로를 따라 달리고, 행인은 인도를 걷는다.
// 드론과 충돌 판정은 하지 않는다(장식 — 끼임 방지).

const CAR_COUNT = 16;
const WALKER_COUNT = 12;
const CAR_SPEED = [9, 15];      // m/s
const WALK_SPEED = [1.1, 1.7];
const WALKER_HEIGHT = 1.7;

const randRange = ([lo, hi]) => lo + Math.random() * (hi - lo);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 모든 모델은 앞이 +Z. 진행 방향을 보도록 돌린다.
const headingYaw = (axis, dir) => (axis === 'x' ? dir * Math.PI / 2 : dir > 0 ? 0 : Math.PI);

export async function createCityTraffic(ctx) {
  const {
    scene, assetUrl, lines, laneOffset, walkOffset, roadHalf, roadY, rangeMin, rangeMax, vehicleTemplates,
  } = ctx;
  const innerLines = lines.slice(1, -1);
  const span = rangeMax - rangeMin;

  // ---- 차량: 차선마다 한 대씩 둬서 앞차를 뚫고 지나가는 일이 없게 한다 ----
  const lanes = [];
  for (const line of innerLines) {
    for (const axis of ['x', 'z']) {
      for (const dir of [1, -1]) lanes.push({ line, axis, dir });
    }
  }
  const byTemplate = vehicleTemplates.map(() => []);
  const cars = lanes.slice(0, CAR_COUNT).map(({ line, axis, dir }, i) => {
    const car = {
      axis,
      dir,
      along: rangeMin + Math.random() * span,
      cross: axis === 'x' ? line + dir * laneOffset : line - dir * laneOffset, // 우측통행
      speed: randRange(CAR_SPEED),
    };
    byTemplate[i % vehicleTemplates.length].push(car);
    return car;
  });
  const fleets = vehicleTemplates
    .map((tpl, i) => ({ tpl, cars: byTemplate[i] }))
    .filter((f) => f.cars.length > 0)
    .map((f) => ({ cars: f.cars, instances: new DynamicInstances(scene, f.tpl, f.cars.length) }));

  // ---- 행인 ----
  const walkers = [];
  const mixers = [];
  try {
    const gltf = await new GLTFLoader().loadAsync(assetUrl('assets/city/walker.glb'));
    const source = gltf.scene;

    // 키를 사람 크기로 맞춘다
    const rawSize = new THREE.Box3().setFromObject(source).getSize(new THREE.Vector3());
    const scale = rawSize.y > 1e-6 ? WALKER_HEIGHT / rawSize.y : 1;
    mergeSkinned(source); // 재질 조각들을 하나로 합쳐 드로우콜을 줄인다

    const walkClip = gltf.animations.find((a) => /walk/i.test(a.name)) || gltf.animations[0];

    for (let i = 0; i < WALKER_COUNT; i++) {
      // 스킨드 메시는 일반 clone으로는 스켈레톤이 공유돼 망가지므로 SkeletonUtils를 쓴다
      const person = cloneSkinned(source);
      person.scale.setScalar(scale);
      person.traverse((c) => { if (c.isMesh) c.castShadow = true; });

      const axis = i % 2 === 0 ? 'x' : 'z';
      const dir = Math.random() < 0.5 ? 1 : -1;
      const walker = {
        obj: person,
        axis,
        dir,
        along: rangeMin + Math.random() * span,
        cross: pick(innerLines) + (Math.random() < 0.5 ? walkOffset : -walkOffset),
        speed: randRange(WALK_SPEED),
      };
      person.rotation.y = headingYaw(axis, dir);
      scene.add(person);
      walkers.push(walker);

      if (walkClip) {
        const mixer = new THREE.AnimationMixer(person);
        const action = mixer.clipAction(walkClip);
        action.timeScale = walker.speed / 1.3; // 걷는 속도에 발 맞추기
        action.time = Math.random() * walkClip.duration; // 모두 같은 포즈로 걷지 않게
        action.play();
        mixers.push(mixer);
      }
    }
  } catch (err) {
    console.warn('행인 에셋 로드 실패 — 차량만 통행합니다', err);
  }

  const onRoad = (along) => lines.some((line) => Math.abs(along - line) < roadHalf);

  function update(dt) {
    for (const { cars: fleet, instances } of fleets) {
      fleet.forEach((car, i) => {
        car.along += car.dir * car.speed * dt;
        // 도시 끝에 닿으면 반대편에서 다시 들어온다
        if (car.along > rangeMax) car.along -= span;
        else if (car.along < rangeMin) car.along += span;
        const [x, z] = car.axis === 'x' ? [car.along, car.cross] : [car.cross, car.along];
        instances.set(i, x, roadY, z, headingYaw(car.axis, car.dir));
      });
    }

    for (const w of walkers) {
      w.along += w.dir * w.speed * dt;
      if ((w.along > rangeMax && w.dir > 0) || (w.along < rangeMin && w.dir < 0)) {
        w.dir *= -1; // 끝에서 돌아선다
        w.obj.rotation.y = headingYaw(w.axis, w.dir);
      }
      const y = onRoad(w.along) ? roadY : 0; // 길을 건널 때는 연석 아래로 내려선다
      if (w.axis === 'x') w.obj.position.set(w.along, y, w.cross);
      else w.obj.position.set(w.cross, y, w.along);
    }
    for (const mixer of mixers) mixer.update(dt);
  }
  update(0);

  return { update, carCount: cars.length, walkerCount: walkers.length };
}
