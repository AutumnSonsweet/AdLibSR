// Minimal WebGL2 helpers: programs, textures, framebuffers, a full-screen draw.

const VERTEX = `#version 300 es
void main() {
  // One triangle covering the viewport.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export interface Program {
  prog: WebGLProgram;
  vs: WebGLShader;
  fs: WebGLShader;
  fsSource: string;
  label: string;
  uniforms: Map<string, { loc: WebGLUniformLocation; type: number }> | null;
}

export type TextureFormat = 'rgba8' | 'rgba16f' | 'rgba32f';
export type TextureFilter = 'nearest' | 'linear' | 'mip';

export interface Texture {
  tex: WebGLTexture;
  w: number;
  h: number;
  format: TextureFormat;
}

export interface Target {
  fbo: WebGLFramebuffer;
  textures: Texture[];
  w: number;
  h: number;
}

/** A uniform value: a number, a vector or array of vectors (flat), or a texture. */
export type Uniform = number | readonly number[] | WebGLTexture;
export type Rect = readonly [number, number, number, number];

/**
 * Start compiling a fragment shader into a program. Nothing here waits for the driver, so many
 * programs can compile in parallel; the first useProgram() (or finishProgram) blocks until that
 * one is done.
 */
export function createProgram(
  gl: WebGL2RenderingContext,
  fsSource: string,
  label: string,
): Program {
  const prog = gl.createProgram();
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!prog || !vs || !fs) throw new Error('WebGL could not create a program (context lost?)');
  gl.shaderSource(vs, VERTEX);
  gl.shaderSource(fs, fsSource);
  gl.compileShader(vs);
  gl.compileShader(fs);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  return { prog, vs, fs, fsSource, label, uniforms: null };
}

/** True once the program has finished compiling (never blocks where the driver can tell). */
export function programDone(gl: WebGL2RenderingContext, p: Program): boolean {
  if (p.uniforms) return true;
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  return ext ? Boolean(gl.getProgramParameter(p.prog, ext.COMPLETION_STATUS_KHR)) : true;
}

/** Resolves when the GPU has finished what it was given so far; the page goes on meanwhile. */
export async function finished(gl: WebGL2RenderingContext): Promise<void> {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  await reached(gl, fence);
}

/** Resolves when the GPU has got as far as the fence. */
export async function reached(gl: WebGL2RenderingContext, fence: WebGLSync | null): Promise<void> {
  if (!fence) return;
  while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED)
    await new Promise((r) => setTimeout(r, 1));
  gl.deleteSync(fence);
}

/** Wait for the program, report compile errors with the lines they point at, cache uniforms. */
export function finishProgram(gl: WebGL2RenderingContext, p: Program): Program {
  if (p.uniforms) return p;
  if (!gl.getProgramParameter(p.prog, gl.LINK_STATUS)) {
    let msg = `program "${p.label}" failed to link: ${gl.getProgramInfoLog(p.prog)}`;
    if (!gl.getShaderParameter(p.fs, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(p.fs) ?? '';
      const lines = p.fsSource.split('\n');
      // Template authors need to see the source lines the compiler points at.
      const near = [...log.matchAll(/ERROR: \d+:(\d+)/g)].slice(0, 4).map((m) => {
        const n = Number(m[1]);
        return lines
          .slice(Math.max(0, n - 2), n + 1)
          .map((l, i) => `${n - 1 + i}: ${l}`)
          .join('\n');
      });
      msg = `shader "${p.label}" failed to compile:\n${log}\n${near.join('\n---\n')}`;
    }
    throw new Error(msg);
  }
  gl.deleteShader(p.vs);
  gl.deleteShader(p.fs);
  const uniforms = new Map<string, { loc: WebGLUniformLocation; type: number }>();
  const count = gl.getProgramParameter(p.prog, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(p.prog, i);
    const loc = info && gl.getUniformLocation(p.prog, info.name);
    if (info && loc) uniforms.set(info.name.replace(/\[0\]$/, ''), { loc, type: info.type });
  }
  p.uniforms = uniforms;
  return p;
}

/** Bind a program and set uniforms; textures are assigned texture units in order. */
export function useProgram(
  gl: WebGL2RenderingContext,
  p: Program,
  values: Record<string, Uniform>,
): void {
  const uniforms = finishProgram(gl, p).uniforms as NonNullable<Program['uniforms']>;
  gl.useProgram(p.prog);
  let unit = 0;
  for (const [name, v] of Object.entries(values)) {
    const u = uniforms.get(name);
    if (!u) continue; // optimised out
    const a = v as readonly number[];
    switch (u.type) {
      case gl.SAMPLER_2D:
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, v as WebGLTexture);
        gl.uniform1i(u.loc, unit++);
        break;
      case gl.FLOAT:
        gl.uniform1f(u.loc, v as number);
        break;
      case gl.FLOAT_VEC2:
        gl.uniform2fv(u.loc, a);
        break;
      case gl.FLOAT_VEC3:
        gl.uniform3fv(u.loc, a);
        break;
      case gl.FLOAT_VEC4:
        gl.uniform4fv(u.loc, a);
        break;
      case gl.INT:
      case gl.BOOL:
        gl.uniform1i(u.loc, v as number);
        break;
      case gl.INT_VEC2:
        gl.uniform2iv(u.loc, a);
        break;
      case gl.UNSIGNED_INT:
        if (typeof v === 'number') gl.uniform1ui(u.loc, v >>> 0);
        else gl.uniform1uiv(u.loc, a);
        break;
      default:
        throw new Error(`uniform ${name}: unsupported type 0x${u.type.toString(16)}`);
    }
  }
}

function formatOf(gl: WebGL2RenderingContext, format: TextureFormat): [number, number, number] {
  switch (format) {
    case 'rgba8':
      return [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
    case 'rgba16f':
      return [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
    default:
      return [gl.RGBA32F, gl.RGBA, gl.FLOAT];
  }
}

export function createTexture(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  format: TextureFormat = 'rgba8',
  filter: TextureFilter = 'linear',
  data: ArrayBufferView | null = null,
): Texture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('WebGL could not create a texture (context lost?)');
  const [internal, fmt, type] = formatOf(gl, format);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, fmt, type, data);
  const min =
    filter === 'mip' ? gl.LINEAR_MIPMAP_LINEAR : filter === 'linear' ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MAG_FILTER,
    filter === 'nearest' ? gl.NEAREST : gl.LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return { tex, w, h, format };
}

/** Combinations of texture formats each context is known to render to. */
const complete = new WeakMap<WebGL2RenderingContext, Set<string>>();

/** A framebuffer rendering into one or more textures of the same size. */
export function createTarget(gl: WebGL2RenderingContext, textures: Texture[]): Target {
  const fbo = gl.createFramebuffer();
  if (!fbo) throw new Error('WebGL could not create a framebuffer (context lost?)');
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  const bufs = textures.map((t, i) => {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0);
    return gl.COLOR_ATTACHMENT0 + i;
  });
  gl.drawBuffers(bufs);
  // Asked once for every combination of formats: the question waits for the GPU to catch up.
  const kind = textures.map((t) => t.format).join();
  const known = complete.get(gl) ?? new Set();
  complete.set(gl, known);
  if (!known.has(kind)) {
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error(`framebuffer incomplete: 0x${status.toString(16)}`);
    known.add(kind);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, textures, w: textures[0].w, h: textures[0].h };
}

/** Draw the full-screen triangle into `target` (null: the canvas) over `rect` [x, y, w, h]. */
export function draw(gl: WebGL2RenderingContext, target: Target | null, rect?: Rect): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
  const [x, y, w, h] = rect ?? [
    0,
    0,
    target?.w ?? gl.drawingBufferWidth,
    target?.h ?? gl.drawingBufferHeight,
  ];
  gl.viewport(x, y, w, h);
  gl.scissor(x, y, w, h);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** Copy the first `h` rows of a target into another, from row `y` there on. */
export function copyTarget(
  gl: WebGL2RenderingContext,
  from: Target,
  to: Target,
  y: number,
  w: number,
  h: number,
): void {
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo);
  gl.bindTexture(gl.TEXTURE_2D, to.textures[0].tex);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, y, 0, 0, w, h);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
}

export function genMips(gl: WebGL2RenderingContext, t: Texture): void {
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
}

export function disposeTarget(gl: WebGL2RenderingContext, target: Target | null | undefined): void {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  for (const t of target.textures) gl.deleteTexture(t.tex);
}
