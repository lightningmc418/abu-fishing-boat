import * as THREE from 'three';
import { surfaceHeightAt } from '../fishing/wave';

// 一小群银鱼依次跃出。鱼身沿弹道切线转动，落点跟随海面。
export function createShoal(scene: THREE.Scene) {
  const group = new THREE.Group();
  scene.add(group);
  const skin = new THREE.MeshStandardMaterial({ color: 0x92cddd, flatShading: true, roughness: 0.36 });
  const body = new THREE.OctahedronGeometry(1);
  const ring = new THREE.RingGeometry(0.91, 1, 16);
  const fish = Array.from({length: 4}, () => {
    const root = new THREE.Group();
    const trunk = new THREE.Mesh(body, skin);
    trunk.scale.set(0.21, 0.055, 0.043);
    const tail = new THREE.Mesh(body, skin);
    tail.scale.set(0.058, 0.072, 0.019);
    tail.position.x = -0.205;
    root.add(trunk, tail);
    const ripple = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({
      color: 0xe0fbff, transparent: true, depthWrite: false, side: THREE.DoubleSide
    }));
    ripple.rotation.x = -Math.PI / 2;
    group.add(root, ripple);
    return {root, ripple};
  });
  let start = 12, x = -5, z = -12;
  return (t: number) => {
    if (t > start + 3) {
      start = t + 35 + Math.random() * 50;
      x = Math.random() < 0.5 ? -6 : 3;
      z = -10 - Math.random() * 8;
    }
    group.visible = t >= start;
    if (!group.visible) return;
    fish.forEach(({root, ripple}, i) => {
      const age = t - start - i * 0.24;
      const duration = 0.64 + i * 0.035;
      const px = x + i * 0.36 + Math.min(age, duration) * 2.8;
      const pz = z - (i % 2) * 0.9;
      const sea = surfaceHeightAt(px, pz, t);
      root.visible = age >= 0 && age < duration;
      root.position.set(px, sea + 4.905 * age * (duration - age), pz);
      root.rotation.z = Math.atan2(4.905 * (duration - 2 * age), 2.8);
      const a = age - duration;
      ripple.visible = a >= 0 && a < 1;
      if (ripple.visible) {
        ripple.position.set(px, sea + 0.025, pz);
        ripple.scale.setScalar(0.1 + a * 0.62);
        ripple.material.opacity = (1-a) * 0.72;
      }
    });
  };
}
