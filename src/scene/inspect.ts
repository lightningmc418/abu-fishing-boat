import * as THREE from 'three';

import { createFish } from '../fish/fish';
import { speciesById } from '../fishing/species';
import type { StoredFish } from '../game/economy';

/**
 * 冷藏箱特写：从第一人称眼位推上去，箱盖掀开，里面摆着真渔获。
 *
 * 这一版只剩冷藏箱——饵盒改成了 HTML 面板（288 种饵，3D 特写里点不过来），
 * 于是"两种特写共用一套推轨"的抽象也跟着少了半边，代码直接塌成一件。
 */
interface Deps {
  boat: THREE.Group;
  hud: { setInspect: (text: string | null) => void; toast: (s: string) => void };
  economy: { hold: StoredFish[]; capacity: number; holdValue: number };
  onExit: () => void;
}

export class Inspect {
  active = false;
  private k = 0;
  private t = 0;
  private root: THREE.Object3D | null = null;
  private sig = '';
  private readonly display = new THREE.Group();
  private readonly eyeLocal = new THREE.Vector3();
  private readonly lookLocal = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly mat = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();

  constructor(private readonly deps: Deps) {
    this.display.name = 'inspect-content';
    this.display.visible = false;
  }

  open(root: THREE.Object3D) {
    if (this.active) return;
    this.active = true;
    this.root = root;
    this.sig = 'opening';
    if (this.display.parent !== root) root.add(this.display);
    this.rebuild();
    this.deps.hud.setInspect(this.caption());
  }

  debugSnap() {
    this.k = 1;
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.clear();
    this.deps.hud.setInspect(null);
    this.deps.onExit();
  }

  get busy() {
    return this.k > 0.02 || this.active;
  }

  private caption(): string {
    const n = this.deps.economy.hold.length;
    if (!n) return '空舱 · 一条鱼也没有 · 点击返回';
    const shown = Math.min(4, n);
    const more = n > shown ? ` · 还有 ${n - shown} 条压在下层` : '';
    return `冰舱 ${n}/${this.deps.economy.capacity} 条 · 估值 ¥${this.deps.economy.holdValue.toLocaleString('zh-CN')}${more} · 点击返回`;
  }

  private clear() {
    for (const child of [...this.display.children]) {
      this.display.remove(child);
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        const drop = (x: THREE.Material) => {

          // 鱼皮贴图由图鉴、冰舱和上鱼动画共用。
          x.dispose();
        };
        if (Array.isArray(mat)) mat.forEach(drop);
        else if (mat) drop(mat);
      });
    }
    this.display.visible = false;
  }

  private rebuild() {
    this.buildCooler();
    this.display.visible = true;

  }

  private buildCooler() {
    const hold = this.deps.economy.hold;
    const sig = hold.map((f) => `${f.id}:${f.mass.toFixed(2)}`).join('|');
    if (sig === this.sig) return;
    this.sig = sig;

    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xeaf8ff,
      roughness: 0.28,
      transparent: true,
      opacity: 0.86,
    });
    for (let i = 0; i < 28; i++) {
      const s = 0.026 + (i % 3) * 0.011;
      const ice = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.9, s * 0.82), iceMat);
      ice.position.set(
        -0.19 + ((i * 37) % 100) / 100 * 0.38,
        0.082 + (i % 4) * 0.009 + (i%3===0 ? Math.max(0,Math.ceil(hold.length/4)-1)*0.044 : 0),
        -0.12 + ((i * 53) % 100) / 100 * 0.24,
      );
      ice.rotation.set((i % 5) * 0.5 - 0.5, (i % 7) * 0.9, (i % 3) * 0.4 - 0.4);
      ice.userData.rest = ice.position.x;
      this.display.add(ice);
    }

    // 每层放四条，最多三层。
    const count = Math.min(12, hold.length);
    for (let i = 0; i < count; i++) {
      const f = hold[i];
      const sp = speciesById(f.id);
      // 贴图键要用**变体**（`{底图}-{0..5}`），不是科底图：
      // 只给科底图的话，冰舱里 4 条不同种会贴同一张图（"重复鱼"）
      const art = f.base ?? sp?.art ?? 'round-scad-0';
      const tint = sp?.color ?? f.color;
      const fish = createFish({
        length: 0.145 + Math.min(0.02, f.mass * 0.002),
        girth: 0.078,
        width: 0.031,
        color: tint,
        belly: f.belly,
        stripe: sp?.accent ?? '#888888',
        fin: sp ? new THREE.Color(sp.fin).getHex() : undefined,
        seed: (i * 7 + 3) % 29,
        pattern: sp?.pattern ?? 'stripes',
        species: art,
        tint,
      });
      const cx = i % 2;
      const row = Math.floor(i/2)%2;
      fish.position.set(-0.093 + cx * 0.186, 0.102 + Math.floor(i/4)*0.044, -0.066 + row * 0.132 + Math.floor(i/4)*0.009);
      const flip = (i + Math.floor(i/4)) % 2 ? Math.PI : 0;
      fish.rotation.set(-Math.PI * 0.48, flip + (i % 3) * 0.10 - 0.10, 0);
      this.display.add(fish);
    }
  }

  /** 点一下就关：冷箱没有可点的东西，整块画面就是"返回" */
  tap(): 'close' {
    this.close();
    return 'close';
  }

  apply(camera: THREE.PerspectiveCamera, dt: number): boolean {
    this.t += dt;
    const speed = 1 / 0.55;
    const target = this.active ? 1 : 0;
    this.k += Math.sign(target - this.k) * Math.min(Math.abs(target - this.k), dt * speed);

    if (this.k <= 0.0002 && !this.active) {
      if (this.display.parent) this.display.parent.remove(this.display);
      this.display.visible = false;
      return false;
    }
    if (!this.root) return false;
    this.display.visible = true;

    this.display.children.forEach((obj,i) => {
      if (obj.userData.rest !== undefined) obj.position.x = obj.userData.rest + Math.sin(this.t*1.6+i)*0.004;
    });
    const p = this.root.position;
    this.eyeLocal.set(p.x - 0.03, p.y + 1.02, p.z + 0.56 + Math.sin(this.t * 0.6) * 0.012);
    this.lookLocal.set(p.x, p.y + 0.03, p.z - 0.02);

    this.deps.boat.updateMatrixWorld();
    this.tmpPos.copy(this.eyeLocal).applyMatrix4(this.deps.boat.matrixWorld);
    this.tmpLook.copy(this.lookLocal).applyMatrix4(this.deps.boat.matrixWorld);

    this.up.set(0, 1, 0).applyQuaternion(this.deps.boat.quaternion);
    this.mat.lookAt(this.tmpPos, this.tmpLook, this.up);
    this.q.setFromRotationMatrix(this.mat);

    const e = this.k * this.k * (3 - 2 * this.k);
    camera.position.lerp(this.tmpPos, e);
    camera.quaternion.slerp(this.q, e);
    camera.updateMatrixWorld();
    return this.k > 0.02;
  }
}
