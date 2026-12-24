import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRONE_COLORS, createDroneModel, loadDroneColor, saveDroneColor } from './drone.js';
import { MENU_SHOTS, SHOT_WIDTH, SHOT_HEIGHT } from './menuShots.js';
import { wrapNormalized } from './normalize.js';
import { createSprayer } from './farmProps.js';

// 시작 화면: 가운데에서 도는 내 드론, 색 고르기, 모드 카드.
// 카드의 드론도 고른 색을 따라가도록, 색이 바뀔 때마다 카드의 드론을 모두 다시 그린다.

function setLights(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  return sun;
}

export function createMenu({ assetUrl, unlocks }) {
  const screen = document.getElementById('startScreen');
  const canvas = document.getElementById('dronePreview');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let color = loadDroneColor();
  let applyColor = () => {};
  let running = true;
  let renderer = null;

  // ---- 색 고르기 ----
  const swatches = DRONE_COLORS.map((c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.style.setProperty('--swatch', `#${c.shell.toString(16).padStart(6, '0')}`);
    btn.setAttribute('aria-label', `드론 색 ${c.name}`);
    btn.setAttribute('aria-pressed', String(c === color));
    btn.addEventListener('click', () => {
      color = c;
      saveDroneColor(c.id);
      swatches.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      applyColor();
    });
    document.getElementById('droneColors').append(btn);
    return btn;
  });

  async function build3D() {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    const [hero, cardDrone, box] = await Promise.all([
      createDroneModel(assetUrl),
      createDroneModel(assetUrl),
      new GLTFLoader().loadAsync(assetUrl('assets/addon/box.glb')).then((g) => wrapNormalized(g.scene, 0.8, 'y')),
    ]);
    const cardTurret = await cardDrone.mountTurret();
    if (unlocks.camera) hero.mountCamera(new THREE.Object3D()); // 해금한 장비는 메인 화면 드론에도 달린다
    if (unlocks.turret) await hero.mountTurret();
    if (!running) return;

    // ---- 카드의 드론 ----
    const cardScene = new THREE.Scene();
    const cardSun = setLights(cardScene);
    box.position.y = -1.08;
    const sprayer = createSprayer();
    cardDrone.group.add(box, sprayer);
    cardDrone.spinRotors(0.9, 0.01); // 날아가는 중이므로 프로펠러 잔상을 켠다
    cardScene.add(cardDrone.group);
    const cards = [...screen.querySelectorAll('.card-drone')].map((el) => {
      el.width = SHOT_WIDTH;
      el.height = SHOT_HEIGHT;
      const shot = MENU_SHOTS[el.dataset.shot];
      const camera = new THREE.PerspectiveCamera(shot.camera.fov, SHOT_WIDTH / SHOT_HEIGHT, 0.1, 100);
      camera.position.set(...shot.camera.position);
      camera.lookAt(...shot.camera.target);
      return { ctx: el.getContext('2d'), shot, camera };
    });
    function drawCards() {
      renderer.setPixelRatio(1);
      renderer.setSize(SHOT_WIDTH, SHOT_HEIGHT, false);
      for (const { ctx, shot, camera } of cards) {
        cardDrone.group.position.set(...shot.drone.position);
        cardDrone.group.rotation.set(...shot.drone.rotation);
        cardTurret.visible = !!shot.drone.turret;
        box.visible = !!shot.drone.carrying;
        sprayer.visible = !!shot.drone.sprayer;
        cardSun.color.set(shot.sun);
        renderer.render(cardScene, camera);
        ctx.clearRect(0, 0, SHOT_WIDTH, SHOT_HEIGHT);
        ctx.drawImage(renderer.domElement, 0, 0);
      }
      fitHero(); // 같은 캔버스를 빌려 썼으니 크기를 되돌린다
    }

    // ---- 가운데 드론 ----
    const scene = new THREE.Scene();
    setLights(scene);
    scene.add(hero.group);
    hero.group.rotation.y = 0.6;
    const camera = new THREE.PerspectiveCamera(30, 2, 0.1, 50);
    let fitted = '';
    function fitHero() {
      const { clientWidth: w, clientHeight: h } = canvas;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(Math.max(1, w), Math.max(1, h), false);
      camera.aspect = Math.max(1, w) / Math.max(1, h);
      // 폭이 좁아도 프로펠러 끝이 잘리지 않게 물러선다
      camera.position.set(0, 2.1, 4.9).multiplyScalar(Math.max(1, 1.45 / camera.aspect));
      camera.lookAt(0, -0.1, 0);
      camera.updateProjectionMatrix();
      fitted = `${w}x${h}`;
    }

    applyColor = () => {
      hero.setColor(color);
      cardDrone.setColor(color);
      drawCards();
    };
    applyColor();
    screen.classList.add('ready');

    let last = performance.now();
    function frame(now) {
      if (!running) return;
      requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (fitted !== `${canvas.clientWidth}x${canvas.clientHeight}`) fitHero();
      if (!reduceMotion) {
        hero.group.rotation.y += dt * 0.5;
        hero.group.position.y = Math.sin(now / 900) * 0.05;
      }
      hero.spinRotors(0.5, dt);
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }
  build3D().catch((err) => console.warn('시작 화면의 드론을 띄우지 못했습니다', err));

  return {
    getColor: () => color,
    // 게임을 시작하면 그래픽 자원을 돌려준다
    close() {
      running = false;
      renderer?.dispose();
      renderer?.forceContextLoss();
      screen.remove();
    },
  };
}
