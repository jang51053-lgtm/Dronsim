import * as THREE from 'three';

// 오브젝트를 지정한 치수에 맞춰 균일 스케일하고, 밑면이 y=0 / 가로세로 중심이
// (0,0)에 오도록 자식으로 감싼 래퍼 그룹을 반환한다. 이후 이 래퍼를 clone해서
// wrapper.position.set(x, 지면높이, z)만 하면 정확히 바닥에 붙는다.
// (재배치 오프셋을 원본 오브젝트의 position에 직접 넣으면, 나중에 배치할 때
// 그 position을 다시 덮어써서 오프셋이 날아가 버리므로 래퍼로 분리해야 한다.)
// 원본 에셋마다 피벗 위치/스케일이 제각각이라 (export 파이프라인이 달라 원점이
// sheet 배치 좌표에 남아있기도 함) 매번 이렇게 정규화해야 안전하다.
export function wrapNormalized(obj, targetDim, axis) {
  const box0 = new THREE.Box3().setFromObject(obj);
  const size0 = box0.getSize(new THREE.Vector3());
  const raw = axis === 'y' ? size0.y : Math.max(size0.x, size0.z);
  const scale = raw > 1e-6 ? targetDim / raw : 1;
  return wrapRescaled(obj, scale);
}

export function wrapRescaled(obj, scale) {
  obj.scale.multiplyScalar(scale);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const center = box.getCenter(new THREE.Vector3());
  obj.position.x -= center.x;
  obj.position.z -= center.z;
  obj.position.y -= box.min.y;
  const wrapper = new THREE.Group();
  wrapper.add(obj);
  return wrapper;
}
