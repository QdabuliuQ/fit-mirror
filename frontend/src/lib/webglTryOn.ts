import {
  buildBodySurfaceMesh,
  pixelsToClip2,
  smoothMeshPositions,
  type BodyLandmark,
} from './bodySurface'
import type { FitParams } from './tryOnEngine'

const VIDEO_VS = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const VIDEO_FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_tex;
out vec4 outColor;
void main() {
  outColor = texture(u_tex, v_uv);
}`

const GARMENT_VS = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
in float a_shade;
in float a_alpha;
out vec2 v_uv;
out vec2 v_screenUv;
out float v_shade;
out float v_alpha;
void main() {
  v_uv = a_uv;
  v_screenUv = vec2(a_pos.x * 0.5 + 0.5, a_pos.y * 0.5 + 0.5);
  v_shade = a_shade;
  v_alpha = a_alpha;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const GARMENT_FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
in vec2 v_screenUv;
in float v_shade;
in float v_alpha;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform sampler2D u_video;
uniform float u_alpha;
uniform float u_hasMask;
uniform float u_mirror;
out vec4 outColor;

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 softLight(vec3 base, vec3 blend) {
  vec3 t = 2.0 * base * blend + base * base * (1.0 - 2.0 * blend);
  vec3 o = sqrt(max(base, vec3(1e-4))) * (2.0 * blend - 1.0) + 2.0 * base * (1.0 - blend);
  return mix(t, o, step(0.5, blend));
}

void main() {
  if (v_alpha < 0.04) discard;
  vec4 c = texture(u_tex, v_uv);
  if (c.a < 0.05) discard;

  vec2 vu = v_screenUv;
  if (u_mirror > 0.5) vu.x = 1.0 - vu.x;
  vec3 body = texture(u_video, vu).rgb;
  float bodyL = luma(body);

  float m = 1.0;
  if (u_hasMask > 0.5) {
    vec2 mu = vu;
    mu.y = 1.0 - mu.y;
    float raw = texture(u_mask, mu).r;
    // Wider feather so garment edges melt into the body.
    m = smoothstep(0.12, 0.78, raw);
  }

  // Pull garment chroma toward body lighting — less plastic sticker.
  vec3 albedo = mix(vec3(luma(c.rgb)), c.rgb, 0.72) * v_shade;
  vec3 litMul = albedo * (0.22 + 1.45 * body);
  vec3 litSoft = softLight(clamp(albedo, 0.0, 1.0), body);
  vec3 lit = mix(litMul, litSoft, 0.55);

  // Micro fabric + gentle fold from body luminance gradient proxy.
  float weave =
    0.045 * sin(v_uv.x * 160.0) * sin(v_uv.y * 125.0) +
    0.03 * sin((v_uv.x * 1.7 + v_uv.y) * 95.0);
  float fold = 0.92 + 0.16 * smoothstep(0.15, 0.75, bodyL);
  lit *= (0.95 + weave) * fold;

  float a = c.a * m * u_alpha * v_alpha;
  a *= smoothstep(0.04, 0.28, c.a);
  // Soft contact: slightly stronger where body is mid-tone (cloth resting).
  a *= mix(0.86, 1.0, smoothstep(0.08, 0.5, bodyL));
  if (a < 0.03) discard;

  outColor = vec4(lit, a);
}`

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建 shader')
  gl.shaderSource(shader, src)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'shader compile failed'
    gl.deleteShader(shader)
    throw new Error(info)
  }
  return shader
}

function link(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  if (!prog) throw new Error('无法创建 program')
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'program link failed'
    gl.deleteProgram(prog)
    throw new Error(info)
  }
  return prog
}

function createTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture()
  if (!tex) throw new Error('无法创建 texture')
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  return tex
}

export class WebGLTryOnRenderer {
  private gl: WebGL2RenderingContext
  private videoProg: WebGLProgram
  private garmentProg: WebGLProgram
  private videoTex: WebGLTexture
  private garmentFrontTex: WebGLTexture
  private garmentBackTex: WebGLTexture
  private maskTex: WebGLTexture
  private videoVao: WebGLVertexArrayObject
  private videoUvBuf: WebGLBuffer
  private garmentVao: WebGLVertexArrayObject
  private garmentPosBuf: WebGLBuffer
  private garmentUvBuf: WebGLBuffer
  private garmentShadeBuf: WebGLBuffer
  private garmentAlphaBuf: WebGLBuffer
  private garmentIdxBuf: WebGLBuffer
  private clipScratch: Float32Array | null = null
  private smoothPos: Float32Array | null = null
  private indexCount = 0
  private frontReady = false
  private backReady = false
  private hasMask = false
  private activeSide: 'front' | 'back' = 'front'
  private disposed = false

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    })
    if (!gl) throw new Error('当前浏览器不支持 WebGL2')
    this.gl = gl

    this.videoProg = link(gl, VIDEO_VS, VIDEO_FS)
    this.garmentProg = link(gl, GARMENT_VS, GARMENT_FS)
    this.videoTex = createTexture(gl)
    this.garmentFrontTex = createTexture(gl)
    this.garmentBackTex = createTexture(gl)
    this.maskTex = createTexture(gl)

    const videoVao = gl.createVertexArray()
    const videoPos = gl.createBuffer()
    const videoUv = gl.createBuffer()
    if (!videoVao || !videoPos || !videoUv) throw new Error('WebGL buffer 创建失败')
    this.videoVao = videoVao
    this.videoUvBuf = videoUv

    gl.bindVertexArray(videoVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, videoPos)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    )
    const videoPosLoc = gl.getAttribLocation(this.videoProg, 'a_pos')
    gl.enableVertexAttribArray(videoPosLoc)
    gl.vertexAttribPointer(videoPosLoc, 2, gl.FLOAT, false, 0, 0)

    gl.bindBuffer(gl.ARRAY_BUFFER, videoUv)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      gl.DYNAMIC_DRAW,
    )
    const videoUvLoc = gl.getAttribLocation(this.videoProg, 'a_uv')
    gl.enableVertexAttribArray(videoUvLoc)
    gl.vertexAttribPointer(videoUvLoc, 2, gl.FLOAT, false, 0, 0)

    const garmentVao = gl.createVertexArray()
    const garmentPosBuf = gl.createBuffer()
    const garmentUvBuf = gl.createBuffer()
    const garmentShadeBuf = gl.createBuffer()
    const garmentAlphaBuf = gl.createBuffer()
    const garmentIdxBuf = gl.createBuffer()
    if (
      !garmentVao ||
      !garmentPosBuf ||
      !garmentUvBuf ||
      !garmentShadeBuf ||
      !garmentAlphaBuf ||
      !garmentIdxBuf
    ) {
      throw new Error('WebGL garment buffer 创建失败')
    }
    this.garmentVao = garmentVao
    this.garmentPosBuf = garmentPosBuf
    this.garmentUvBuf = garmentUvBuf
    this.garmentShadeBuf = garmentShadeBuf
    this.garmentAlphaBuf = garmentAlphaBuf
    this.garmentIdxBuf = garmentIdxBuf

    gl.bindVertexArray(garmentVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, garmentPosBuf)
    const gPosLoc = gl.getAttribLocation(this.garmentProg, 'a_pos')
    gl.enableVertexAttribArray(gPosLoc)
    gl.vertexAttribPointer(gPosLoc, 2, gl.FLOAT, false, 0, 0)

    gl.bindBuffer(gl.ARRAY_BUFFER, garmentUvBuf)
    const gUvLoc = gl.getAttribLocation(this.garmentProg, 'a_uv')
    gl.enableVertexAttribArray(gUvLoc)
    gl.vertexAttribPointer(gUvLoc, 2, gl.FLOAT, false, 0, 0)

    gl.bindBuffer(gl.ARRAY_BUFFER, garmentShadeBuf)
    const gShadeLoc = gl.getAttribLocation(this.garmentProg, 'a_shade')
    gl.enableVertexAttribArray(gShadeLoc)
    gl.vertexAttribPointer(gShadeLoc, 1, gl.FLOAT, false, 0, 0)

    gl.bindBuffer(gl.ARRAY_BUFFER, garmentAlphaBuf)
    const gAlphaLoc = gl.getAttribLocation(this.garmentProg, 'a_alpha')
    gl.enableVertexAttribArray(gAlphaLoc)
    gl.vertexAttribPointer(gAlphaLoc, 1, gl.FLOAT, false, 0, 0)

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, garmentIdxBuf)
    gl.bindVertexArray(null)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

    // Placeholder white mask
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      1,
      1,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255]),
    )
  }

  resize(width: number, height: number) {
    const canvas = this.gl.canvas as HTMLCanvasElement
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    this.gl.viewport(0, 0, width, height)
  }

  private rasterizeSource(image: TexImageSource): HTMLCanvasElement | TexImageSource {
    let w = 0
    let h = 0
    if (image instanceof HTMLImageElement) {
      w = image.naturalWidth || image.width
      h = image.naturalHeight || image.height
    } else if (image instanceof HTMLCanvasElement) {
      return image
    } else if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
      w = image.width
      h = image.height
    }
    if (!w || !h) return image

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', {
      alpha: true,
      colorSpace: 'srgb',
    } as CanvasRenderingContext2DSettings)
    if (!ctx) return image
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(image as CanvasImageSource, 0, 0, w, h)
    return canvas
  }

  private uploadGarmentTex(tex: WebGLTexture, image: TexImageSource) {
    const gl = this.gl
    const source = this.rasterizeSource(image)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  setGarmentImage(image: TexImageSource) {
    this.setGarmentImages(image, image)
  }

  setGarmentImages(front: TexImageSource, back?: TexImageSource | null) {
    this.uploadGarmentTex(this.garmentFrontTex, front)
    this.frontReady = true
    if (back) {
      this.uploadGarmentTex(this.garmentBackTex, back)
      this.backReady = true
    } else {
      this.uploadGarmentTex(this.garmentBackTex, front)
      this.backReady = true
    }
  }

  setGarmentSide(side: 'front' | 'back') {
    this.activeSide = side
  }

  setPersonMask(mask: { data: Uint8Array; width: number; height: number } | null) {
    const gl = this.gl
    if (!mask || mask.width <= 0 || mask.height <= 0) {
      this.hasMask = false
      return
    }
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      mask.width,
      mask.height,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      mask.data,
    )
    this.hasMask = true
  }

  private setVideoMirror(mirror: boolean) {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.videoUvBuf)
    const uvs = mirror
      ? new Float32Array([1, 0, 0, 0, 1, 1, 0, 1])
      : new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.DYNAMIC_DRAW)
  }

  render(params: {
    video: HTMLVideoElement
    width: number
    height: number
    mirrorVideo: boolean
    /** Display-space landmarks (already mirrored when preview is mirrored). */
    landmarks: BodyLandmark[] | null
    fit: FitParams
  }) {
    if (this.disposed) return
    const { video, width, height, mirrorVideo, landmarks, fit } = params
    const gl = this.gl
    this.resize(width, height)
    this.setVideoMirror(mirrorVideo)

    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)

    gl.clearColor(0.04, 0.06, 0.05, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)

    gl.disable(gl.BLEND)
    gl.useProgram(this.videoProg)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.uniform1i(gl.getUniformLocation(this.videoProg, 'u_tex'), 0)
    gl.bindVertexArray(this.videoVao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    if (landmarks && landmarks.length > 24 && this.frontReady) {
      const mesh = buildBodySurfaceMesh(landmarks, fit, 36, 28)
      this.smoothPos = smoothMeshPositions(this.smoothPos, mesh.positions, 0.42)
      this.clipScratch = pixelsToClip2(
        this.smoothPos,
        width,
        height,
        this.clipScratch ?? undefined,
      )

      gl.bindVertexArray(this.garmentVao)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.garmentPosBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this.clipScratch, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.garmentUvBuf)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.garmentShadeBuf)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.shades, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.garmentAlphaBuf)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.alphas, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.garmentIdxBuf)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW)
      this.indexCount = mesh.indices.length

      const tex =
        this.activeSide === 'back' && this.backReady
          ? this.garmentBackTex
          : this.garmentFrontTex

      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.useProgram(this.garmentProg)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(gl.getUniformLocation(this.garmentProg, 'u_tex'), 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
      gl.uniform1i(gl.getUniformLocation(this.garmentProg, 'u_mask'), 1)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
      gl.uniform1i(gl.getUniformLocation(this.garmentProg, 'u_video'), 2)
      gl.uniform1f(gl.getUniformLocation(this.garmentProg, 'u_alpha'), 0.88)
      gl.uniform1f(gl.getUniformLocation(this.garmentProg, 'u_hasMask'), this.hasMask ? 1 : 0)
      gl.uniform1f(gl.getUniformLocation(this.garmentProg, 'u_mirror'), mirrorVideo ? 1 : 0)
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0)
    }

    gl.bindVertexArray(null)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const gl = this.gl
    gl.deleteProgram(this.videoProg)
    gl.deleteProgram(this.garmentProg)
    gl.deleteTexture(this.videoTex)
    gl.deleteTexture(this.garmentFrontTex)
    gl.deleteTexture(this.garmentBackTex)
    gl.deleteTexture(this.maskTex)
    gl.deleteVertexArray(this.videoVao)
    gl.deleteVertexArray(this.garmentVao)
    gl.deleteBuffer(this.garmentPosBuf)
    gl.deleteBuffer(this.garmentUvBuf)
    gl.deleteBuffer(this.garmentShadeBuf)
    gl.deleteBuffer(this.garmentAlphaBuf)
    gl.deleteBuffer(this.garmentIdxBuf)
    gl.deleteBuffer(this.videoUvBuf)
    this.smoothPos = null
  }
}
