import type { FitParams, TorsoAnchors } from './tryOnEngine'
import { buildTorsoMeshPixels, pixelsToClip } from './torsoMesh'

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
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const GARMENT_FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_alpha;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (c.a < 0.04) discard;
  outColor = vec4(c.rgb, c.a * u_alpha);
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
  private videoVao: WebGLVertexArrayObject
  private videoUvBuf: WebGLBuffer
  private garmentVao: WebGLVertexArrayObject
  private garmentPosBuf: WebGLBuffer
  private garmentUvBuf: WebGLBuffer
  private garmentIdxBuf: WebGLBuffer
  private clipScratch: Float32Array | null = null
  private indexCount = 0
  private frontReady = false
  private backReady = false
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
    const garmentIdxBuf = gl.createBuffer()
    if (!garmentVao || !garmentPosBuf || !garmentUvBuf || !garmentIdxBuf) {
      throw new Error('WebGL garment buffer 创建失败')
    }
    this.garmentVao = garmentVao
    this.garmentPosBuf = garmentPosBuf
    this.garmentUvBuf = garmentUvBuf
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

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, garmentIdxBuf)
    gl.bindVertexArray(null)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  }

  resize(width: number, height: number) {
    const canvas = this.gl.canvas as HTMLCanvasElement
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    this.gl.viewport(0, 0, width, height)
  }

  private uploadGarmentTex(tex: WebGLTexture, image: TexImageSource) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  }

  /** @deprecated use setGarmentImages */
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
    mirror: boolean
    anchors: TorsoAnchors | null
    fit: FitParams
  }) {
    if (this.disposed) return
    const { video, width, height, mirror, anchors, fit } = params
    const gl = this.gl
    this.resize(width, height)
    this.setVideoMirror(mirror)

    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)

    gl.disable(gl.BLEND)
    gl.useProgram(this.videoProg)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.uniform1i(gl.getUniformLocation(this.videoProg, 'u_tex'), 0)
    gl.bindVertexArray(this.videoVao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    if (anchors && this.frontReady) {
      const mesh = buildTorsoMeshPixels(anchors, fit, 16, 12)
      this.clipScratch = pixelsToClip(
        mesh.positions,
        width,
        height,
        mirror,
        this.clipScratch ?? undefined,
      )

      gl.bindVertexArray(this.garmentVao)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.garmentPosBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this.clipScratch, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.garmentUvBuf)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.garmentIdxBuf)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW)
      this.indexCount = mesh.indices.length

      const tex =
        this.activeSide === 'back' && this.backReady
          ? this.garmentBackTex
          : this.garmentFrontTex

      gl.enable(gl.BLEND)
      gl.useProgram(this.garmentProg)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(gl.getUniformLocation(this.garmentProg, 'u_tex'), 0)
      gl.uniform1f(gl.getUniformLocation(this.garmentProg, 'u_alpha'), 0.95)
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
    gl.deleteVertexArray(this.videoVao)
    gl.deleteVertexArray(this.garmentVao)
    gl.deleteBuffer(this.garmentPosBuf)
    gl.deleteBuffer(this.garmentUvBuf)
    gl.deleteBuffer(this.garmentIdxBuf)
    gl.deleteBuffer(this.videoUvBuf)
  }
}
