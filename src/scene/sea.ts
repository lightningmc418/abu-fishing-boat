import * as THREE from 'three';
import { PALETTE } from '../palette';
import { waterNormals } from '../art/waterNormals';
import { SEA_SIZE, SEA_SEGMENTS } from '../fishing/wave';

/**
 * 天空颜色函数：天空球与水面反射共用同一份实现。
 * 这一点很关键——水面的反射色必须和天空**同源**，
 * 否则一到地平线就会出现一条色差带，玩家一眼看出是假的。
 *
 * 必须和 scene/sky.ts 的渐变保持一致（三段、同样的分界点）。
 * 中间那一段没有单独传进来，就地按 0.45 从地平线色和天顶色之间取——
 * 和色板里的 skyMid 基本重合，差 1~2 个色阶，肉眼看不出。
 */
const SKY_GLSL = /* glsl */ `
vec3 skyColor(vec3 d, vec3 sunDir, vec3 top, vec3 horizon) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 mid = mix(horizon, top, 0.45);
  vec3 c = mix(horizon, mid, smoothstep(0.0, 0.20, h));
  c = mix(c, top, smoothstep(0.18, 0.40, h));
  float haze = 1.0 - smoothstep(0.0, 0.030, h);
  c = mix(c, horizon, haze * 0.5);
  float sd = max(dot(normalize(d), normalize(sunDir)), 0.0);
  c += vec3(1.0) * pow(sd, 900.0) * 0.9;
  c += vec3(1.0) * pow(sd, 16.0) * 0.05;
  return c;
}
`;

const VERT = /* glsl */ `
uniform float uTime;
varying vec3 vWorldPos;

float waveHeight(vec2 p, float t) {
  float warp = sin(p.x * 0.310 + p.y * 0.170) * 1.65
             + sin(p.y * 0.230 - p.x * 0.110) * 1.05
             + sin((p.x + p.y) * 0.071) * 2.30;
  float h = 0.0;
  h += sin(dot(p, vec2(0.300, 0.180)) + t * 1.30 + warp) * 0.110;
  h += sin(dot(p, vec2(-0.165, 0.270)) - t * 1.05 + warp * 0.72) * 0.082;
  h += sin(dot(p, vec2(0.330, -0.310)) + t * 1.60 + warp * 1.31) * 0.052;
  h += sin(dot(p, vec2(0.520, 0.550)) + t * 2.10 + warp * 1.90) * 0.028;
  return h;
}

void main() {
  vec2 p = position.xz;
  // 远处振幅收敛，避免几何抖动
  float atten = 1.0 - smoothstep(30.0, 260.0, length(p));
  float h = waveHeight(p, uTime) * atten;

  vec4 wp = modelMatrix * vec4(position.x, h, position.z, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform sampler2D uNorm;
uniform vec3 uShallow;
uniform vec3 uNear;
uniform vec3 uFar;
uniform vec3 uSkyTop;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uChop;
uniform float uRain;
uniform float uMoon;
varying vec3 vWorldPos;

${SKY_GLSL}

/**
 * 精确的介质菲涅尔（含全内反射分支）。
 *
 * 参考 tidewater 的水面（src/ocean/WaterMaterial.js）：它不用 Schlick，
 * 而是直接解 Fresnel-Dielectric。区别看起来很小，但在**掠射角**上很大：
 * Schlick 的 (1-cos)^5 只能拟合到 F0 附近，而在 80°~89° 这段
 * 真实反射率会从 0.15 冲到 1.0，Schlick 到 0.6 就压住了。
 *
 * 我们之前为了"远海别糊成白"把反射率硬钳在 0.17 —— 那是在跟物理打架，
 * 代价是近处的水完全不反光，像一块磨砂塑料。正确的做法是让菲涅尔回到物理值，
 * 再**单独**处理"反射到地平线以下"的那部分（见 horizonOcc）。
 */
float fresnelDielectric(float cosI, float eta) {
  float c = clamp(cosI, 0.0, 1.0);
  float g2 = eta * eta - 1.0 + c * c;
  if (g2 < 0.0) return 1.0;             // 全内反射
  float g = sqrt(max(g2, 0.0));
  float a = (g - c) / (g + c);
  float b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (b * b + 1.0);
}

void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec2 uv = vWorldPos.xz;

  float d = length(cameraPosition.xz - uv);

  // ---- 多尺度法线滚动：每层给一条**世界速度**（m/s） ----
  // 采样坐标 = uv * s + uTime * v * s，图案就以 v m/s 平移。
  // 之前是 uTime*0.06 再乘 0.016 —— 换算下来只有 0.06 m/s，
  // 屏幕上等于一张冻住的贴图（"海面不会流动"就是这么来的）。
  // 现在五层各自 0.8~1.5 m/s：主浪朝右前（+x,+z），细纹交叉反向，
  // 大层慢、小层快，才有"水在往一个方向流，碎纹各自跑"的层次。
  vec2 w1 = uv * 0.016 + uTime * vec2(0.80, 0.30) * 0.016;
  vec2 w2 = uv * 0.055 + uTime * vec2(-0.45, 0.58) * 0.055;
  vec2 w3 = uv * 0.170 + uTime * vec2(1.00, -0.42) * 0.170;
  vec2 w4 = uv * 0.520 + uTime * vec2(-0.72, 0.88) * 0.520;
  vec2 w5 = uv * 1.700 + uTime * vec2(0.60, -0.38) * 1.700;

  vec2 s1 = texture2D(uNorm, w1).xy * 2.0 - 1.0;
  vec2 s2 = texture2D(uNorm, w2).xy * 2.0 - 1.0;
  vec2 s3 = texture2D(uNorm, w3).xy * 2.0 - 1.0;
  vec2 s4 = texture2D(uNorm, w4).xy * 2.0 - 1.0;
  vec2 s5 = texture2D(uNorm, w5).xy * 2.0 - 1.0;

  float fNear = 1.0 - smoothstep(30.0, 150.0, d);
  float fMid = 1.0 - smoothstep(80.0, 420.0, d);

  vec2 tn = s1 * 1.00 + s2 * 0.72 + s3 * 0.50 * fNear + s4 * 0.26 * fNear + s5 * 0.17 * fNear;

  // 坡度随距离收敛：远景水面的法线起伏必须压住，否则地平线会抖
  // uChop：雨天浪面更碎（斜率整体放大）
  float slope = mix(0.30, 1.10, fMid) * mix(0.35, 1.0, fNear) * uChop;
  vec3 N = normalize(vec3(tn.x * slope, 1.0, tn.y * slope));

  /* ---- 水体固有色 ----
   * 02 那张概念图的水是**低饱和的浅蓝灰**，不是饱和的青。
   * 近水实测 (162,200,226)、中景 (195,235,250)、地平线 (213,252,252)——
   * 一路越远越白，到海平线上几乎和天空同一个色。
   * 之前那版用的是 #5fdcf9 那种高饱和青，远看是一块塑料布。
   */
  float mottle = texture2D(uNorm, uv * 0.0045 + uTime * vec2(0.26, 0.09) * 0.0045 + vec2(0.37, 0.11)).x;
  vec3 body = mix(uNear, uFar, smoothstep(2.0, 220.0, d));
  body *= 0.955 + 0.09 * smoothstep(0.25, 0.75, texture2D(uNorm, uv * 0.011 + uTime * vec2(-0.38, 0.22) * 0.011 + vec2(0.13, 0.71)).y);
  body = mix(body, uShallow, smoothstep(0.48, 0.86, mottle) * 0.30 * (1.0 - smoothstep(8.0, 110.0, d)));

  // ---- 菲涅尔 + 天空反射 ----
  vec3 R = reflect(-V, N);

  float cosT = clamp(dot(N, V), 0.0, 1.0);
  // 空气(1.0) → 水(1.333)。F0 ≈ 0.02 由公式自己给出，不用拍一个常数
  float F = fresnelDielectric(cosT, 1.333);
  // 掠射角不要一路顶到 1.0：真实水面在 89° 确实近乎全反射，
  // 但那在画面上是"地平线以上的一整片天"。留 8% 给水体色，
  // 海平线才不会变成一条"水里贴了张天空"
  F = clamp(F, 0.02, 0.92);

  /* ---- 光斑：用**细节法线**再反射一次天空 ----
   *
   * 02 那张图的水面最抓眼的是满屏柔和的白色椭圆斑，而且与太阳位置无关。
   * 这个现象没法用"太阳高光"做——它其实是每一小片浪面各反射天空的
   * **不同高度**：天顶是深蓝、地平线是一条亮白带，两者差 3 倍亮度，
   * 于是法线抖几度，反射亮度就跳一次，密密的抖就织出满屏光斑。
   *
   * 所以关键不是"造一个白色噪点"，而是让反射向量**高频地扫过天空渐变**。
   * 这里把三层高频法线放大成 Nd 再反射一次，用它与平滑反射的亮度差当光斑。
   * 这样光斑的分布、大小、疏密全部由真实天空梯度决定，不会像撒的白盐。
   */
  vec3 Nd = normalize(vec3(
    (tn.x + (s3.x * 0.85 + s4.x * 0.60 + s5.x * 0.40) * 1.15) * slope * 1.35,
    1.0,
    (tn.y + (s3.y * 0.85 + s4.y * 0.60 + s5.y * 0.40) * 1.15) * slope * 1.35
  ));
  vec3 Rd = reflect(-V, Nd);
  /* 地平线遮挡（horizonOcc）。
   *
   * 这是 tidewater 水面里最值得抄的一行：
   *   reflCol = mix(horizonColor * 0.35, skyRefl, horizonOcc);
   * 反射矢量朝下意味着"这个浪面照到的是海平线以下"，那里没有天、只有远处的海——
   * 如果不做这个替换，远处每一片浪都会反射到地平线那条**亮的白带**上，
   * 整片远海被推成白色，地平线消失（这就是我们之前"远水比天还白"的成因）。
   * 换成压暗的地平线色之后，远处水反而比天空暗一档，海平线自己就出来了。
   */
  float occS = smoothstep(-0.14, 0.10, R.y);
  float occD = smoothstep(-0.14, 0.10, Rd.y);
  vec3 skySmooth = mix(uHorizon * 0.42, skyColor(R, uSunDir, uSkyTop, uHorizon), occS);
  vec3 skyDetail = mix(uHorizon * 0.42, skyColor(Rd, uSunDir, uSkyTop, uHorizon), occD);
  /* 反射的"粗糙度"。
   *
   * tidewater 按水面斜率去采不同 mip 级的天空——近处是清晰的天，
   * 远处浪面朝向乱，反射到的是一整片平均天光。
   * 我们这边 skyColor 是解析函数、没有 mip 链，所以按距离直接把
   * 反射色往"地平线附近的平均天光"混：远处的浪面本来也分不清
   * 自己映的是哪一块天，混过去反而是对的。
   * 混的目标取地平线色为主（不是天顶）：远海在 02 里是亮的，
   * 混向天顶会把它压成一片深蓝。
   */
  vec3 skyAvg = mix(uHorizon, uSkyTop, 0.20);
  float rough = smoothstep(45.0, 760.0, d);
  skySmooth = mix(skySmooth, skyAvg, rough * 0.45);
  skyDetail = mix(skyDetail, skyAvg, rough * 0.62);

  /* 反射**只取平滑的那一层**。
   *
   * 这里原来叠了一层"细节法线再反射一次天空"的差分（spark），用来织出
   * 满屏光斑——那是照 02 概念图做的。但差分项本质是高频噪点：
   * 法线抖几度、反射亮度就跳一次，屏幕上是一片白色断线，
   * 近看像有人在水面撒了撕碎的白纸。远处光斑还会随波逐流地闪，
   * 比真实水面碎得多。
   *
   * 02 那张图的光斑是**离焦**的：一块块椭圆、边缘化开。用差分做不出离焦，
   * 只会做成噪点。既然做不到"软"，就不做——干净的水面反而更接近
   * 这批 CG 的高调画风，也不会和浮标抢注意力。
   */
  // 细节反射只取 42%，而且直接**混**、不做"亮的那半边才加"：
  // 差值那一步是光斑的来源，混一层只是让反射随浪面轻轻深浅
  vec3 refl = mix(skySmooth, skyDetail, 0.42);
  refl = min(refl, vec3(1.05));
  // 细节反射里偏暗的那半边也让水暗一点，浪才有体积，不是一张亮纸
  refl *= 0.90 + 0.10 * skyDetail.g;

  // 日照下近水透出青色，保留远景、日落和月光反射。
  float lagoon = smoothstep(0.08, 0.58, L.y) * (1.0 - smoothstep(8.0, 145.0, d));
  body *= mix(vec3(1.0), vec3(0.29, 1.12, 1.06), lagoon);
  vec3 col = mix(body, refl, F * (1.0 - 0.18 * lagoon));

  /* ---- 太阳镜面：GGX，不是三根 pow ----
   *
   * pow(sd, 700) 这类写法只能给出"一个点 + 一圈晕"，形状是死的；
   * GGX 的尾巴才是真实的——太阳光路又长又亮，两侧拖出一条渐弱的带子。
   * 粗糙度按 Cox-Munk 的均方坡度给：mss = 0.003 + 0.00512·风速，
   * 风速取 5（微风），再把 alpha 放大到画面上好看的档位。
   */
  float mss = 0.003 + 0.00512 * 5.0;      // ≈ 0.0286
  float alpha = max(0.055, mss * 2.4);    // ≈ 0.069，长光路但不碎
  vec3 H = normalize(L + V);
  float NdH = max(dot(N, H), 0.0);
  float VdH = max(dot(V, H), 0.0);
  float a2 = alpha * alpha;
  float dGGX = a2 / (3.14159 * pow(NdH * NdH * (a2 - 1.0) + 1.0, 2.0));
  float Fs = fresnelDielectric(VdH, 1.333);
  // 高光钳制：物理值在这里是 1e4 量级，HDR 管线里留 6 就够 Bloom 抓，
  // 再高只会把整条光路冲成纯白（tidewater 也钳，它钳到 400 是因为 fp16）
  float spec = min(dGGX * Fs * 6.0, 6.0);
  // 压低正午船头反光，留出浮漂和鱼线的对比度。
  col += uSunColor * spec * max(dot(N, L), 0.0) / (1.0 + 1.65 * lagoon * spec);

  // 波峰透光（次表面散射）：浪尖那层青绿。
  // tidewater 用 (0.12, 0.55, 0.45) × 0.06，只在波峰、只朝太阳的一面。
  // 高度场取一层**慢速**采样即可：只要读得出"哪里是浪脊"，
  // 不需要它跟着每帧抖动（抖就是又一层白点）
  float hA = texture2D(uNorm, uv * 0.52 + uTime * vec2(-0.72, 0.88) * 0.52).a;
  float crest = smoothstep(0.62, 0.92, hA) * max(dot(Nd, L), 0.0);
  col += vec3(0.14, 0.56, 0.50) * crest * 0.16;

  // ---- 波浪明暗 ----
  // 迎光面提亮，背光面压暗。这是低模海面的体积来源
  float lam = 0.5 + 0.5 * dot(Nd, L);
  col *= mix(0.84, 1.16, lam);

  // ---- 远景并入雾色 ----
  col = mix(col, skyColor(vec3(0.0, 0.02, -1.0), uSunDir, uSkyTop, uHorizon) * 0.88, smoothstep(600.0, 2400.0, d));

  // 交错的两层波纹在近水形成细亮的焦散线，远处平滑淡出。
  float shallows = 1.0-smoothstep(3.0,27.0,d);
  vec2 flow = texture2D(uNorm,uv*0.033 + uTime*vec2(0.005,-0.003)).xy - 0.5;
  vec2 cell = uv*0.157 + flow*0.092;
  float cA = texture2D(uNorm,cell+vec2(0.006,0.004)*uTime).a;
  float cB = texture2D(uNorm,cell.yx*1.27-vec2(0.004,0.007)*uTime).a;
  float caustic = 1.0-smoothstep(0.003,0.036,abs(cA+cB-1.0));
  float dayK = smoothstep(-0.12,0.36,L.y);
  col *= mix(vec3(0.56,0.74,1.0),vec3(1.0),shallows);
  col += vec3(0.46,0.91,1.0)*shallows*caustic*mix(0.027,0.16,dayK)*(0.6+0.8*hA);
  // 近船的薄泡沫、落雨圆环、浅水下的小鱼剪影。
  vec2 bow = vec2(uv.x,uv.y*0.44);
  float foam = 1.0-smoothstep(0.025,0.16,abs(length(bow)-1.40+0.18*flow.x));
  col += foam*vec3(0.47,0.62,0.65)*smoothstep(0.35,0.72,cA)*(0.18+dayK);
  if (uRain>0.01 && d<22.0) {
    vec2 grid=uv*2.65;
    float seed=fract(sin(dot(floor(grid),vec2(41.13,73.7)))*4753.0);
    float age=fract(uTime*1.93+seed);
    vec2 offset=0.26*(fract(vec2(71.13,27.1)*seed)-0.5);
    float ring=abs(length(fract(grid)-0.5-offset)-age*0.34);
    col+=vec3(0.23,0.36,0.48)*(1.0-smoothstep(0.0,0.048,ring))*(1.0-age)*uRain*shallows*step(0.62,seed);
  }
  if (d<16.0) {
    vec2 school=uv+flow*0.12-vec2(mod(uTime*0.79,38.0)-18.0,-6.0+1.15*sin(uTime*0.21));
    for (int i=0;i<4;i++) {
      float j=float(i);
      vec2 p=school+vec2(0.57*j,0.53*sin(j*4.0)+0.13*sin(uTime*2.4+j));
      p.y+=0.026*sin(8.0*uTime+9.0*p.x);
      float fish=length(p*vec2(3.0,11.0));
      float tail=length((p+vec2(0.33,0.0))*vec2(11.0,10.0));
      col*=1.0-0.38*(1.0-smoothstep(0.5,1.24,min(fish,tail)))*shallows;
    }
  }
  col+=uMoon*vec3(0.16,0.28,0.44)*pow(max(0.0,dot(reflect(-V,Nd),L)),70.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface Sea {
  mesh: THREE.Mesh;
  update: (t: number,rain?:number,moon?:number) => void;
  /** 时段/天气：水色、反射天空、太阳或月亮的光路 */
  setLook: (l: {
    near: THREE.Color;
    far: THREE.Color;
    shallow: THREE.Color;
    skyTop: THREE.Color;
    horizon: THREE.Color;
    lightDir: THREE.Vector3;
    lightColor: THREE.Color;
    lightIntensity: number;
    chop: number;
  }) => void;
}

export function createSea(sunDir: THREE.Vector3): Sea {
  // 尺寸必须与 fishing/wave.ts 的 surfaceHeightAt 完全一致，否则浮标会离水
  const geo = new THREE.PlaneGeometry(SEA_SIZE, SEA_SIZE, SEA_SEGMENTS, SEA_SEGMENTS);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uNorm: { value: waterNormals() },
      uShallow: { value: new THREE.Color(0xb7e2da) }, // 02 概念图沙洲斑块实测值
      uNear: { value: new THREE.Color(PALETTE.seaNear) }, // (162,200,226) 浅蓝灰
      uFar: { value: new THREE.Color(PALETTE.seaFar) }, // 远处越白，和海平线接上
      uSkyTop: { value: new THREE.Color(PALETTE.skyTop) },
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color(0xffffff) },
      uChop: { value: 1 }, uRain: {value:0}, uMoon:{value:0},
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  return {
    mesh,
    update(t: number,rain=0,moon=0) {
      mat.uniforms.uRain.value=rain;
      mat.uniforms.uMoon.value=moon;
      (mat.uniforms.uTime as { value: number }).value = t;
    },
    setLook(l) {
      const u = mat.uniforms;
      (u.uNear.value as THREE.Color).copy(l.near);
      (u.uFar.value as THREE.Color).copy(l.far);
      (u.uShallow.value as THREE.Color).copy(l.shallow);
      (u.uSkyTop.value as THREE.Color).copy(l.skyTop);
      (u.uHorizon.value as THREE.Color).copy(l.horizon);
      (u.uSunDir.value as THREE.Vector3).copy(l.lightDir);
      // 光路颜色 = 光色 × 强度：夜里的月光是一道冷白，不是把白太阳调暗
      (u.uSunColor.value as THREE.Color).copy(l.lightColor).multiplyScalar(0.55 + l.lightIntensity * 0.45);
      u.uChop.value = l.chop;
    },
  };
}
