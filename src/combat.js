import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// 전투 모드(3단계): 넓은 아레나에서 엄폐물을 방패 삼아 AI 드론과 겨루는 비행 슈팅.
// PRD 3.4 "안 B. 탄막형 대결" + 안전한 톤(격추 대신 정지/귀환 표현)을 따른다.

const ARENA_HALF = 200;
const PLAYER_HP_MAX = 100;
const AMMO_MAX = 60;
const AMMO_START = 40;
const FIRE_COOLDOWN = 0.22;
const BULLET_SPEED = 95;
const BULLET_LIFE = 2.2;
const BULLET_DAMAGE = 12;
const RESPAWN_INVULN = 2.5;

const ENEMY_TYPES = {
  bot: { file: 'bot-drone.glb', label: '대형', width: 3.2, hp: 70, speed: 13, keepDist: 34, fireCd: 2.0, damage: 9, bulletSpeed: 46, radius: 1.9 },
  stinger: { file: 'stinger-drone.glb', label: '중형', width: 2.4, hp: 42, speed: 20, keepDist: 26, fireCd: 1.4, damage: 6, bulletSpeed: 52, radius: 1.4 },
  little: { file: 'little-drone.glb', label: '소형', width: 1.6, hp: 26, speed: 26, keepDist: 18, fireCd: 1.1, damage: 4, bulletSpeed: 58, radius: 1.0 },
};

// 선분이 박스를 지나는지(슬랩 판정) — 엄폐물 뒤에 있으면 적이 쏘지 못하게 하는 데 쓴다.
function segmentHitsBox(ax, ay, az, bx, by, bz, box) {
  let t0 = 0;
  let t1 = 1;
  const d = [bx - ax, by - ay, bz - az];
  const o = [ax, ay, az];
  const mn = [box.min.x, box.min.y, box.min.z];
  const mx = [box.max.x, box.max.y, box.max.z];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-8) {
      if (o[i] < mn[i] || o[i] > mx[i]) return false;
      continue;
    }
    let tA = (mn[i] - o[i]) / d[i];
    let tB = (mx[i] - o[i]) / d[i];
    if (tA > tB) { const tmp = tA; tA = tB; tB = tmp; }
    if (tA > t0) t0 = tA;
    if (tB < t1) t1 = tB;
    if (t0 > t1) return false;
  }
  return true;
}

function padTexture(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#eceff1';
  ctx.beginPath();
  ctx.arc(128, 128, 120, 0, Math.PI * 2);
  ctx.fill();
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export async function createCombatArena(ctx) {
  const {
    scene, camera, drone, state, collisionBoxes,
    wrapNormalized, placeInstance, assetUrl, setMissionText, DRONE_RADIUS, hud,
  } = ctx;

  const loader = new GLTFLoader();
  const loadScene = (path) => loader.loadAsync(assetUrl(path)).then((g) => g.scene);

  const [bigB, redB, brownB, greenB, dumpsterSrc, fenceSrc, boxSrc, botSrc, stingerSrc, littleSrc] = await Promise.all([
    loadScene('assets/city/big-building.glb'),
    loadScene('assets/city/building-red.glb'),
    loadScene('assets/city/brown-building.glb'),
    loadScene('assets/city/building-green.glb'),
    loadScene('assets/city/dumpster.glb'),
    loadScene('assets/city/fence.glb'),
    loadScene('assets/addon/box.glb'),
    loadScene(`assets/enemy/${ENEMY_TYPES.bot.file}`),
    loadScene(`assets/enemy/${ENEMY_TYPES.stinger.file}`),
    loadScene(`assets/enemy/${ENEMY_TYPES.little.file}`),
  ]);

  // ---- 지면 / 경계 ----
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA_HALF * 2.4, ARENA_HALF * 2.4),
    new THREE.MeshStandardMaterial({ color: 0x77808a })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  collisionBoxes.push(new THREE.Box3(
    new THREE.Vector3(-ARENA_HALF * 2, -20, -ARENA_HALF * 2),
    new THREE.Vector3(ARENA_HALF * 2, 0, ARENA_HALF * 2)
  ));

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.12, side: THREE.DoubleSide });
  const WALL_H = 120;
  for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF * 2, WALL_H), wallMat);
    wall.position.set(sx * ARENA_HALF, WALL_H / 2, sz * ARENA_HALF);
    if (sx !== 0) wall.rotation.y = Math.PI / 2;
    scene.add(wall);
    const t = 6;
    collisionBoxes.push(new THREE.Box3(
      new THREE.Vector3(
        sx !== 0 ? sx * ARENA_HALF - t : -ARENA_HALF,
        0,
        sz !== 0 ? sz * ARENA_HALF - t : -ARENA_HALF
      ),
      new THREE.Vector3(
        sx !== 0 ? sx * ARENA_HALF + t : ARENA_HALF,
        WALL_H,
        sz !== 0 ? sz * ARENA_HALF + t : ARENA_HALF
      )
    ));
  }

  // ---- 엄폐물(방패로 쓰는 오브젝트) ----
  const coverTemplates = [
    wrapNormalized(bigB, 30, 'y'),
    wrapNormalized(redB, 16, 'y'),
    wrapNormalized(brownB, 22, 'y'),
    wrapNormalized(greenB, 12, 'y'),
  ];
  const dumpster = wrapNormalized(dumpsterSrc, 1.6, 'y');
  const fence = wrapNormalized(fenceSrc, 1.6, 'y');

  // 출격 지점과 보급소 주변은 비워둬야 시야가 막히지 않는다
  const KEEP_CLEAR = [
    { x: 0, z: ARENA_HALF - 25, r: 58 }, // 출격 지점(추격 카메라가 뒤쪽 18m에 서므로 넉넉히)
    { x: -30, z: 150, r: 26 },            // 충전 패드
    { x: 30, z: 150, r: 26 },             // 수리 패드
    { x: 0, z: 120, r: 22 },              // 탄약 상자
    { x: -110, z: -40, r: 22 },
    { x: 115, z: -35, r: 22 },
  ];
  const tooCloseToClearZone = (x, z) => KEEP_CLEAR.some((c) => Math.hypot(x - c.x, z - c.z) < c.r);

  const coverBoxes = [];
  let coverIndex = 0;
  for (let gx = -2; gx <= 2; gx++) {
    for (let gz = -2; gz <= 2; gz++) {
      if (gx === 0 && gz === 0) continue; // 중앙은 열린 공간
      const jitterX = (Math.random() - 0.5) * 16;
      const jitterZ = (Math.random() - 0.5) * 16;
      const x = gx * 68 + jitterX;
      const z = gz * 68 + jitterZ;
      if (tooCloseToClearZone(x, z)) continue;
      const tpl = coverTemplates[coverIndex % coverTemplates.length];
      coverIndex += 1;
      const inst = placeInstance(tpl, x, z, 0, Math.round(Math.random() * 3) * (Math.PI / 2));
      inst.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(inst);
      if (!b.isEmpty()) {
        collisionBoxes.push(b);
        coverBoxes.push(b);
      }
      // 낮은 엄폐물도 섞어서 저공 비행 시 숨을 곳을 만든다
      if (Math.random() < 0.7 && !tooCloseToClearZone(x + 14, z - 10)) {
        placeInstance(dumpster, x + 14, z - 10, 0, Math.random() * Math.PI);
        placeInstance(fence, x - 12, z + 12, 0, Math.PI / 2);
      }
    }
  }

  // ---- 보급소(탄약 / 충전 / 수리) ----
  const ammoTemplate = wrapNormalized(boxSrc, 1.6, 'y');
  const ammoCrates = [
    { pos: new THREE.Vector3(0, 0, 120), mesh: null, timer: 0 },
    { pos: new THREE.Vector3(-110, 0, -40), mesh: null, timer: 0 },
    { pos: new THREE.Vector3(115, 0, -35), mesh: null, timer: 0 },
  ];
  for (const crate of ammoCrates) {
    crate.mesh = placeInstance(ammoTemplate, crate.pos.x, crate.pos.z, 1.2, 0);
  }

  const chargeTex = padTexture((c) => {
    c.strokeStyle = '#43a047';
    c.lineWidth = 12;
    c.stroke();
    c.fillStyle = '#43a047';
    c.beginPath();
    c.moveTo(150, 30); c.lineTo(95, 140); c.lineTo(125, 140);
    c.lineTo(105, 220); c.lineTo(168, 108); c.lineTo(136, 108);
    c.closePath();
    c.fill();
  });
  const repairTex = padTexture((c) => {
    c.strokeStyle = '#e53935';
    c.lineWidth = 12;
    c.stroke();
    c.fillStyle = '#e53935';
    c.fillRect(108, 58, 40, 140);
    c.fillRect(58, 108, 140, 40);
  });

  const PAD_RADIUS = 7;
  function makePad(texture, x, z) {
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(PAD_RADIUS, 32),
      new THREE.MeshStandardMaterial({ map: texture })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(x, 0.03, z);
    scene.add(pad);
    return pad;
  }
  const chargePad = makePad(chargeTex, -30, 150);
  const repairPad = makePad(repairTex, 30, 150);

  // ---- 플레이어 상태 ----
  const SPAWN = new THREE.Vector3(0, DRONE_RADIUS, ARENA_HALF - 25);
  state.combatMode = true;
  state.hp = PLAYER_HP_MAX;
  state.hpMax = PLAYER_HP_MAX;
  state.ammo = AMMO_START;
  state.ammoMax = AMMO_MAX;
  // 출격 지점은 아레나 가장자리라, 기수를 중앙(-Z) 쪽으로 돌려놓아야 전장이 보인다
  const SPAWN_YAW = Math.PI;
  function placeAtSpawn() {
    drone.position.copy(SPAWN);
    state.velocity.set(0, 0, 0);
    state.yaw = SPAWN_YAW;
  }
  placeAtSpawn();
  camera.position.set(SPAWN.x, SPAWN.y + 5, SPAWN.z + 16);

  let fireTimer = 0;
  let invulnTimer = 0;

  // ---- 발사체 ----
  const bulletGeo = new THREE.SphereGeometry(0.3, 8, 8);
  const playerBulletMat = new THREE.MeshStandardMaterial({ color: 0x4fc3f7, emissive: 0x0288d1, emissiveIntensity: 1.3 });
  const enemyBulletMat = new THREE.MeshStandardMaterial({ color: 0xffb74d, emissive: 0xef6c00, emissiveIntensity: 1.3 });
  const bullets = [];

  function spawnBullet(origin, dir, speed, damage, fromPlayer) {
    const mesh = new THREE.Mesh(bulletGeo, fromPlayer ? playerBulletMat : enemyBulletMat);
    mesh.position.copy(origin);
    scene.add(mesh);
    bullets.push({
      mesh,
      vel: dir.clone().normalize().multiplyScalar(speed),
      life: BULLET_LIFE,
      damage,
      fromPlayer,
    });
  }

  function pointInCover(p) {
    for (const box of coverBoxes) {
      if (p.x >= box.min.x && p.x <= box.max.x && p.y >= box.min.y && p.y <= box.max.y && p.z >= box.min.z && p.z <= box.max.z) return true;
    }
    return false;
  }

  function hasLineOfSight(a, b) {
    for (const box of coverBoxes) {
      if (segmentHitsBox(a.x, a.y, a.z, b.x, b.y, b.z, box)) return false;
    }
    return true;
  }

  // ---- 적 드론 ----
  const enemyTemplates = {
    bot: wrapNormalized(botSrc, ENEMY_TYPES.bot.width, 'xz'),
    stinger: wrapNormalized(stingerSrc, ENEMY_TYPES.stinger.width, 'xz'),
    little: wrapNormalized(littleSrc, ENEMY_TYPES.little.width, 'xz'),
  };

  const enemies = [];
  function spawnEnemy(typeKey, x, z) {
    const type = ENEMY_TYPES[typeKey];
    const group = enemyTemplates[typeKey].clone(true);
    group.position.set(x, 8 + Math.random() * 10, z);
    group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
    scene.add(group);
    enemies.push({
      type,
      group,
      hp: type.hp,
      vel: new THREE.Vector3(),
      fireTimer: 1 + Math.random() * 2,
      strafeDir: Math.random() < 0.5 ? 1 : -1,
      strafeTimer: 2 + Math.random() * 3,
      altOffset: 2 + Math.random() * 8,
    });
  }

  const ENEMY_PLAN = [
    ['little', -60, -60], ['little', 70, -50], ['stinger', -80, 40],
    ['stinger', 90, 60], ['bot', 0, -110], ['bot', -120, -10],
  ];
  for (const [key, x, z] of ENEMY_PLAN) spawnEnemy(key, x, z);
  let enemiesTotal = enemies.length;

  // ---- HUD ----
  if (hud.combatBox) hud.combatBox.hidden = false;
  function refreshHud() {
    if (hud.hpFill) hud.hpFill.style.width = `${Math.max(0, (state.hp / state.hpMax) * 100)}%`;
    if (hud.hpValue) hud.hpValue.textContent = `${Math.max(0, Math.round(state.hp))}`;
    if (hud.ammoValue) hud.ammoValue.textContent = `${state.ammo}`;
  }
  refreshHud();

  let cleared = false;
  function missionStatus(extra) {
    const left = enemies.length;
    if (left === 0 && enemiesTotal > 0) cleared = true;
    if (cleared) {
      setMissionText('전투 훈련 완료', '모든 상대 드론을 정지시켰습니다 — 자유롭게 비행해도 좋아요');
      return;
    }
    setMissionText(
      `전투 훈련 · 남은 상대 ${left}/${enemiesTotal}`,
      extra || '엄폐물 뒤에 숨어 이동하면서 상대 드론을 정지시키세요 (F 또는 발사 버튼)'
    );
  }
  missionStatus('발사: F키 또는 조종기의 발사 버튼 · 보급소에서 탄약/배터리/수리 가능');

  // ---- 재사용 임시 벡터 ----
  const tmpDir = new THREE.Vector3();
  const tmpSide = new THREE.Vector3();
  const tmpDesired = new THREE.Vector3();
  const muzzle = new THREE.Vector3();

  function pushOutOfCover(position, velocity, radius) {
    for (const box of collisionBoxes) {
      const cx = THREE.MathUtils.clamp(position.x, box.min.x, box.max.x);
      const cy = THREE.MathUtils.clamp(position.y, box.min.y, box.max.y);
      const cz = THREE.MathUtils.clamp(position.z, box.min.z, box.max.z);
      const dx = position.x - cx;
      const dy = position.y - cy;
      const dz = position.z - cz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq >= radius * radius || distSq < 1e-8) continue;
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const push = radius - dist;
      position.x += nx * push;
      position.y += ny * push;
      position.z += nz * push;
      // 속도를 통째로 줄이면 벽에 붙어 멈춰버리므로, 파고드는 성분만 제거해 미끄러지게 한다
      const vDotN = velocity.x * nx + velocity.y * ny + velocity.z * nz;
      if (vDotN < 0) {
        velocity.x -= vDotN * nx;
        velocity.y -= vDotN * ny;
        velocity.z -= vDotN * nz;
      }
    }
  }

  function damagePlayer(amount) {
    if (invulnTimer > 0) return;
    state.hp -= amount;
    refreshHud();
    if (state.hp <= 0) {
      state.hp = state.hpMax;
      state.ammo = Math.max(state.ammo, 20);
      state.battery = Math.max(state.battery, 45);
      placeAtSpawn();
      invulnTimer = RESPAWN_INVULN;
      refreshHud();
      missionStatus('기체가 손상되어 정비소로 귀환했습니다 — 다시 출격!');
    }
  }

  // 초등학생도 맞힐 수 있도록, 정면 부채꼴 안에 있는 가장 가까운 상대에게
  // 조준을 살짝 보정해준다(완전 자동조준은 아니고 방향을 잡아주는 정도).
  const AIM_ASSIST_RANGE = 90;
  const AIM_ASSIST_COS = Math.cos(THREE.MathUtils.degToRad(35));

  function aimDirection(out, forward) {
    let best = null;
    let bestDist = Infinity;
    for (const enemy of enemies) {
      const toEnemy = enemy.group.position.clone().sub(drone.position);
      const dist = toEnemy.length();
      if (dist > AIM_ASSIST_RANGE || dist < 1e-3) continue;
      if (toEnemy.clone().multiplyScalar(1 / dist).dot(forward) < AIM_ASSIST_COS) continue;
      if (!hasLineOfSight(drone.position, enemy.group.position)) continue;
      if (dist < bestDist) {
        bestDist = dist;
        // 탄이 날아가는 동안 상대가 움직이는 만큼 앞을 겨냥(리드샷)
        best = toEnemy.addScaledVector(enemy.vel, dist / BULLET_SPEED).normalize();
      }
    }
    return best ? out.copy(best) : out.copy(forward);
  }

  function tryFire() {
    if (fireTimer > 0) return;
    if (state.ammo <= 0) {
      missionStatus('탄약이 없습니다 — 보급 상자에서 탄약을 채우세요');
      fireTimer = 0.6;
      return;
    }
    state.ammo -= 1;
    fireTimer = FIRE_COOLDOWN;
    const forward = tmpSide.set(Math.sin(state.yaw), 0, Math.cos(state.yaw));
    aimDirection(tmpDir, forward);
    muzzle.copy(drone.position).addScaledVector(tmpDir, 1.8).setY(drone.position.y + 0.2);
    spawnBullet(muzzle, tmpDir, BULLET_SPEED, BULLET_DAMAGE, true);
    refreshHud();
  }

  function updateBullets(dt) {
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      let dead = b.life <= 0 || b.mesh.position.y < 0.2 || pointInCover(b.mesh.position);

      if (!dead && b.fromPlayer) {
        for (let e = enemies.length - 1; e >= 0; e--) {
          const enemy = enemies[e];
          if (b.mesh.position.distanceTo(enemy.group.position) < enemy.type.radius + 0.4) {
            enemy.hp -= b.damage;
            dead = true;
            if (enemy.hp <= 0) {
              scene.remove(enemy.group);
              enemies.splice(e, 1);
              state.ammo = Math.min(state.ammoMax, state.ammo + 6);
              refreshHud();
              if (enemies.length === 0) {
                missionStatus();
              } else {
                missionStatus(`좋아요! 상대 드론 1기를 정지시켰습니다 (남은 ${enemies.length}기)`);
              }
            }
            break;
          }
        }
      } else if (!dead && !b.fromPlayer) {
        if (b.mesh.position.distanceTo(drone.position) < DRONE_RADIUS + 0.5) {
          damagePlayer(b.damage);
          dead = true;
        }
      }

      if (dead) {
        scene.remove(b.mesh);
        bullets.splice(i, 1);
      }
    }
  }

  function updateEnemies(dt) {
    for (const enemy of enemies) {
      const type = enemy.type;
      tmpDir.subVectors(drone.position, enemy.group.position);
      const dist = tmpDir.length();
      if (dist > 1e-4) tmpDir.multiplyScalar(1 / dist);

      const radial = THREE.MathUtils.clamp((dist - type.keepDist) / 10, -1, 1);
      tmpDesired.copy(tmpDir).multiplyScalar(radial * type.speed);
      tmpSide.set(-tmpDir.z, 0, tmpDir.x).multiplyScalar(enemy.strafeDir * type.speed * 0.55);
      tmpDesired.add(tmpSide);
      tmpDesired.y = THREE.MathUtils.clamp(
        (drone.position.y + enemy.altOffset) - enemy.group.position.y,
        -1, 1
      ) * type.speed * 0.5;

      enemy.vel.lerp(tmpDesired, Math.min(1, 3 * dt));
      enemy.group.position.addScaledVector(enemy.vel, dt);
      if (enemy.group.position.y < 3) {
        enemy.group.position.y = 3;
        enemy.vel.y = Math.max(0, enemy.vel.y);
      }
      pushOutOfCover(enemy.group.position, enemy.vel, type.radius);
      enemy.group.rotation.y = Math.atan2(
        drone.position.x - enemy.group.position.x,
        drone.position.z - enemy.group.position.z
      );

      enemy.strafeTimer -= dt;
      if (enemy.strafeTimer <= 0) {
        enemy.strafeDir *= -1;
        enemy.strafeTimer = 2 + Math.random() * 3;
      }

      enemy.fireTimer -= dt;
      if (enemy.fireTimer <= 0 && dist < type.keepDist * 2 && hasLineOfSight(enemy.group.position, drone.position)) {
        const aim = tmpSide.copy(drone.position).sub(enemy.group.position).normalize();
        aim.x += (Math.random() - 0.5) * 0.08;
        aim.y += (Math.random() - 0.5) * 0.08;
        aim.z += (Math.random() - 0.5) * 0.08;
        spawnBullet(enemy.group.position, aim, type.bulletSpeed, type.damage, false);
        enemy.fireTimer = type.fireCd * (0.8 + Math.random() * 0.6);
      }
    }
  }

  function updatePickups(dt) {
    for (const crate of ammoCrates) {
      if (crate.timer > 0) {
        crate.timer -= dt;
        if (crate.timer <= 0) crate.mesh.visible = true;
        continue;
      }
      crate.mesh.rotation.y += dt * 1.2;
      if (drone.position.distanceTo(crate.mesh.position) < 4) {
        state.ammo = Math.min(state.ammoMax, state.ammo + 20);
        crate.mesh.visible = false;
        crate.timer = 12;
        refreshHud();
        missionStatus('탄약을 보급했습니다');
      }
    }

    const onPad = (pad) => Math.hypot(drone.position.x - pad.position.x, drone.position.z - pad.position.z) < PAD_RADIUS
      && drone.position.y < DRONE_RADIUS + 2;

    if (onPad(chargePad) && state.battery < 100) {
      state.battery = Math.min(100, state.battery + 9 * dt);
    }
    if (onPad(repairPad) && state.hp < state.hpMax) {
      state.hp = Math.min(state.hpMax, state.hp + 18 * dt);
      refreshHud();
    }
  }

  function update(dt) {
    if (fireTimer > 0) fireTimer -= dt;
    if (invulnTimer > 0) invulnTimer -= dt;

    if (state.keys['KeyF'] || state.fire || (state.pad && state.pad.fire)) tryFire();

    // 배터리가 바닥나면 멈추는 대신 정비소로 귀환시킨다(수업용 톤)
    if (state.battery <= 0) {
      state.battery = 35;
      placeAtSpawn();
      invulnTimer = RESPAWN_INVULN;
      missionStatus('배터리가 떨어져 정비소로 귀환했습니다 — 충전 패드를 이용하세요');
    }

    updateEnemies(dt);
    updateBullets(dt);
    updatePickups(dt);
  }

  return { update };
}
