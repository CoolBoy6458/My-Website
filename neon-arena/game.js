"use strict";

const canvas = document.getElementById("game");
const scoreEl = document.getElementById("score");
const waveEl = document.getElementById("wave");
const botCountEl = document.getElementById("botCount");
const weaponEl = document.getElementById("weaponName");
const healthEl = document.getElementById("health");
const menu = document.getElementById("menu");
const menuText = document.getElementById("menuText");
const startBtn = document.getElementById("startBtn");
const touchMove = document.getElementById("touchMove");
const stick = document.getElementById("stick");
const touchFire = document.getElementById("touchFire");
const hitMarker = document.getElementById("hitMarker");
const notice = document.getElementById("notice");
const settingsOpen = document.getElementById("settingsOpen");
const settingsOverlay = document.getElementById("settingsOverlay");
const settingsClose = document.getElementById("settingsClose");
const difficultySelect = document.getElementById("difficultySelect");
const qualitySelect = document.getElementById("qualitySelect");
const sensitivityInput = document.getElementById("sensitivityInput");
const sensitivityValue = document.getElementById("sensitivityValue");
const loginMode = document.getElementById("loginMode");
const signupMode = document.getElementById("signupMode");
const profileNameInput = document.getElementById("profileName");
const profileSubmit = document.getElementById("profileSubmit");
const profileMessage = document.getElementById("profileMessage");
const profileForm = document.getElementById("profileForm");
const profileSignedIn = document.getElementById("profileSignedIn");
const profileNameDisplay = document.getElementById("profileNameDisplay");
const profileSignOut = document.getElementById("profileSignOut");

const gl = canvas.getContext("webgl", {
  alpha: false,
  antialias: true,
  powerPreference: "low-power",
  depth: true
});

const ARENA = 56;
const COVER_OBSTACLES = [
  { x: -11, z: -9, halfX: 3.4, halfZ: 2.2, halfY: 1.45 },
  { x: 12, z: -8, halfX: 3.2, halfZ: 2.0, halfY: 1.35 },
  { x: -11, z: 11, halfX: 2.8, halfZ: 2.1, halfY: 1.15 },
  { x: 12, z: 11, halfX: 3.5, halfZ: 2.2, halfY: 1.5 },
  { x: 0, z: -20, halfX: 6.5, halfZ: 1.1, halfY: 1.4 },
  { x: 0, z: 20, halfX: 6.5, halfZ: 1.1, halfY: 1.4 }
];
const keys = Object.create(null);
const bots = [];
const hostileShots = [];
const chests = [];
const state = {
  active: false, last: 0, time: 0, score: 0, wave: 1, killed: 0,
  nextWave: 8, spawn: 0, hitFlash: 0, muzzle: 0, notice: 0, damageFlash: 0, paused: false
};
const player = { x: 0, y: 1.65, z: 12, yaw: 0, pitch: 0, health: 100, cooldown: 0 };
const touch = { moveId: null, x: 0, y: 0, lookId: null, lastX: 0, lastY: 0, firing: false };
const settings = { difficulty: "normal", quality: "balanced", sensitivity: 0.0021 };
let profileMode = "login";
let profiles = [];
let activeProfile = "";
let resumePointerLock = false;

let program, projection = new Float32Array(16), view = new Float32Array(16);
let bufferCube, bufferSphere;
let aPosition, aNormal, uMvp, uModel, uNormal, uColor, uEye, uEmissive;
let viewportWidth = 0, viewportHeight = 0, dpr = 1;
let noticeTimer = 0;
let mouseLookFallback = false, lastPointerX = null, lastPointerY = null;

const vertexShader = `
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uMvp;
uniform mat4 uModel;
uniform mat3 uNormal;
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec4 world = uModel * vec4(aPosition, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(uNormal * aNormal);
  gl_Position = uMvp * vec4(aPosition, 1.0);
}`;

const fragmentShader = `
precision mediump float;
uniform vec3 uColor;
uniform vec3 uEye;
uniform float uEmissive;
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 lightDir = normalize(vec3(-0.45, 0.82, 0.34));
  float diffuse = max(dot(n, lightDir), 0.0);
  vec3 viewDir = normalize(uEye - vWorld);
  vec3 halfDir = normalize(lightDir + viewDir);
  float specular = pow(max(dot(n, halfDir), 0.0), 36.0) * 0.18;
  float grain = fract(sin(dot(floor(vWorld * 4.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float variation = (grain - 0.5) * 0.035;
  vec3 lit = uColor * (0.32 + diffuse * 0.76 + variation) + vec3(specular);
  lit += uColor * uEmissive;
  float distanceToEye = length(uEye - vWorld);
  float fog = smoothstep(45.0, 92.0, distanceToEye);
  vec3 fogColor = vec3(0.035, 0.052, 0.075);
  gl_FragColor = vec4(mix(lit, fogColor, fog), 1.0);
}`;

function compileShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(message || "Could not compile WebGL shader.");
  }
  return shader;
}

function applyDifficulty() {
  const difficulty = DIFFICULTY[settings.difficulty];
  for (const bot of bots) bot.speed = bot.baseSpeed * difficulty.speed;
}

function makeProgram() {
  const vs = compileShader(gl.VERTEX_SHADER, vertexShader);
  const fs = compileShader(gl.FRAGMENT_SHADER, fragmentShader);
  const result = gl.createProgram();
  gl.attachShader(result, vs);
  gl.attachShader(result, fs);
  gl.linkProgram(result);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(result) || "Could not link WebGL program.");
  }
  return result;
}

function mesh(vertices) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  buffer.count = vertices.length / 6;
  return buffer;
}

function cubeMesh() {
  const faces = [
    [[0, 0, 1], [[-1,-1,1],[1,-1,1],[1,1,1],[-1,-1,1],[1,1,1],[-1,1,1]]],
    [[0, 0,-1], [[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,-1,-1],[-1,1,-1],[1,1,-1]]],
    [[1, 0, 0], [[1,-1,1],[1,-1,-1],[1,1,-1],[1,-1,1],[1,1,-1],[1,1,1]]],
    [[-1,0, 0], [[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,-1,-1],[-1,1,1],[-1,1,-1]]],
    [[0, 1, 0], [[-1,1,1],[1,1,1],[1,1,-1],[-1,1,1],[1,1,-1],[-1,1,-1]]],
    [[0,-1, 0], [[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,-1],[1,-1,1],[-1,-1,1]]]
  ];
  const data = [];
  for (const [normal, points] of faces) {
    for (const point of points) data.push(...point, ...normal);
  }
  return mesh(data);
}

function sphereMesh(rows, columns) {
  const data = [];
  for (let row = 0; row < rows; row++) {
    const v0 = row / rows, v1 = (row + 1) / rows;
    const p0 = -Math.PI / 2 + v0 * Math.PI, p1 = -Math.PI / 2 + v1 * Math.PI;
    for (let col = 0; col < columns; col++) {
      const t0 = col / columns * Math.PI * 2, t1 = (col + 1) / columns * Math.PI * 2;
      const points = [
        spherePoint(p0,t0), spherePoint(p1,t1), spherePoint(p1,t0),
        spherePoint(p0,t0), spherePoint(p0,t1), spherePoint(p1,t1)
      ];
      for (const p of points) data.push(p[0],p[1],p[2],p[0],p[1],p[2]);
    }
  }
  return mesh(data);
}

function spherePoint(p, t) {
  return [Math.cos(p) * Math.sin(t), Math.sin(p), Math.cos(p) * Math.cos(t)];
}

function resize() {
  const maxDpr = settings.quality === "low" ? 1 : 1.35;
  dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const maxPixels = settings.quality === "low" ? 800000 : 1600000;
  const pixelScale = Math.min(dpr, Math.sqrt(maxPixels / (innerWidth * innerHeight)));
  const w = Math.max(1, Math.round(innerWidth * pixelScale));
  const h = Math.max(1, Math.round(innerHeight * pixelScale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = innerWidth + "px";
    canvas.style.height = innerHeight + "px";
    viewportWidth = w;
    viewportHeight = h;
    gl.viewport(0, 0, w, h);
  }
  dpr = pixelScale;
  perspective(projection, Math.PI / 2.85, w / h, 0.08, 100);
}

function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
}

function lookAt(out, eye, target) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let length = Math.hypot(zx, zy, zz) || 1;
  zx /= length; zy /= length; zz /= length;
  let xx = zz, xy = 0, xz = -zx;
  length = Math.hypot(xx, xz) || 1;
  xx /= length; xz /= length;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0]=xx; out[1]=yx; out[2]=zx; out[3]=0;
  out[4]=xy; out[5]=yy; out[6]=zy; out[7]=0;
  out[8]=xz; out[9]=yz; out[10]=zz; out[11]=0;
  out[12]=-(xx*eye[0]+xy*eye[1]+xz*eye[2]);
  out[13]=-(yx*eye[0]+yy*eye[1]+yz*eye[2]);
  out[14]=-(zx*eye[0]+zy*eye[1]+zz*eye[2]);
  out[15]=1;
}

function multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[row] * b[col * 4] +
        a[4 + row] * b[col * 4 + 1] +
        a[8 + row] * b[col * 4 + 2] +
        a[12 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function modelMatrix(x, y, z, sx, sy, sz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const out = new Float32Array(16);
  out[0]=c*sx; out[1]=0; out[2]=-s*sx; out[3]=0;
  out[4]=0; out[5]=sy; out[6]=0; out[7]=0;
  out[8]=s*sz; out[9]=0; out[10]=c*sz; out[11]=0;
  out[12]=x; out[13]=y; out[14]=z; out[15]=1;
  return out;
}

function draw(meshBuffer, x, y, z, sx, sy, sz, color, yaw, emissive) {
  const model = modelMatrix(x, y, z, sx, sy, sz, yaw || 0);
  const mvp = multiply(projection, multiply(view, model));
  const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
  const normal = new Float32Array([
    c/sx, 0, -s/sx,
    0, 1/sy, 0,
    s/sz, 0, c/sz
  ]);
  gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
  gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 24, 12);
  gl.uniformMatrix4fv(uMvp, false, mvp);
  gl.uniformMatrix4fv(uModel, false, model);
  gl.uniformMatrix3fv(uNormal, false, normal);
  gl.uniform3fv(uColor, color);
  gl.uniform1f(uEmissive, emissive || 0);
  gl.drawArrays(gl.TRIANGLES, 0, meshBuffer.count);
}

function drawViewPart(meshBuffer, eye, forward, right, up, ox, oy, oz, sx, sy, sz, color, emissive) {
  const x = eye[0] + right[0] * ox + up[0] * oy + forward[0] * (0.78 - oz);
  const y = eye[1] + right[1] * ox + up[1] * oy + forward[1] * (0.78 - oz);
  const z = eye[2] + right[2] * ox + up[2] * oy + forward[2] * (0.78 - oz);
  const bx = right[0], by = right[1], bz = right[2];
  const ux = up[0], uy = up[1], uz = up[2];
  const fx = -forward[0], fy = -forward[1], fz = -forward[2];
  const model = new Float32Array([
    bx*sx, by*sx, bz*sx, 0,
    ux*sy, uy*sy, uz*sy, 0,
    fx*sz, fy*sz, fz*sz, 0,
    x, y, z, 1
  ]);
  const normal = new Float32Array([
    bx/sx, by/sx, bz/sx,
    ux/sy, uy/sy, uz/sy,
    fx/sz, fy/sz, fz/sz
  ]);
  gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
  gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 24, 12);
  gl.uniformMatrix4fv(uMvp, false, multiply(projection, multiply(view, model)));
  gl.uniformMatrix4fv(uModel, false, model);
  gl.uniformMatrix3fv(uNormal, false, normal);
  gl.uniform3fv(uColor, color);
  gl.uniform1f(uEmissive, emissive || 0);
  gl.drawArrays(gl.TRIANGLES, 0, meshBuffer.count);
}

const palette = {
  floor: [0.20,0.24,0.27], seam: [0.055,0.075,0.088], wall: [0.15,0.19,0.23],
  dark: [0.045,0.065,0.08], metal: [0.31,0.38,0.42], cyan: [0.12,0.68,0.78],
  amber: [0.92,0.38,0.10], armor: [0.28,0.33,0.37], black: [0.035,0.045,0.052],
  red: [0.78,0.075,0.045], white: [0.62,0.72,0.77],
  crate: [0.31,0.19,0.09], gold: [0.88,0.48,0.12], green: [0.18,0.78,0.42]
};

const WEAPONS = [
  { id: "pulse", name: "Pulse Rifle", damage: 1, cooldown: 0.24, color: palette.cyan },
  { id: "heavy", name: "Heavy Blaster", damage: 2, cooldown: 0.48, color: palette.amber },
  { id: "rapid", name: "Rapid SMG", damage: 1, cooldown: 0.12, color: palette.green }
];
let currentWeapon = WEAPONS[0];

const DIFFICULTY = {
  easy: { speed: 0.8, spawn: 1.45, maxBots: 4, fireInterval: 1.45, shotDamage: 5, meleeDamage: 9 },
  normal: { speed: 1, spawn: 1, maxBots: 7, fireInterval: 1, shotDamage: 8, meleeDamage: 14 },
  hard: { speed: 1.22, spawn: 0.72, maxBots: 10, fireInterval: 0.72, shotDamage: 12, meleeDamage: 18 }
};

function drawArena() {
  draw(bufferCube, 0, -0.26, 0, ARENA, 0.25, ARENA, palette.floor);
  for (let p = -ARENA + 4; p < ARENA; p += 8) {
    draw(bufferCube, p, 0.006, 0, 0.018, 0.006, ARENA, palette.seam);
    draw(bufferCube, 0, 0.006, p, ARENA, 0.006, 0.018, palette.seam);
  }
  const half = ARENA - 0.25;
  draw(bufferCube, 0, 9.35, 0, ARENA, 0.35, ARENA, palette.dark);
  draw(bufferCube, 0, 4.5, -half, ARENA, 4.5, 0.35, palette.wall);
  draw(bufferCube, 0, 4.5, half, ARENA, 4.5, 0.35, palette.wall);
  draw(bufferCube, -half, 4.5, 0, 0.35, 4.5, ARENA, palette.wall);
  draw(bufferCube, half, 4.5, 0, 0.35, 4.5, ARENA, palette.wall);
  draw(bufferCube, 0, 0.12, -half + 0.3, ARENA, 0.12, 0.18, palette.dark);
  draw(bufferCube, 0, 0.12, half - 0.3, ARENA, 0.12, 0.18, palette.dark);
  draw(bufferCube, -half + 0.3, 0.12, 0, 0.18, 0.12, ARENA, palette.dark);
  draw(bufferCube, half - 0.3, 0.12, 0, 0.18, 0.12, ARENA, palette.dark);

  for (let side = -1; side <= 1; side += 2) {
    for (let i = -2; i <= 2; i++) {
      const pos = i * 10;
      draw(bufferCube, pos, 4.5, side * (half - 0.72), 0.22, 4.5, 0.2, palette.metal);
      draw(bufferCube, side * (half - 0.72), 4.5, pos, 0.2, 4.5, 0.22, palette.metal);
    }
  }

  for (const cover of COVER_OBSTACLES) {
    draw(bufferCube,cover.x,cover.halfY,cover.z,cover.halfX,cover.halfY,cover.halfZ,palette.armor,0);
    draw(bufferCube,cover.x,cover.halfY*1.25,cover.z,cover.halfX*0.93,0.035,cover.halfZ*0.92,palette.metal,0);
    draw(bufferCube,cover.x,cover.halfY*1.15,cover.z-cover.halfZ-0.025,cover.halfX*0.52,0.08,0.035,palette.amber,0,0.25);
  }

  for (let p = -20; p <= 20; p += 10) {
    draw(bufferCube, p, 8.95, -half + 1, 2.5, 0.08, 0.12, palette.cyan,0,0.65);
    draw(bufferCube, p, 8.95, half - 1, 2.5, 0.08, 0.12, palette.cyan,0,0.65);
    draw(bufferCube, -half + 1, 8.95, p, 0.12, 0.08, 2.5, palette.cyan,0,0.65);
    draw(bufferCube, half - 1, 8.95, p, 0.12, 0.08, 2.5, palette.cyan,0,0.65);
  }
  draw(bufferCube, 0, 0.012, 0, 13, 0.012, 0.08, palette.cyan,0,0.12);
  draw(bufferCube, 0, 0.012, 0, 0.08, 0.012, 13, palette.cyan,0,0.12);
}

function drawChest(chest) {
  const bodyColor = chest.opened ? palette.dark : palette.crate;
  draw(bufferCube, chest.x, 0.46, chest.z, 0.62, 0.46, 0.52, bodyColor);
  draw(bufferCube, chest.x, 0.47, chest.z - 0.535, 0.48, 0.16, 0.035, palette.metal);
  draw(bufferCube, chest.x, 0.47, chest.z + 0.535, 0.48, 0.16, 0.035, palette.metal);
  draw(bufferCube, chest.x, 0.94, chest.z, 0.64, 0.12, 0.54, chest.opened ? palette.dark : palette.gold);
  if (!chest.opened) {
    draw(bufferCube, chest.x, 1.48, chest.z, 0.07, 0.44, 0.07, palette.green, 0, 0.45);
    draw(bufferCube, chest.x, 0.64, chest.z - 0.55, 0.12, 0.08, 0.035, palette.green, 0, 0.22);
    draw(bufferCube, chest.x, 0.64, chest.z + 0.55, 0.12, 0.08, 0.035, palette.green, 0, 0.22);
  }
}

function drawBot(bot) {
  const x = bot.x, y = bot.y + Math.sin(state.time * 2 + bot.phase) * 0.08, z = bot.z;
  const turn = Math.atan2(player.x - x, player.z - z);
  const bodyColor = bot.hit > 0 ? palette.amber : palette.armor;
  draw(bufferSphere, x, y + 0.98, z, 0.43, 0.57, 0.34, bodyColor, turn, bot.hit > 0 ? 0.25 : 0);
  draw(bufferCube, x, y + 0.52, z, 0.44, 0.08, 0.37, palette.dark, turn);
  draw(bufferSphere, x, y + 1.67, z, 0.32, 0.32, 0.32, palette.metal, turn);
  draw(bufferCube, x, y + 1.69, z + 0.28, 0.22, 0.09, 0.055, palette.red, turn, 0.5);
  draw(bufferCube, x - Math.cos(turn) * 0.54, y + 1.07, z - Math.sin(turn) * 0.54, 0.12, 0.32, 0.13, palette.metal, turn);
  draw(bufferCube, x + Math.cos(turn) * 0.54, y + 1.07, z + Math.sin(turn) * 0.54, 0.12, 0.32, 0.13, palette.metal, turn);
  draw(bufferCube, x - 0.22, y + 0.31, z, 0.14, 0.32, 0.17, palette.dark, turn);
  draw(bufferCube, x + 0.22, y + 0.31, z, 0.14, 0.32, 0.17, palette.dark, turn);
  draw(bufferCube, x, 0.06, z, 0.58, 0.045, 0.58, palette.dark);
}

function drawWeapon(eye, forward, right, up) {
  drawViewPart(bufferCube, eye, forward, right, up, 0.34, -0.28, 0, 0.12, 0.11, 0.34, palette.black);
  drawViewPart(bufferCube, eye, forward, right, up, 0.34, -0.20, -0.12, 0.075, 0.045, 0.26, palette.metal);
  drawViewPart(bufferCube, eye, forward, right, up, 0.34, -0.19, -0.48, 0.032, 0.032, 0.20, palette.dark);
  drawViewPart(bufferCube, eye, forward, right, up, 0.34, -0.12, -0.03, 0.05, 0.025, 0.10, currentWeapon.color, 0.25);
  drawViewPart(bufferCube, eye, forward, right, up, 0.34, -0.40, 0.13, 0.075, 0.16, 0.10, palette.dark);
  if (state.muzzle > 0) {
    drawViewPart(bufferSphere, eye, forward, right, up, 0.34, -0.19, -0.74, 0.08, 0.08, 0.16, palette.amber, 0.8);
  }
}

function render() {
  if (!gl || !program) return;
  const forward = [
    Math.sin(player.yaw) * Math.cos(player.pitch),
    Math.sin(player.pitch),
    -Math.cos(player.yaw) * Math.cos(player.pitch)
  ];
  const eye = [player.x, player.y, player.z];
  const target = [eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]];
  const right = [Math.cos(player.yaw), 0, Math.sin(player.yaw)];
  const up = [
    -Math.sin(player.yaw) * Math.sin(player.pitch),
    Math.cos(player.pitch),
    Math.cos(player.yaw) * Math.sin(player.pitch)
  ];
  lookAt(view, eye, target);
  gl.clearColor(0.035, 0.052, 0.075, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  gl.uniform3fv(uEye, eye);

  drawArena();
  for (const chest of chests) drawChest(chest);
  for (const bot of bots) drawBot(bot);
  for (const shot of hostileShots) {
    draw(bufferSphere, shot.x, shot.y, shot.z, 0.10, 0.10, 0.24, palette.amber, 0, 0.7);
  }
  drawWeapon(eye, forward, right, up);
}

function updateHud() {
  scoreEl.textContent = state.score;
  waveEl.textContent = state.wave;
  botCountEl.textContent = bots.length;
  weaponEl.textContent = currentWeapon.name;
  healthEl.style.width = Math.max(0, player.health) + "%";
}

function reset() {
  bots.length = 0;
  hostileShots.length = 0;
  chests.length = 0;
  chests.push(
    makeChest(-20, 0),
    makeChest(20, 0),
    makeChest(0, 2)
  );
  for (const code in keys) keys[code] = false;
  touch.firing = false;
  touch.x = 0;
  touch.y = 0;
  state.score = 0;
  state.wave = 1;
  state.killed = 0;
  state.nextWave = 8;
  state.spawn = 0.3;
  state.time = 0;
  player.x = 0;
  player.z = 12;
  player.yaw = 0;
  player.pitch = 0;
  player.health = 100;
  player.cooldown = 0;
  currentWeapon = WEAPONS[0];
  state.paused = false;
  updateHud();
}

function makeChest(x, z) {
  return {
    x, z, opened: false,
    contents: {
      weapon: WEAPONS[Math.floor(Math.random() * WEAPONS.length)],
      heal: 35
    }
  };
}

function collectChests() {
  for (const chest of chests) {
    if (chest.opened) continue;
    const dx = player.x - chest.x, dz = player.z - chest.z;
    if (dx * dx + dz * dz > 2.2 * 2.2) continue;
    chest.opened = true;
    currentWeapon = chest.contents.weapon;
    const healed = Math.min(chest.contents.heal, 100 - player.health);
    player.health += healed;
    showNotice(`${currentWeapon.name} + Medkit (+${healed} HP)`);
    updateHud();
  }
}

function showNotice(text) {
  notice.textContent = text;
  notice.classList.add("visible");
  noticeTimer = 2;
}

function readLocalValue(key) {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.error("Could not read local game data.", error);
    return null;
  }
}

function writeLocalValue(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.error("Could not save local game data.", error);
    return false;
  }
}

function loadSettings() {
  const saved = readLocalValue("neonArena.settings.v1");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (["easy", "normal", "hard"].includes(parsed.difficulty)) settings.difficulty = parsed.difficulty;
      if (["low", "balanced"].includes(parsed.quality)) settings.quality = parsed.quality;
      const sensitivity = Number(parsed.sensitivity);
      if (Number.isFinite(sensitivity) && sensitivity >= 0.001 && sensitivity <= 0.004) {
        settings.sensitivity = sensitivity;
      }
    } catch (error) {
      console.error("Saved settings could not be parsed.", error);
    }
  }
  difficultySelect.value = settings.difficulty;
  qualitySelect.value = settings.quality;
  sensitivityInput.value = String(settings.sensitivity);
  sensitivityValue.value = (settings.sensitivity * 1000).toFixed(1);
}

function saveSettings() {
  const saved = writeLocalValue("neonArena.settings.v1", JSON.stringify(settings));
  if (!saved) profileMessage.textContent = "Could not save settings in this browser.";
}

function loadProfiles() {
  const storedProfiles = readLocalValue("neonArena.profiles.v1");
  if (storedProfiles) {
    try {
      const parsed = JSON.parse(storedProfiles);
      if (Array.isArray(parsed)) {
        profiles = parsed.filter(name => typeof name === "string");
      }
    } catch (error) {
      console.error("Saved demo profiles could not be parsed.", error);
    }
  }
  activeProfile = readLocalValue("neonArena.activeProfile.v1") || "";
  if (!profiles.some(name => name.toLowerCase() === activeProfile.toLowerCase())) activeProfile = "";
  updateProfileUI();
}

function updateProfileUI() {
  const signedIn = activeProfile.length > 0;
  profileForm.classList.toggle("hidden", signedIn);
  profileSignedIn.classList.toggle("hidden", !signedIn);
  profileNameDisplay.textContent = signedIn ? activeProfile : "";
  if (signedIn) profileMessage.textContent = "Local demo profile active on this browser.";
}

function setProfileMode(mode) {
  profileMode = mode;
  loginMode.classList.toggle("active", mode === "login");
  signupMode.classList.toggle("active", mode === "signup");
  profileSubmit.textContent = mode === "login" ? "Log in" : "Create local profile";
  profileMessage.textContent = mode === "login"
    ? "Choose a nickname already saved on this browser."
    : "Creates a nickname-only profile on this browser.";
}

function submitProfile() {
  const name = profileNameInput.value.trim();
  if (!/^[a-zA-Z0-9 _-]{3,20}$/.test(name)) {
    profileMessage.textContent = "Use 3-20 letters, numbers, spaces, underscores, or hyphens.";
    return;
  }
  const normalized = name.toLowerCase();
  const existing = profiles.find(profile => profile.toLowerCase() === normalized);
  if (profileMode === "signup") {
    if (existing) {
      profileMessage.textContent = "That nickname already exists on this browser.";
      return;
    }
    profiles.push(name);
    if (!writeLocalValue("neonArena.profiles.v1", JSON.stringify(profiles))) {
      profileMessage.textContent = "Could not save the demo profile in this browser.";
      return;
    }
    activeProfile = name;
  } else {
    if (!existing) {
      profileMessage.textContent = "No local profile found for that nickname. Choose Sign up to create one.";
      return;
    }
    activeProfile = existing;
  }
  const sessionSaved = writeLocalValue("neonArena.activeProfile.v1", activeProfile);
  updateProfileUI();
  if (!sessionSaved) profileMessage.textContent = "Profile selected, but this browser could not save the session.";
}

function signOutProfile() {
  activeProfile = "";
  try {
    localStorage.removeItem("neonArena.activeProfile.v1");
  } catch (error) {
    console.error("Could not clear the local demo session.", error);
    profileMessage.textContent = "Could not clear the local demo session.";
    return;
  }
  profileMessage.textContent = "Signed out of the local demo profile.";
  updateProfileUI();
}

function openSettings() {
  resumePointerLock = document.pointerLockElement === canvas;
  if (resumePointerLock) document.exitPointerLock();
  if (state.active) state.paused = true;
  settingsOpen.classList.add("hidden");
  settingsOverlay.classList.remove("hidden");
}

function closeSettings() {
  settingsOverlay.classList.add("hidden");
  settingsOpen.classList.remove("hidden");
  if (state.active) {
    state.paused = false;
    state.last = performance.now();
    requestAnimationFrame(loop);
    if (resumePointerLock) requestPointerLock();
  }
  resumePointerLock = false;
}

function start() {
  if (!gl) {
    showNotice("This browser does not support WebGL.");
    return;
  }
  reset();
  state.active = true;
  menu.classList.add("hidden");
  state.last = performance.now();
  requestAnimationFrame(loop);
  if (canvas.requestPointerLock && matchMedia("(pointer: fine)").matches) {
    requestPointerLock();
  }
}

function requestPointerLock() {
  mouseLookFallback = true;
  try {
    const result = canvas.requestPointerLock();
    if (result && typeof result.catch === "function") {
      result.catch(() => showNotice("Move the mouse to look around."));
    }
  } catch {
    showNotice("Move the mouse to look around.");
  }
}

function spawnBot() {
  const difficulty = DIFFICULTY[settings.difficulty];
  if (bots.length === 0) {
    const baseSpeed = 1.15 + state.wave * 0.075;
    bots.push({
      x: (Math.random() - 0.5) * 10,
      y: 0,
      z: player.z - 18,
      health: 1,
      speed: baseSpeed * difficulty.speed,
      baseSpeed,
      fast: false,
      attack: 0,
      hit: 0,
      fireCooldown: 1.1 * difficulty.fireInterval,
      phase: Math.random() * Math.PI * 2
    });
    updateHud();
    return;
  }
  const angle = Math.random() * Math.PI * 2;
  const radius = 17 + Math.random() * 7;
  const fast = state.wave > 2 && Math.random() < 0.22;
  const baseSpeed = (fast ? 1.85 : 1.05) + state.wave * 0.075;
  bots.push({
    x: Math.cos(angle) * radius,
    y: 0,
    z: Math.sin(angle) * radius,
    health: state.wave > 4 ? 2 : 1,
    speed: baseSpeed * difficulty.speed,
    baseSpeed,
    fast,
    attack: 0,
    hit: 0,
    fireCooldown: (1 + Math.random() * 1.5) * difficulty.fireInterval,
    phase: Math.random() * Math.PI * 2
  });
  updateHud();
}

function segmentBlocked(x0, y0, z0, x1, y1, z1) {
  const wallLimit = ARENA - 0.6;
  if (Math.abs(x1) >= wallLimit || Math.abs(z1) >= wallLimit || y1 <= 0.05 || y1 >= 9) return true;
  const start = [x0, y0, z0];
  const delta = [x1 - x0, y1 - y0, z1 - z0];
  for (const cover of COVER_OBSTACLES) {
    const min = [cover.x - cover.halfX, 0, cover.z - cover.halfZ];
    const max = [cover.x + cover.halfX, cover.halfY * 2, cover.z + cover.halfZ];
    let tMin = 0, tMax = 1, intersects = true;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(delta[axis]) < 0.000001) {
        if (start[axis] < min[axis] || start[axis] > max[axis]) {
          intersects = false;
          break;
        }
        continue;
      }
      let near = (min[axis] - start[axis]) / delta[axis];
      let far = (max[axis] - start[axis]) / delta[axis];
      if (near > far) {
        const swap = near;
        near = far;
        far = swap;
      }
      tMin = Math.max(tMin, near);
      tMax = Math.min(tMax, far);
      if (tMin > tMax) {
        intersects = false;
        break;
      }
    }
    if (intersects && tMax >= 0 && tMin <= 1) return true;
  }
  return false;
}

function shoot() {
  if (player.cooldown > 0 || !state.active) return;
  player.cooldown = currentWeapon.cooldown;
  state.muzzle = 0.06;
  const fx = Math.sin(player.yaw) * Math.cos(player.pitch);
  const fy = Math.sin(player.pitch);
  const fz = -Math.cos(player.yaw) * Math.cos(player.pitch);
  let target = null, nearest = Infinity;
  for (const bot of bots) {
    const bodyY = bot.y + Math.sin(state.time * 2 + bot.phase) * 0.08;
    const hitHeights = [bodyY + 0.98, bodyY + 1.38, bodyY + 1.67];
    for (const hitY of hitHeights) {
      const dx = bot.x - player.x;
      const dy = hitY - player.y;
      const dz = bot.z - player.z;
      const along = dx * fx + dy * fy + dz * fz;
      if (along <= 0 || along > 42) continue;
      const px = dx - fx * along, py = dy - fy * along, pz = dz - fz * along;
      const distance = Math.hypot(px, py, pz);
      const radius = bot.fast ? 0.68 : 0.82;
      if (distance < radius && along < nearest &&
          !segmentBlocked(player.x, player.y, player.z, bot.x, hitY, bot.z)) {
        target = bot;
        nearest = along;
      }
    }
  }
  if (target) {
    target.hit = 0.2;
    target.health -= currentWeapon.damage;
    state.hitFlash = 0.15;
    hitMarker.classList.add("visible");
    if (target.health <= 0) {
      bots.splice(bots.indexOf(target), 1);
      state.score += target.fast ? 25 : 15;
      state.killed++;
      if (state.killed >= state.nextWave) {
        state.wave++;
        state.killed = 0;
        state.nextWave += 5;
        player.health = Math.min(100, player.health + 14);
        showNotice("WAVE " + state.wave);
      }
      updateHud();
    }
  }
}

function update(dt) {
  state.time += dt;
  const difficulty = DIFFICULTY[settings.difficulty];
  state.spawn -= dt;
  player.cooldown = Math.max(0, player.cooldown - dt);
  state.muzzle = Math.max(0, state.muzzle - dt);
  state.hitFlash = Math.max(0, state.hitFlash - dt);
  if (state.hitFlash === 0) hitMarker.classList.remove("visible");
  if (noticeTimer > 0) {
    noticeTimer -= dt;
    if (noticeTimer <= 0) notice.classList.remove("visible");
  }

  let forward = 0, strafe = 0;
  if (keys.KeyW || keys.ArrowUp) forward++;
  if (keys.KeyS || keys.ArrowDown) forward--;
  if (keys.KeyD || keys.ArrowRight) strafe++;
  if (keys.KeyA || keys.ArrowLeft) strafe--;
  forward -= touch.y;
  strafe += touch.x;
  const length = Math.hypot(forward, strafe);
  if (length > 1) { forward /= length; strafe /= length; }
  const speed = (keys.ShiftLeft || keys.ShiftRight ? 7.3 : 5.2) * dt;
  const dx = (Math.sin(player.yaw) * forward + Math.cos(player.yaw) * strafe) * speed;
  const dz = (-Math.cos(player.yaw) * forward + Math.sin(player.yaw) * strafe) * speed;
  const nextX = player.x + dx, nextZ = player.z + dz;
  if (Math.abs(nextX) < ARENA - 2 && !blocked(nextX, player.z)) player.x = nextX;
  if (Math.abs(nextZ) < ARENA - 2 && !blocked(player.x, nextZ)) player.z = nextZ;
  collectChests();

  if (touch.firing || keys.Space) shoot();
  const botLimit = Math.min(18, difficulty.maxBots + Math.floor((state.wave - 1) * 1.5));
  if (state.spawn <= 0 && bots.length < botLimit) {
    spawnBot();
    state.spawn = Math.max(0.42, 1.45 - state.wave * 0.065) *
      difficulty.spawn * (0.78 + Math.random() * 0.45);
  }

  for (let i = bots.length - 1; i >= 0; i--) {
    const bot = bots[i];
    bot.hit = Math.max(0, bot.hit - dt);
    let ex = player.x - bot.x, ez = player.z - bot.z;
    let distance = Math.hypot(ex, ez) || 1;
    ex /= distance; ez /= distance;
    if (distance > 1.15) {
      const nx = bot.x + ex * bot.speed * dt;
      const nz = bot.z + ez * bot.speed * dt;
      if (!blocked(nx, bot.z)) bot.x = nx;
      if (!blocked(bot.x, nz)) bot.z = nz;
    } else if (bot.attack <= 0) {
      player.health = Math.max(0, player.health - difficulty.meleeDamage);
      bot.attack = 0.85;
      state.damageFlash = 0.28;
      updateHud();
      if (player.health === 0) endGame();
    }
    if (bot.attack > 0) bot.attack -= dt;

    bot.fireCooldown -= dt;
    if (distance > 2 && distance < 28 && bot.fireCooldown <= 0 && hostileShots.length < 24) {
      const originY = 1.55;
      if (!segmentBlocked(bot.x, originY, bot.z, player.x, player.y, player.z)) {
        const aimX = player.x - bot.x;
        const aimY = player.y - originY;
        const aimZ = player.z - bot.z;
        const aimLength = Math.hypot(aimX, aimY, aimZ) || 1;
        const shotSpeed = 13;
        hostileShots.push({
          x: bot.x, y: originY, z: bot.z,
          vx: aimX / aimLength * shotSpeed,
          vy: aimY / aimLength * shotSpeed,
          vz: aimZ / aimLength * shotSpeed,
          life: 3
        });
        bot.fireCooldown = (1.7 + Math.random() * 0.9) * difficulty.fireInterval;
      } else {
        bot.fireCooldown = 0.35;
      }
    }
  }

  for (let i = hostileShots.length - 1; i >= 0; i--) {
    const shot = hostileShots[i];
    const nextX = shot.x + shot.vx * dt;
    const nextY = shot.y + shot.vy * dt;
    const nextZ = shot.z + shot.vz * dt;
    if (segmentBlocked(shot.x, shot.y, shot.z, nextX, nextY, nextZ)) {
      hostileShots.splice(i, 1);
      continue;
    }
    shot.x = nextX;
    shot.y = nextY;
    shot.z = nextZ;
    shot.life -= dt;
    const dx = player.x - shot.x, dy = player.y - shot.y, dz = player.z - shot.z;
    if (dx * dx + dy * dy + dz * dz < 0.55 * 0.55) {
      hostileShots.splice(i, 1);
      player.health = Math.max(0, player.health - difficulty.shotDamage);
      state.damageFlash = 0.28;
      updateHud();
      if (player.health === 0) endGame();
    } else if (shot.life <= 0 || Math.abs(shot.x) > ARENA || Math.abs(shot.z) > ARENA) {
      hostileShots.splice(i, 1);
    }
  }
  state.damageFlash = Math.max(0, state.damageFlash - dt);
}

function blocked(x, z) {
  for (const cover of COVER_OBSTACLES) {
    if (Math.abs(x - cover.x) < cover.halfX + 0.35 &&
        Math.abs(z - cover.z) < cover.halfZ + 0.35) return true;
  }
  return false;
}

function endGame() {
  state.active = false;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  menuText.textContent = `Final score: ${state.score} · You reached wave ${state.wave}`;
  startBtn.textContent = "TRY AGAIN";
  menu.classList.remove("hidden");
}

function loop(time) {
  if (!state.active || state.paused) return;
  const dt = Math.min((time - state.last) / 1000, 0.035);
  state.last = time;
  update(dt);
  render();
  if (state.active && !state.paused) requestAnimationFrame(loop);
}

function pointerLook(dx, dy) {
  const sensitivity = settings.sensitivity;
  player.yaw += dx * sensitivity;
  player.pitch = Math.max(-1.25, Math.min(1.25, player.pitch - dy * sensitivity));
}

function initialize() {
  loadSettings();
  loadProfiles();
  if (!activeProfile) setProfileMode("login");
  if (!gl) {
    menuText.textContent = "This browser cannot run the 3D version. Try a browser with WebGL enabled.";
    startBtn.disabled = true;
    return;
  }
  try {
    program = makeProgram();
    gl.useProgram(program);
    aPosition = gl.getAttribLocation(program, "aPosition");
    aNormal = gl.getAttribLocation(program, "aNormal");
    uMvp = gl.getUniformLocation(program, "uMvp");
    uModel = gl.getUniformLocation(program, "uModel");
    uNormal = gl.getUniformLocation(program, "uNormal");
    uColor = gl.getUniformLocation(program, "uColor");
    uEye = gl.getUniformLocation(program, "uEye");
    uEmissive = gl.getUniformLocation(program, "uEmissive");
    gl.enableVertexAttribArray(aPosition);
    gl.enableVertexAttribArray(aNormal);
    bufferCube = cubeMesh();
    bufferSphere = sphereMesh(10, 14);
    resize();
    render();
  } catch (error) {
    console.error(error);
    menuText.textContent = "The 3D renderer could not start in this browser.";
    startBtn.disabled = true;
  }
}

window.addEventListener("resize", resize);
window.addEventListener("keydown", event => {
  keys[event.code] = true;
  if (["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(event.code)) event.preventDefault();
  if (event.code === "Escape" && !settingsOverlay.classList.contains("hidden")) closeSettings();
});
window.addEventListener("keyup", event => { keys[event.code] = false; });
window.addEventListener("blur", () => { touch.firing = false; });
document.addEventListener("mousemove", event => {
  if (document.pointerLockElement === canvas) pointerLook(event.movementX, event.movementY);
});
document.addEventListener("pointerlockchange", () => {
  mouseLookFallback = document.pointerLockElement !== canvas && state.active;
  lastPointerX = null;
  lastPointerY = null;
});
canvas.addEventListener("mousemove", event => {
  if (!state.active || !mouseLookFallback || document.pointerLockElement === canvas) return;
  if (lastPointerX !== null && lastPointerY !== null) {
    pointerLook(event.clientX - lastPointerX, event.clientY - lastPointerY);
  }
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
});
canvas.addEventListener("click", () => {
  if (state.active && canvas.requestPointerLock && matchMedia("(pointer: fine)").matches &&
      document.pointerLockElement !== canvas) {
    requestPointerLock();
  }
});
canvas.addEventListener("mousedown", event => {
  if (event.button === 0) shoot();
});
canvas.addEventListener("pointerdown", event => {
  if (event.pointerType === "touch" && !event.target.closest(".touch-zone,.touch-fire")) {
    touch.lookId = event.pointerId;
    touch.lastX = event.clientX;
    touch.lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  }
});
canvas.addEventListener("pointermove", event => {
  if (event.pointerId === touch.lookId) {
    pointerLook(event.clientX - touch.lastX, event.clientY - touch.lastY);
    touch.lastX = event.clientX;
    touch.lastY = event.clientY;
  }
});
canvas.addEventListener("pointerup", event => {
  if (event.pointerId === touch.lookId) touch.lookId = null;
});

touchMove.addEventListener("pointerdown", event => {
  touch.moveId = event.pointerId;
  touchMove.setPointerCapture(event.pointerId);
  updateStick(event);
});
touchMove.addEventListener("pointermove", event => {
  if (event.pointerId === touch.moveId) updateStick(event);
});
function releaseMove(event) {
  if (event.pointerId === touch.moveId) {
    touch.moveId = null; touch.x = 0; touch.y = 0;
    stick.style.transform = "translate(0, 0)";
  }
}
touchMove.addEventListener("pointerup", releaseMove);
touchMove.addEventListener("pointercancel", releaseMove);
function updateStick(event) {
  const rect = touchMove.getBoundingClientRect();
  let x = event.clientX - (rect.left + rect.width / 2);
  let y = event.clientY - (rect.top + rect.height / 2);
  const max = 34, length = Math.hypot(x, y);
  if (length > max) { x = x / length * max; y = y / length * max; }
  touch.x = x / max; touch.y = y / max;
  stick.style.transform = `translate(${x}px, ${y}px)`;
}
touchFire.addEventListener("pointerdown", event => {
  touch.firing = true;
  touchFire.setPointerCapture(event.pointerId);
  shoot();
});
function releaseFire() { touch.firing = false; }
touchFire.addEventListener("pointerup", releaseFire);
touchFire.addEventListener("pointercancel", releaseFire);
settingsOpen.addEventListener("click", openSettings);
settingsClose.addEventListener("click", closeSettings);
settingsOverlay.addEventListener("click", event => {
  if (event.target === settingsOverlay) closeSettings();
});
difficultySelect.addEventListener("change", () => {
  settings.difficulty = difficultySelect.value;
  applyDifficulty();
  saveSettings();
});
qualitySelect.addEventListener("change", () => {
  settings.quality = qualitySelect.value;
  saveSettings();
  if (gl) {
    resize();
    render();
  }
});
sensitivityInput.addEventListener("input", () => {
  settings.sensitivity = Number(sensitivityInput.value);
  sensitivityValue.value = (settings.sensitivity * 1000).toFixed(1);
});
sensitivityInput.addEventListener("change", saveSettings);
loginMode.addEventListener("click", () => setProfileMode("login"));
signupMode.addEventListener("click", () => setProfileMode("signup"));
profileSubmit.addEventListener("click", submitProfile);
profileSignOut.addEventListener("click", signOutProfile);
startBtn.addEventListener("click", start);

initialize();
