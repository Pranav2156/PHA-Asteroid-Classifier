// Zero-dependency WebGL 1.0 Keplerian point-cloud renderer capable of
// animating and projecting 1.6M+ asteroids on the GPU at 60 FPS.

const VERT_SRC = `
attribute vec4 a_elems; // [a, e, ma0_deg, n_deg_per_day]
attribute vec3 a_P;     // orbital plane perihelion basis (AU)
attribute vec3 a_Q;     // orbital plane +90 deg basis (AU)
attribute float a_state; // 0=hidden, 1=safe, 2=neo, 3=pha

uniform float u_simDays;
uniform float u_balanced;
uniform float u_yawDeg;
uniform float u_pitchDeg;
uniform vec2 u_vp;
uniform vec2 u_pan;
uniform float u_scale;
uniform float u_pointSize;
uniform float u_alpha;

varying vec4 v_color;

const float TWO_PI = 6.28318530718;
const float PI = 3.14159265359;

void main() {
  if (a_state < 0.5 || a_elems.x <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_color = vec4(0.0);
    return;
  }

  float a = a_elems.x;
  float e = a_elems.y;
  float mDeg = mod(a_elems.z + mod(a_elems.w * u_simDays, 360.0), 360.0);
  if (mDeg < 0.0) mDeg += 360.0;
  float M = mDeg * (PI / 180.0);

  // Solve Kepler's Equation M = E - e*sin(E) in 5 Newton-Raphson iterations
  float E = (e < 0.75) ? M : PI;
  for (int k = 0; k < 5; k++) {
    float f = E - e * sin(E) - M;
    float fp = max(0.0001, 1.0 - e * cos(E));
    E -= f / fp;
  }

  float xv = a * (cos(E) - e);
  float yv = a * sqrt(max(0.0, 1.0 - e * e)) * sin(E);
  vec3 pos = xv * a_P + yv * a_Q;

  if (u_balanced > 0.5) {
    float r = length(pos);
    if (r > 0.00001) {
      pos *= pow(r, 0.56) / r;
    }
  }

  float yaw = u_yawDeg * (PI / 180.0);
  float pitch = u_pitchDeg * (PI / 180.0);
  float cosY = cos(yaw);
  float sinY = sin(yaw);
  float cosP = cos(pitch);
  float sinP = sin(pitch);

  float x1 = pos.x * cosY - pos.y * sinY;
  float y1 = pos.x * sinY + pos.y * cosY;
  float z1 = pos.z;

  float screenYWorld = y1 * sinP + z1 * cosP;
  float depth = z1 * sinP - y1 * cosP;

  float tiltFactor = 1.0 - abs(sinP);
  float persp = (tiltFactor > 0.02) ? 38.0 / max(8.0, 38.0 - depth * tiltFactor) : 1.0;

  float pxPerUnit = u_scale * persp;
  float sx = u_vp.x * 0.5 + u_pan.x + x1 * pxPerUnit;
  float sy = u_vp.y * 0.5 + u_pan.y - screenYWorld * pxPerUnit;

  float ndcX = (sx / u_vp.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (sy / u_vp.y) * 2.0;

  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
  gl_PointSize = (a_state > 3.5) ? max(u_pointSize, u_pointSize + 0.5) : u_pointSize;

  // States: 1 = unscored non-NEO (green), 2 = NEO safe/unscored (orange), 3 = Safe non-NEO (green), 4 = PHA (red)
  if (a_state > 3.5) {
    v_color = vec4(0.937, 0.267, 0.267, min(1.0, u_alpha + 0.38));
  } else if (a_state > 2.5) {
    v_color = vec4(0.133, 0.773, 0.369, min(1.0, u_alpha + 0.14));
  } else if (a_state > 1.5) {
    v_color = vec4(0.976, 0.451, 0.086, min(1.0, u_alpha + 0.24));
  } else {
    v_color = vec4(0.133, 0.773, 0.369, u_alpha);
  }
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec4 v_color;

void main() {
  if (v_color.a <= 0.01) discard;
  gl_FragColor = v_color;
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export class WebGLAsteroidRenderer {
  constructor(canvas) {
    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      powerPreference: "high-performance",
    });
    if (!gl) {
      throw new Error("WebGL unavailable");
    }
    this.gl = gl;
    this.count = 0;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      throw new Error("Shader compilation failed");
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error("Program link failed");
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    this.program = prog;
    this.locs = {
      a_elems: gl.getAttribLocation(prog, "a_elems"),
      a_P: gl.getAttribLocation(prog, "a_P"),
      a_Q: gl.getAttribLocation(prog, "a_Q"),
      a_state: gl.getAttribLocation(prog, "a_state"),
      u_simDays: gl.getUniformLocation(prog, "u_simDays"),
      u_balanced: gl.getUniformLocation(prog, "u_balanced"),
      u_yawDeg: gl.getUniformLocation(prog, "u_yawDeg"),
      u_pitchDeg: gl.getUniformLocation(prog, "u_pitchDeg"),
      u_vp: gl.getUniformLocation(prog, "u_vp"),
      u_pan: gl.getUniformLocation(prog, "u_pan"),
      u_scale: gl.getUniformLocation(prog, "u_scale"),
      u_pointSize: gl.getUniformLocation(prog, "u_pointSize"),
      u_alpha: gl.getUniformLocation(prog, "u_alpha"),
    };

    this.bufElems = gl.createBuffer();
    this.bufP = gl.createBuffer();
    this.bufQ = gl.createBuffer();
    this.bufState = gl.createBuffer();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  uploadGeometry(store) {
    const gl = this.gl;
    const n = store.count;
    this.count = n;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufElems);
    gl.bufferData(gl.ARRAY_BUFFER, store.glElems.subarray(0, n * 4), gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufP);
    gl.bufferData(gl.ARRAY_BUFFER, store.P.subarray(0, n * 3), gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufQ);
    gl.bufferData(gl.ARRAY_BUFFER, store.Q.subarray(0, n * 3), gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState);
    gl.bufferData(gl.ARRAY_BUFFER, store.visState.subarray(0, n), gl.DYNAMIC_DRAW);
  }

  uploadStateOnly(store) {
    const gl = this.gl;
    const n = store.count;
    if (n !== this.count) {
      this.uploadGeometry(store);
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, store.visState.subarray(0, n));
  }

  updateSingleVertex(store, idx) {
    const gl = this.gl;
    if (idx >= this.count) {
      this.uploadGeometry(store);
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufElems);
    gl.bufferSubData(gl.ARRAY_BUFFER, idx * 16, store.glElems.subarray(idx * 4, idx * 4 + 4));

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufP);
    gl.bufferSubData(gl.ARRAY_BUFFER, idx * 12, store.P.subarray(idx * 3, idx * 3 + 3));

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufQ);
    gl.bufferSubData(gl.ARRAY_BUFFER, idx * 12, store.Q.subarray(idx * 3, idx * 3 + 3));

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState);
    gl.bufferSubData(gl.ARRAY_BUFFER, idx, store.visState.subarray(idx, idx + 1));
  }

  render({ widthPx, heightPx, vpWidth, vpHeight, dpr, simDays, balanced, camera, pointSizeCss, alpha }) {
    const gl = this.gl;
    gl.viewport(0, 0, widthPx, heightPx);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.count <= 0) return;

    gl.useProgram(this.program);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufElems);
    gl.enableVertexAttribArray(this.locs.a_elems);
    gl.vertexAttribPointer(this.locs.a_elems, 4, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufP);
    gl.enableVertexAttribArray(this.locs.a_P);
    gl.vertexAttribPointer(this.locs.a_P, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufQ);
    gl.enableVertexAttribArray(this.locs.a_Q);
    gl.vertexAttribPointer(this.locs.a_Q, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState);
    gl.enableVertexAttribArray(this.locs.a_state);
    gl.vertexAttribPointer(this.locs.a_state, 1, gl.UNSIGNED_BYTE, false, 0, 0);

    gl.uniform1f(this.locs.u_simDays, simDays);
    gl.uniform1f(this.locs.u_balanced, balanced ? 1.0 : 0.0);
    gl.uniform1f(this.locs.u_yawDeg, camera.yawDeg || 0);
    gl.uniform1f(this.locs.u_pitchDeg, camera.pitchDeg ?? 90);
    gl.uniform2f(this.locs.u_vp, vpWidth, vpHeight);
    gl.uniform2f(this.locs.u_pan, camera.panX || 0, camera.panY || 0);
    gl.uniform1f(this.locs.u_scale, camera.baseScale * camera.zoom);
    gl.uniform1f(this.locs.u_pointSize, Math.max(1.0, pointSizeCss * dpr));
    gl.uniform1f(this.locs.u_alpha, alpha);

    gl.drawArrays(gl.POINTS, 0, this.count);
  }

  destroy() {
    const gl = this.gl;
    if (!gl) return;
    gl.deleteBuffer(this.bufElems);
    gl.deleteBuffer(this.bufP);
    gl.deleteBuffer(this.bufQ);
    gl.deleteBuffer(this.bufState);
    gl.deleteProgram(this.program);
  }
}
