import * as THREE from 'three';
import { fishSkin, finTexture, type FishPattern } from '../art/textures';

export interface FishOptions {
  length?: number;
  girth?: number;
  width?: number;
  /** 支持 '#rrggbb' 字符串：冰舱里直接拿存档的颜色建鱼 */
  color?: number | string;
  belly?: number | string;
  fin?: number;
  stripe?: number | string;
  seed?: number;
  /** 体侧斑纹类型，决定鱼皮贴图 */
  pattern?: FishPattern;
  /**
   * 鱼种 id。给了它就用**真实鱼的侧视图**当贴图（public/fish/tex/{id}.png），
   * 不再画程序化鳞片。见 `fishPhoto`。
   */
  species?: string;
  /** 同一种底图的不同种：用体色做乘法微调（不会盖掉照片的明暗） */
  tint?: string;
}

/**
 * 鱼皮：一张真实的侧视图，而不是算出来的鳞片。
 *
 * 这 8 张图本来就是同一条鱼的侧视照片（见 tools/fish-tex.py），
 * 抠好背景、补成不透明、正好是 bbox。把它按 **x/y 平面投影**贴到
 * 纺锤体上（见 `createFish` 里的 UV），两侧就各自是一整条鱼——
 * 颜色、斑点、鳃盖、鳍的位置全部对得上，不需要再猜。
 *
 * 共享缓存：冰舱里同时摆 4 条同类鱼时不该建 4 张纹理。
 */
const photoCache = new Map<string, THREE.Texture>();
function fishPhoto(id: string): THREE.Texture {
  const hit = photoCache.get(id);
  if (hit) return hit;
  // BASE_URL 结尾自带 `/`；项目页部署（/repo/ 子路径）也指得对
  const tex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}fish/tex/${id}.png`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  photoCache.set(id, tex);
  return tex;
}

function hex(v: number | string | undefined, fallback: string): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return '#' + v.toString(16).padStart(6, '0');
  return fallback;
}

/** 给只有三角面的低模片补 UV：整个片平铺一张图 */
function planeUV(geo: THREE.BufferGeometry, uvs: number[]) {
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * 程序化低多边形鱼。
 *
 * 结构刻意保持极简：一颗球当身体、三个三角片当鳍、四个小方块当眼睛。
 * "这是哪种鱼"完全由**贴图**回答——背深腹浅、鳞片、体侧斑纹、侧线、腹光，
 * 全部画在鱼皮里。这是 2000 年那批游戏的通用做法，
 * 也是唯一能在 500 面预算内做出 8 种可辨认鱼的办法。
 */
export function createFish(opts: FishOptions = {}): THREE.Group {
  const L = opts.length ?? 0.7;
  const key = opts.species ?? '';
  const G = (opts.girth ?? 0.26) * (/hairtail/.test(key) ? 0.46 : /mackerel/.test(key) ? 0.74 : /pomfret/.test(key) ? 1.42 : /grouper/.test(key) ? 1.1 : 1);
  const W = opts.width ?? 0.11;

  const backHex = hex(opts.color, '#3f6b80');
  const bellyHex = hex(opts.belly, '#f2fafd');
  const stripeHex = hex(opts.stripe ?? opts.fin, '#25485a');
  const finColor = opts.fin ?? 0x2c4d5c;

  const group = new THREE.Group();

  const usePhoto = !!opts.species;
  const skin = new THREE.MeshStandardMaterial({
    map: usePhoto
      ? fishPhoto(opts.species!)
      : fishSkin({
          back: backHex,
          belly: bellyHex,
          accent: stripeHex,
          pattern: opts.pattern ?? 'stripes',
          seed: opts.seed ?? 5,
        }),
    color: usePhoto && opts.tint
      ? new THREE.Color(opts.tint).lerp(new THREE.Color(0xffffff), 0.55)
      : 0xffffff,
    flatShading: true,
    // 照片贴图不要那么亮：0.2 的粗糙度 + 满环境光会把整条鱼洗成
    // 一层白反光，"鱼长什么样"全被高光盖住。哑一档，颜色才出来
    roughness: usePhoto ? 0.39 : 0.2,
    metalness: 0.04,
    // 湿润的鱼皮：环境反射偏一点，腹部才有概念图那种"反着天光"的亮
    envMapIntensity: usePhoto ? 0.85 : 1.25,
    // 一点点自发光：照片鱼在逆光/夜里会整条变黑，读成"挂着一片叶子"。
    // 0.07 的体色自发光只抬暗部，不盖花纹
    emissive: usePhoto ? new THREE.Color(opts.tint ?? 0x8899a0) : 0x000000,
    emissiveIntensity: usePhoto ? 0.07 : 0,
  });

  /* 身体：球体做纺锤形变。
   * 直接缩放一个球，侧影永远是"蛋"——鱼和蛋的差别全在轮廓：
   * 尾柄必须收到原来的 1/5，头部只收一点点，中间最粗。
   * 这一步不改面数、不加成本，但对"这是不是鱼"的贡献比任何贴图都大。
   */
  const bodyGeo = new THREE.SphereGeometry(0.5, 12, 7);
  {
    const pos = bodyGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const t = (x + 0.5) / 1.0; // 0 = 尾，1 = 头
      const tail = 1 - 0.72 * Math.pow(1 - t, 1.6); // 尾柄收细，但别收成一根棍
      const head = 1 - 0.16 * Math.pow(t, 3.0); // 头部略钝
      const k = tail * head;
      pos.setY(i, pos.getY(i) * k);
      pos.setZ(i, pos.getZ(i) * k);
    }
    pos.needsUpdate = true;
    bodyGeo.computeVertexNormals();
  }

  /* 照片贴图的 UV：**平面投影**，不是球面展开。
   *
   * 球体的原生 UV 是绕周向展开的，把一条鱼的侧视图绕上去，
   * 鱼身会被拉成一圈螺旋——一眼假。
   * 这里直接拿 x/y 当 uv（两边各拿到同一张侧视图，左右对称，
   * 正是鱼的实际情况）。所以必须换成不透明的贴图，
   * 否则鳍外的透明区域会在背/腹上开出一片白斑。
   *
   * 必须在**锥化之后**算：尾部收细后每一列的 y 范围也跟着收，
   * 贴图于是自然压缩到尾巴上，不会把整条鱼拉成等宽。
   */
  if (usePhoto) {
    const n = bodyGeo.attributes.position.count;
    const uv = new Float32Array(n * 2);
    const bp = bodyGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      uv[i * 2] = THREE.MathUtils.clamp(bp.getX(i) + 0.5, 0, 1);
      uv[i * 2 + 1] = THREE.MathUtils.clamp(bp.getY(i) + 0.5, 0, 1);
    }
    bodyGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  const body = new THREE.Mesh(bodyGeo, skin);
  body.scale.set(L, G, W);
  group.add(body);

  /* 照片模式到此为止：**鳍和眼睛都在照片里**。
   *
   * 再叠程序化的鳍时，薄片会从鱼身两侧支出来，在冰舱的顶光下
   * 变成一片白色尖刺（"鱼身上插着碎玻璃"）。而且照片里的鳍
   * 与几何鳍位置对不上，两条尾巴一眼假。
   * 所以照片模式只留纺锤体：轮廓由锥化给，花纹由照片给。
   *
   * 唯一的例外是**尾鳍**：纺锤体收成一个尖，鱼就没有尾巴了，
   * 俯视下读成"一块鱼柳"。分叉的尾是"这是鱼"最省的一笔，
   * 颜色沿用鱼种表里的鳍色，和照片里的尾巴接得上。
   */
  if (usePhoto) {
    const tx = -L * 0.455;
    const tailPhoto = planeUV(
      new THREE.BufferGeometry(),
      [0.5, 0.5, 0.05, 1.0, 0.35, 0.5, 0.5, 0.5, 0.35, 0.5, 0.05, 0.0],
    );
    tailPhoto.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          tx, 0, 0,
          tx - L * 0.24, G * 0.62, 0,
          tx - L * 0.08, 0, 0,
          tx, 0, 0,
          tx - L * 0.08, 0, 0,
          tx - L * 0.24, -G * 0.62, 0,
        ],
        3,
      ),
    );
    tailPhoto.computeVertexNormals();
    const tailMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(finColor).lerp(new THREE.Color(0xffffff), 0.18),
      roughness: 0.46,
      metalness: 0.0,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.94,
    });
    tailPhoto.translate(-tx,0,0);
    const tail = new THREE.Mesh(tailPhoto, tailMat);
    tail.position.x = tx;
    tail.name = 'caudal';
    group.add(tail);
    const pectoral = tailMat.clone();
    pectoral.opacity = 0.4;
    pectoral.depthWrite = false;
    pectoral.color.multiplyScalar(0.65);
    // 胸鳍根部贴着腹线，末端向尾部收尖。
    for (const side of [-1,1]) {
      const shape = new THREE.Shape();
      shape.moveTo(0.82,0.54);
      shape.lineTo(0.96,-0.29);
      shape.lineTo(-0.3,-0.6);
      shape.lineTo(-1.06,-0.24);
      shape.closePath();
      const fin = new THREE.Mesh(new THREE.ShapeGeometry(shape),pectoral);
      fin.scale.set(L*0.113,G*0.105,1);
      fin.position.set(L*0.097,-G*0.08,side*W*0.42);
      fin.rotation.set(0,side*0.12,0.38);
      group.add(fin);
    }
    return group;
  }

  /* ---------- 鳍 ----------
   * 给鳍补 UV 并贴"鳍条"图：低模片的轮廓是死的，
   * 只有鳍条能告诉眼睛这是鳍而不是一块塑料片。
   */
  // 鳍色提亮 28%：species 里给的是"背鳍本色"（偏深），直接用作薄片颜色
  // 在平光下会读成一块黑三角，薄鳍本来就该透光
  const finHex = new THREE.Color(finColor).lerp(new THREE.Color(0xffffff), 0.28);
  const finMap = finTexture('#' + finHex.getHexString());
  const finMat = new THREE.MeshStandardMaterial({
    map: finMap,
    // 鳍是薄片：平躺时法线几乎垂直于主光，纯漫反射会直接黑掉。
    // 给一点自发光补上"透光"的那部分，鳍才不会变成三块黑三角
    emissive: new THREE.Color(finColor),
    emissiveIntensity: 0.34,
    flatShading: true,
    roughness: 0.38,
    metalness: 0.0,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.88,
  });

  // 尾鳍
  const tx = -L * 0.46;
  const tail = planeUV(
    new THREE.BufferGeometry(),
    [
      0.5, 0.5,
      0.05, 1.0,
      0.35, 0.5,
      0.5, 0.5,
      0.35, 0.5,
      0.05, 0.0,
    ],
  );
  tail.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        tx, 0, 0,
        tx - L * 0.26, G * 0.66, 0,
        tx - L * 0.09, 0, 0,
        tx, 0, 0,
        tx - L * 0.09, 0, 0,
        tx - L * 0.26, -G * 0.66, 0,
      ],
      3,
    ),
  );
  tail.computeVertexNormals();
  group.add(new THREE.Mesh(tail, finMat));

  // 背鳍：梯形而不是三角形。根窄、外缘宽、整体后掠，
  // 这三个特征凑齐才像鳍；等边三角形永远是"插了张纸"
  const dorsal = planeUV(
    new THREE.BufferGeometry(),
    [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 1.0],
  );
  dorsal.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -L * 0.12, G * 0.42, 0,
        L * 0.10, G * 0.42, 0,
        L * 0.02, G * 0.8, 0,
        -L * 0.12, G * 0.42, 0,
        L * 0.02, G * 0.8, 0,
        -L * 0.1, G * 0.86, 0,
      ],
      3,
    ),
  );
  dorsal.computeVertexNormals();
  group.add(new THREE.Mesh(dorsal, finMat));

  // 腹鳍：很小的一片，但能让侧影不再是"一个蛋"
  const pelvic = planeUV(new THREE.BufferGeometry(), [0.0, 0.0, 1.0, 0.0, 0.5, 1.0]);
  pelvic.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        L * 0.04, -G * 0.34, 0,
        L * 0.13, -G * 0.34, 0,
        L * 0.07, -G * 0.56, 0,
      ],
      3,
    ),
  );
  pelvic.computeVertexNormals();
  group.add(new THREE.Mesh(pelvic, finMat));

  // 胸鳍：贴在两肋，斜向后掠
  for (const s of [1, -1]) {
    const pec = planeUV(new THREE.BufferGeometry(), [0.0, 0.0, 1.0, 0.0, 0.5, 1.0]);
    pec.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          L * 0.2, -G * 0.06, s * W * 0.66,
          L * 0.13, -G * 0.2, s * W * 0.7,
          L * 0.07, -G * 0.02, s * W * 0.56,
        ],
        3,
      ),
    );
    pec.computeVertexNormals();
    group.add(new THREE.Mesh(pec, finMat));
  }

  /* 眼睛：球体四层
   *
   * 之前用方块，近看是"贴了三个标签"——方块没有球面，边缘永远是直角，
   * 在低模鱼头上特别扎眼。换成低段数球体之后，同样是低模，但轮廓是圆的。
   *
   * 四层的意义：
   *   眼窝（深色、最大）—— 眼睛要"陷"进头里，否则像浮在皮肤上；
   *   眼白、瞳孔、高光 —— 高光是唯一让鱼"有神"的东西。
   *
   * **z 必须算，不能拍脑袋。** 之前硬写的 z = 0.8W 比体表（约 0.30W）
   * 还靠外两倍多，四只眼球整颗悬在鱼头外面——这就是"鱼眼穿模"。
   * 现在按椭球面解析求 z：头部的纺锤形变也一起算进去，
   * 再把眼球压扁、球心压到体表内侧一点，只露出半个弧面。
   */
  const eyeX = 0.34; // 半长的一部分
  const eyeY = 0.20; // 半高的一部分
  const t0 = eyeX + 0.5;
  const kHead = (1 - 0.72 * Math.pow(1 - t0, 1.6)) * (1 - 0.16 * Math.pow(t0, 3.0));
  // 椭球横切面在该 (x,y) 处的半径因子（eyeX/eyeY 是相对半轴的比例）
  const cross = Math.sqrt(Math.max(0.05, 1 - 4 * eyeX * eyeX - 4 * eyeY * eyeY));
  const zSurf = (W * 0.5) * kHead * cross;

  const socketGeo = new THREE.SphereGeometry(L * 0.033, 7, 5);
  const socketMat = new THREE.MeshStandardMaterial({ color: 0x1b2b34, roughness: 0.5, metalness: 0.0 });
  const eyeGeo = new THREE.SphereGeometry(L * 0.021, 8, 6);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xf6fcff, roughness: 0.1, metalness: 0.0 });
  const pupilGeo = new THREE.SphereGeometry(L * 0.0125, 7, 5);
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x0e1820, roughness: 0.05, metalness: 0.0 });
  const glintGeo = new THREE.SphereGeometry(L * 0.0042, 5, 4);
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.02,
    metalness: 0.0,
    emissive: 0xaabbc4,
  });

  for (const s of [1, -1]) {
    // 球心略在体表之内，压扁后只鼓出一点点 —— 眼球是"嵌"进去的
    const socket = new THREE.Mesh(socketGeo, socketMat);
    socket.position.set(L * eyeX, G * eyeY, s * zSurf * 0.92);
    socket.scale.z = 0.34;
    group.add(socket);

    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(L * eyeX, G * eyeY, s * zSurf * 1.02);
    eye.scale.z = 0.3;
    group.add(eye);

    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(L * (eyeX + 0.004), G * (eyeY + 0.002), s * zSurf * 1.12);
    pupil.scale.z = 0.3;
    group.add(pupil);

    const glint = new THREE.Mesh(glintGeo, glintMat);
    glint.position.set(L * (eyeX + 0.006), G * (eyeY + 0.016), s * zSurf * 1.2);
    group.add(glint);
  }

  return group;
}

/** 在水下游弋的鱼：绕船缓慢巡游，带轻微摆尾 */
export class SwimmingFish {
  readonly group: THREE.Group;
  private readonly radius: number;
  private readonly speed: number;
  private readonly phase: number;
  private readonly depth: number;

  constructor(opts: FishOptions, radius: number, depth: number, speed: number, phase: number) {
    this.group = createFish(opts);
    this.radius = radius;
    this.depth = depth;
    this.speed = speed;
    this.phase = phase;
  }

  update(t: number) {
    const a = this.phase + t * this.speed;
    const x = Math.cos(a) * this.radius;
    const z = Math.sin(a) * this.radius;
    const y = -this.depth + Math.sin(t * 0.9 + this.phase) * 0.06;
    this.group.position.set(x, y, z);
    this.group.rotation.y = -a + Math.PI / 2;
    this.group.rotation.z = Math.sin(t * 5 + this.phase) * 0.06;
    this.group.rotation.x = Math.sin(t * 1.3 + this.phase) * 0.04;
  }
}
