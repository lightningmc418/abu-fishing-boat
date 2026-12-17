import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

/**
 * 最终调色。跑在 OutputPass 之后，即 sRGB 显示空间里。
 *
 * 之前所有"画面发灰发平"的抱怨，一半原因在这里：
 * 场景是线性 HDR 渲染的，必须经过 ACES 色调映射才有高光滚降，
 * 再经过 sRGB 编码才有正确的中间调。缺这两步，白色只能硬切到 1.0，
 * 于是亮部一片死白、中间调塌陷，看起来就是"纸板"。
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSteps: { value: 0 },
    uSaturation: { value: 1.02 },
    uContrast: { value: 0.99 },
    uLift: { value: 0.022 },
    uVignette: { value: 0.10 },
    uTint: { value: new THREE.Vector3(1.035, 1.008, 1.0) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uSteps;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uLift;
    uniform float uVignette;
    uniform vec3 uTint;
    varying vec2 vUv;

    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;

      // 对比度绕 0.5 中灰旋转
      c = (c - 0.5) * uContrast + 0.5;

      // 饱和度
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(lum), c, uSaturation);

      // 冷色微调：高光偏青、暗部偏蓝。这是 Aero 的色相特征
      c *= uTint;

      // 抬黑：暗部留一点蓝，绝不出现死黑
      c += uLift * vec3(0.55, 0.80, 1.0);

      // 暗角：把视线压回画面中心
      vec2 q = vUv - 0.5;
      float vig = 1.0 - uVignette * dot(q, q) * 2.2;
      c *= vig;

      if (uSteps > 0.0) c = floor(c*uSteps+0.5)/uSteps;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }
  `,
};

export class Pipeline {
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private smaa: SMAAPass;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
  ) {
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType, // HDR：高光能超过 1.0，Bloom 才抓得到
      samples: 0,
    });

    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));

    // 阈值注意：Bloom 跑在**线性 HDR** 缓冲上，此时天空的线性值只有 0.9 左右，
    // 如果阈值设 0.92 就会把整片天空当作高光，全屏发光糊成一白。
    // 阈值必须高于"最亮的普通表面"，只让太阳、水面碎金、金属反射这类 >1 的像素溢出。
    this.bloom = // radius 0.34 → 0.20：光晕半径过大会把太阳的白扩散到整个天穹，
    // 深蓝天空被冲成灰紫——这是"天空不像照片"的真正原因，不是色板的问题
    new UnrealBloomPass(new THREE.Vector2(width, height), 0.085, 0.20, 1.42);
    this.composer.addPass(this.bloom);

    // OutputPass 负责 ACES 色调映射 + sRGB 编码，必须在这里收口
    this.composer.addPass(new OutputPass());

    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);

    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);

    // 调试开关：?bloom=0 / ?grade=0 / ?smaa=0 / ?env=0
    // 排查画面问题时必须能逐个关，否则永远在"感觉"而不是在"定位"
    const q = new URLSearchParams(location.search);
    if (q.get('bloom') === '0') this.bloom.enabled = false;
    if (q.get('grade') === '0') this.grade.enabled = false;
    if (q.get('smaa') === '0') this.smaa.enabled = false;
  }

  style(mode:string) {
    const u = this.grade.uniforms;
    u.uSteps.value = mode==='0.55' ? 31 : 0;
    u.uSaturation.value = mode==='classic' ? 1.09 : mode==='1' ? 1 : 1.04;
    u.uContrast.value = mode==='0.55' ? 1.05 : 0.99;
    this.bloom.strength = mode==='0.8' ? 0.22 : mode==='classic' ? 0.13 : 0.045;
    this.smaa.enabled = mode!=='0.55' && new URLSearchParams(location.search).get('smaa')!=='0';
  }

  setRatio(value: number) {
    this.composer.setPixelRatio(value);
  }

  setSize(w: number, h: number) {
    this.composer.setSize(w, h);
    // EffectComposer 会按实际像素比例同步所有 pass。
  }

  render() {
    this.composer.render();
  }
}
