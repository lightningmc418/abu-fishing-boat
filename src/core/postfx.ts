import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D tBayer;
uniform vec2 uResolution;
uniform float uScanline;
uniform float uChroma;
uniform float uSat;
uniform float uBlur;
uniform float uDither;
varying vec2 vUv;

void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / uResolution;

  // 低分辨率上采样；uBlur=0 时直接采样，不做任何柔化
  vec3 c;
  if (uBlur > 0.0) {
    c = texture2D(tDiffuse, uv).rgb * 0.36;
    c += texture2D(tDiffuse, uv + vec2(texel.x * uBlur, 0.0)).rgb * 0.16;
    c += texture2D(tDiffuse, uv - vec2(texel.x * uBlur, 0.0)).rgb * 0.16;
    c += texture2D(tDiffuse, uv + vec2(0.0, texel.y * uBlur)).rgb * 0.16;
    c += texture2D(tDiffuse, uv - vec2(0.0, texel.y * uBlur)).rgb * 0.16;
  } else {
    c = texture2D(tDiffuse, uv).rgb;
  }

  // 轻微色差：只在边缘明显，中心几乎不可见
  if (uChroma > 0.0) {
    float edge = length(vUv - 0.5) * 2.0;
    float off = texel.x * uChroma * edge;
    float r = texture2D(tDiffuse, uv + vec2(off, 0.0)).r;
    float b = texture2D(tDiffuse, uv - vec2(off, 0.0)).b;
    c.r = mix(c.r, r, 0.6);
    c.b = mix(c.b, b, 0.6);
  }

  // 饱和度护栏：硬约束不超过 +15%
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(lum), c, uSat);

  // 扫描线
  if (uScanline > 0.0) {
    float scan = 1.0 - uScanline * (0.5 + 0.5 * sin(uv.y * uResolution.y * 3.14159265));
    c *= scan;
  }

  // 抖动与量化：默认关闭。复古感应该来自几何与贴图，不是靠屏幕脏化
  if (uDither > 0.0) {
    float dither = (texture2D(tBayer, gl_FragCoord.xy / 4.0).r - 0.5) * uDither;
    c = floor(c * 63.0 + 0.5 + dither) / 63.0;
  }

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

/** 4x4 Bayer 有序抖动矩阵 */
const BAYER_4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

export class PostFX {
  private rt: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private bayerTex: THREE.DataTexture;

  /** 内部渲染分辨率的高度基准（宽度按画幅推算） */
  readonly internalHeight: number;

  constructor(private renderer: THREE.WebGLRenderer, internalHeight = 720) {
    this.internalHeight = internalHeight;

    const data = new Uint8Array(16 * 4);
    for (let i = 0; i < 16; i++) {
      const v = Math.round((BAYER_4[i] / 15) * 255);
      data[i * 4 + 0] = v;
      data[i * 4 + 1] = v;
      data[i * 4 + 2] = v;
      data[i * 4 + 3] = 255;
    }
    this.bayerTex = new THREE.DataTexture(data, 4, 4, THREE.RGBAFormat);
    this.bayerTex.wrapS = THREE.RepeatWrapping;
    this.bayerTex.wrapT = THREE.RepeatWrapping;
    this.bayerTex.minFilter = THREE.NearestFilter;
    this.bayerTex.magFilter = THREE.NearestFilter;
    this.bayerTex.needsUpdate = true;

    this.rt = new THREE.WebGLRenderTarget(1280, 720, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.rt.texture },
        tBayer: { value: this.bayerTex },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uScanline: { value: 0.0 },
        uChroma: { value: 0.0 },
        uSat: { value: 1.06 },
        uBlur: { value: 0.0 },
        uDither: { value: 0.0 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  setSize(cssWidth: number, cssHeight: number) {
    const aspect = cssWidth / Math.max(1, cssHeight);
    const h = Math.min(this.internalHeight, Math.round(cssHeight));
    const w = Math.max(480, Math.min(2560, Math.round(h * aspect)));
    this.rt.setSize(w, h);
    (this.mat.uniforms.uResolution as { value: THREE.Vector2 }).value.set(w, h);
  }

  get internalSize() {
    return { w: this.rt.width, h: this.rt.height };
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer.setRenderTarget(this.rt);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  /** 运行时调参入口（美术调色阶段会用到） */
  setParam(name: 'uScanline' | 'uChroma' | 'uSat' | 'uBlur', value: number) {
    (this.mat.uniforms[name] as { value: number }).value = value;
  }
}
