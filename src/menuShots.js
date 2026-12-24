// 시작 화면 그림의 구도. 배경은 tools/menu-shots.html에서 미리 찍어 두고(public/assets/menu),
// 드론만 시작 화면에서 같은 카메라로 그려 겹친다 — 그래야 고른 색이 카드에도 나타난다.
export const SHOT_WIDTH = 720;
export const SHOT_HEIGHT = 640;

export const MENU_SHOTS = {
  training: {
    camera: { position: [4.4, 14, -4.6], target: [0.7, 12, 8], fov: 40 },
    drone: { position: [1.5, 12.1, 2], rotation: [0.26, -0.2, -0.14] },
    sun: 0xfff4e0,
  },
  coding: {
    camera: { position: [9.4, 14, -10], target: [3.3, 4.5, 5], fov: 40 },
    drone: { position: [4.2, 6.9, -1.6], rotation: [0.1, 0.35, 0] },
    sun: 0xfff4e0,
  },
  city: {
    camera: { position: [26.5, 15.5, -52], target: [21, 11, -30], fov: 48 },
    drone: { position: [23.7, 13, -45.6], rotation: [0.14, Math.PI - 0.55, 0.06], carrying: true },
    sun: 0xfff4e0,
  },
  farm: {
    camera: { position: [5.8, 6.4, 23.6], target: [-0.6, 1.6, 34], fov: 46 },
    drone: { position: [2, 3.6, 30], rotation: [0.16, 0, -0.05], sprayer: true },
    sun: 0xfff4e0,
  },
  show: {
    camera: { position: [0, 30, -152], target: [0, 45, -88], fov: 46 },
    drone: { position: [1.7, 30.6, -142], rotation: [0.1, 0.5, 0.06] },
    sun: 0xb8c8ff,
  },
  combat: {
    camera: { position: [3.6, 12.4, 8.6], target: [-0.4, 10.3, -10], fov: 42 },
    drone: { position: [1.4, 10, 1.2], rotation: [0.2, Math.PI + 0.25, 0.16], turret: true },
    sun: 0xffc79a,
  },
  // 메인 화면 전체 배경(드론은 따로 떠 있다)
  hero: {
    camera: { position: [-6, 34, -150], target: [4, 29, 0], fov: 50 },
  },
};
