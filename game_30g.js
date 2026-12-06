import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { AudioBus } from "./audio.js";
import { makeCraft, setFlames } from "./aircraft.js";
import { DIFFICULTIES, loadPreferences, savePreferences } from "./config.js";
import { TouchControls, isTouchDevice } from "./controls.js";

const MOBILE = isTouchDevice();
const ARENA = 700;
const CRASH_DAMAGE = 100;
const MAX_PARTICLES = 420;
const MAX_MISSILES = 14;
const MAX_DEBRIS = MOBILE ? 180 : 280;
const LOCK_ANGLE = 0.15;
const FIXED_STEP = 1 / 60;
const MULTIPLAYER_ENABLED = false;

// --- Palette synthwave ---
const NEON_CYAN = 0x23e6ff;
const NEON_PINK = 0xff2bd6;
const NEON_ORANGE = 0xff7a3d;
const NEON_YELLOW = 0xffe66d;
const SUN_DIR = new THREE.Vector3(-0.42, 0.22, -0.9).normalize();
const LIGHT_DIR = new THREE.Vector3(-0.48, 0.62, -0.62).normalize();

// --- Modèle de vol arcade : virages très assistés ---
const G0 = 9.81;         // m/s²
const UNIT = 4;          // 1 unité de monde = 4 m
const G_LIMIT = 16;      // enveloppe volontairement généreuse pour tourner fort
const G_NEG = -4;
const G_TOL = 14;        // tolérance du pilote : les virages serrés restent jouables
const G_STRAIN = 3;
const TURN_ASSIST = 3;   // conversion du roulis en taux de virage
const MAX_BANK = 1.38;   // inclinaison maximale (~79°)
const ROLL_RESPONSE = 10;
const PITCH_AUTHORITY = 1.15;
const RUDDER_AUTHORITY = 0.55;

// --- Paramètres des missiles ---
const MISSILE_G_LIMIT = 22;
const MAX_BOLTS = MOBILE ? 110 : 180;

const keys = new Set();
const missiles = [];
const bolts = [];
const enemies = [];
const bursts = [];
const particles = [];
const debris = [];
const mountains = [];
const remotes = new Map();
const axisV = new THREE.Vector3();
const fireLog = [];
const boltLog = [];
const killLog = [];
let mode = "solo", net = null, myPeer = "", hostLabel = "", wasHost = false;
let down = false, kills = 0, deaths = 0, deathBy = "", lastHitBy = "";
let idSeq = 0, fireSeq = 0, boltSeq = 0, killSeq = 0, lastBolt = 0, lastKill = 0;
let tankT = 12, sendT = 0, boardT = 0, netJoined = 0;
let glowTex = null;
let trailT = 0;
let blastLightT = 0;
const preferences = loadPreferences();
let difficultyId = preferences.difficulty;
let difficulty = DIFFICULTIES[difficultyId];
let throttle = 0.68;
let paused = false;
let pausedByOrientation = false;
let allowPortrait = false;
let gameOver = false;
let elapsed = 0;
let accumulator = 0;
let hudT = 0;
let lockSoundT = 0;
let warningT = 0;
let toastT = 0;
let mousePitch = 0;
let mouseRoll = 0;
let mouseActiveT = 0;
let playerVelocity = new THREE.Vector3(0, 0, -42);
let qualityScale = MOBILE ? 1 : Math.min(devicePixelRatio, 1.5);
let fpsTime = 0;
let fpsFrames = 0;

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const forward = new THREE.Vector3();
const camDesired = new THREE.Vector3();
const lookAt = new THREE.Vector3();
const rightVec = new THREE.Vector3();
const gVec = new THREE.Vector3();
const upVec = new THREE.Vector3();
const prevFwd = new THREE.Vector3();
const axis = new THREE.Vector3();
const ZERO = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const lookM = new THREE.Matrix4();
const lookQ = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, "YXZ");

let score = 0;
let wave = 0;
let hp = 100;
let yaw = 0;
let pitch = 0.02;
let yawT = 0;
let pitchT = 0.02;
let roll = 0;
let speed = 42;
let gLoad = 1;
let blood = 1;      // 1 = vision normale, 0 = G-LOC
let strainE = 1;    // endurance de la contraction anti-G
let gloc = 0;       // temps restant d'inconscience
let redout = 0;
let dmgAcc = 0;
let gReady = false;
let cooldown = 0;
let locked = null;
let running = false;
let last = performance.now();
let camKick = 0;
let smokeT = 0;

const canvas = document.querySelector("#view");
const hud = document.querySelector("#hud");
const overlay = document.querySelector("#overlay");
const startBtn = document.querySelector("#start");
const scoreEl = document.querySelector("#score");
const waveEl = document.querySelector("#wave");
const hpEl = document.querySelector("#hp");
const lockEl = document.querySelector("#lock");
const speedEl = document.querySelector("#speed");
const throttleEl = document.querySelector("#throttle");
const enemiesEl = document.querySelector("#enemies");
const difficultyHud = document.querySelector("#difficultyHud");
const targetText = document.querySelector("#targetText");
const toastEl = document.querySelector("#toast");
const soundBtn = document.querySelector("#soundBtn");
const pauseBtn = document.querySelector("#pauseTouch");
const pauseScreen = document.querySelector("#pauseScreen");
const rotateHint = document.querySelector("#rotateHint");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: !MOBILE, powerPreference: "high-performance" });
renderer.setPixelRatio(qualityScale);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = !MOBILE;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070014);
scene.fog = new THREE.FogExp2(0x2a0b45, 0.00125);

// Environnement de reflets coucher de soleil (métal / verre)
if (!MOBILE) {
  const envTex = makeSunsetEnv();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(envTex).texture;
  envTex.dispose();
  pmrem.dispose();
}

const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.1, 3000);
camera.position.set(0, 8, 16);
scene.add(camera);
// léger remplissage depuis le cockpit pour détacher l'avion du fond
const cockpitLight = new THREE.PointLight(0x9fdcff, 55, 160, 2);
camera.add(cockpitLight);

// Ciel synthwave + soleil strié
const sky = makeSkyDome();
scene.add(sky);

const sunDisc = new THREE.Sprite(new THREE.SpriteMaterial({
  map: makeSunTexture(), transparent: true, depthWrite: false, fog: false,
}));
sunDisc.scale.setScalar(380);
sunDisc.renderOrder = 2;
scene.add(sunDisc);

const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: getGlow(), color: NEON_PINK, transparent: true, opacity: 0.18,
  blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
}));
sunGlow.scale.setScalar(1200);
sunGlow.renderOrder = 1;
scene.add(sunGlow);

// Bloom : néons, réacteurs, explosions
const composer = new EffectComposer(renderer);
composer.renderTarget1.samples = MOBILE ? 0 : 4;
composer.renderTarget2.samples = MOBILE ? 0 : 4;
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), MOBILE ? 0.35 : 0.58, 0.38, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Lumières : coucher de soleil chaud + remplissage cyan + ciel magenta
scene.add(new THREE.HemisphereLight(0xff6adf, 0x160028, 0.7));
const sun = new THREE.DirectionalLight(0xff8a5c, 2);
sun.position.copy(LIGHT_DIR).multiplyScalar(700);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -320;
sun.shadow.camera.right = 320;
sun.shadow.camera.top = 320;
sun.shadow.camera.bottom = -320;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 1200;
sun.shadow.normalBias = 0.05;
sun.shadow.camera.updateProjectionMatrix();
scene.add(sun.target);
scene.add(sun);
const fill = new THREE.DirectionalLight(NEON_CYAN, 1.15);
fill.position.set(360, 200, 460);
scene.add(fill);
const rim = new THREE.DirectionalLight(NEON_PINK, 0.65);
rim.position.set(-160, 120, 520);
scene.add(rim);

// Sol sombre réfléchissant + grille néon
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(ARENA + 240, 96),
  new THREE.MeshStandardMaterial({
    color: 0x150726, roughness: 0.46, metalness: 0.65, envMapIntensity: 0.7,
  })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const grid = new THREE.GridHelper(ARENA * 2, 70, NEON_PINK, 0x1fb6d8);
grid.position.y = 0.06;
grid.material.transparent = true;
grid.material.opacity = 0.85;
grid.material.depthWrite = false;
scene.add(grid);
buildTerrain();

const stars = new THREE.Points(
  new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.BufferAttribute(randomStars(900), 3)
  ),
  new THREE.PointsMaterial({ color: 0xc9b8ff, size: 2, sizeAttenuation: false, fog: false })
);
scene.add(stars);

const player = makeCraft("player", 0x3a4a7e, 0x121d40, NEON_CYAN);
player.position.set(0, 40, 0);
scene.add(player);

const audio = new AudioBus();
audio.setMuted(preferences.muted);
const touch = new TouchControls({ onFire: fireMissile, onPause: togglePause });

// Éclat lumineux partagé par les explosions
const blastLight = new THREE.PointLight(0xff5adf, 0, 240, 2);
scene.add(blastLight);

// --- HUD des G (créé dynamiquement, aucun changement HTML nécessaire) ---
const vig = overlayDiv(4);
const redDiv = overlayDiv(3);
const gHud = document.createElement("div");
gHud.id = "gHud";
gHud.style.cssText =
  "position:fixed;left:24px;bottom:24px;width:212px;padding:12px 14px;pointer-events:none;z-index:9;display:none;" +
  "font:600 12px/1.5 'Share Tech Mono',ui-monospace,monospace;color:#bfefff;" +
  "background:linear-gradient(160deg,rgba(20,3,42,.84),rgba(8,0,22,.55));" +
  "border:1px solid rgba(35,230,255,.32);border-left:2px solid #23e6ff;" +
  "box-shadow:0 0 22px rgba(35,230,255,.18),inset 0 0 22px rgba(122,60,255,.1);" +
  "backdrop-filter:blur(3px);text-shadow:0 0 8px rgba(35,230,255,.4)";
gHud.innerHTML = `
  <div id="g-val" style="font-size:34px;line-height:1.1;color:#23e6ff;text-shadow:0 0 16px #23e6ff">1.0 G</div>
  <div id="g-state" style="height:18px;color:#ffe66d"></div>
  <div>VISION</div><div style="height:6px;background:rgba(35,230,255,.14)"><div id="g-blood" style="height:100%;width:100%;background:linear-gradient(90deg,#23e6ff,#7dffd4);box-shadow:0 0 8px #23e6ff"></div></div>
  <div style="margin-top:6px">CONTRACTION [E]</div><div style="height:6px;background:rgba(255,43,214,.12)"><div id="g-strain" style="height:100%;width:100%;background:linear-gradient(90deg,#ff2bd6,#7a3cff);box-shadow:0 0 8px #ff2bd6"></div></div>`;
document.body.appendChild(gHud);
const gValEl = gHud.querySelector("#g-val");
const gStateEl = gHud.querySelector("#g-state");
const gBloodEl = gHud.querySelector("#g-blood");
const gStrainEl = gHud.querySelector("#g-strain");

function overlayDiv(z) {
  const el = document.createElement("div");
  el.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:${z}`;
  document.body.appendChild(el);
  return el;
}

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(qualityScale);
  renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(qualityScale);
  composer.setSize(innerWidth, innerHeight);
  syncOrientation();
}
addEventListener("resize", resize);
window.visualViewport?.addEventListener("resize", resize);
addEventListener("orientationchange", syncOrientation);
screen.orientation?.addEventListener?.("change", syncOrientation);

// Sur téléphone, le jeu se joue en paysage : on verrouille l'orientation si possible
// et on affiche un écran de rotation tant que l'appareil est en portrait.
function syncOrientation() {
  const blocked = touch.touch && running && !gameOver && !allowPortrait && innerHeight > innerWidth;
  rotateHint.hidden = !blocked;
  document.body.classList.toggle("portrait-blocked", blocked);
  if (blocked && !paused) {
    paused = true;
    pausedByOrientation = true;
    pauseScreen.hidden = true;
    pauseBtn.hidden = true;
    touch.setActive(false);
    keys.clear();
    audio.setEngine({ active: false });
  } else if (!blocked && paused && pausedByOrientation) {
    paused = false;
    pausedByOrientation = false;
    pauseScreen.hidden = true;
    pauseBtn.hidden = false;
    touch.setActive(true);
    last = performance.now();
    accumulator = 0;
  }
}

async function enterMobileLandscape() {
  if (!touch.touch) return;
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
    }
  } catch {
    // iOS et certains navigateurs refusent le plein écran : l'écran de rotation suffit.
  }
  try {
    await screen.orientation?.lock?.("landscape");
  } catch {
    // Le verrouillage d'orientation n'est pas disponible partout.
  }
  syncOrientation();
}

addEventListener("keydown", (event) => {
  if (["Space", "ArrowUp", "ArrowDown"].includes(event.code) && running) event.preventDefault();
  if (event.code === "KeyP" && !event.repeat) togglePause();
  if (event.code === "KeyM" && !event.repeat) toggleSound();
  keys.add(event.code);
  if (event.code === "Escape") document.exitPointerLock();
});
addEventListener("keyup", (event) => keys.delete(event.code));
addEventListener("blur", () => {
  keys.clear();
  if (running && !paused) togglePause();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && running && !paused) togglePause();
});

canvas.addEventListener("click", () => {
  if (!running || paused || touch.touch) return;
  if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
  else fireMissile();
});
canvas.addEventListener("contextmenu", (event) => event.preventDefault());

document.addEventListener("mousemove", (event) => {
  if (document.pointerLockElement !== canvas || gloc > 0 || paused) return;
  mouseRoll = clamp(mouseRoll + event.movementX * 0.018, -1, 1);
  mousePitch = clamp(mousePitch - event.movementY * 0.014, -1, 1);
  mouseActiveT = 0.22;
});

for (const button of document.querySelectorAll("[data-difficulty]")) {
  button.setAttribute("aria-pressed", String(button.dataset.difficulty === difficultyId));
  button.addEventListener("click", () => {
    difficultyId = button.dataset.difficulty;
    difficulty = DIFFICULTIES[difficultyId];
    preferences.difficulty = difficultyId;
    savePreferences(preferences);
    for (const other of document.querySelectorAll("[data-difficulty]")) {
      other.setAttribute("aria-pressed", String(other === button));
    }
    updateRecord();
    audio.unlock().then(() => audio.ui());
  });
}
soundBtn.addEventListener("click", async () => { await audio.unlock(); toggleSound(); });
startBtn.addEventListener("click", startGame);
document.querySelector("#portraitOk").addEventListener("click", () => {
  allowPortrait = true;
  syncOrientation();
});
document.querySelector("#resume").addEventListener("click", togglePause);
document.querySelector("#restart").addEventListener("click", () => location.reload());
document.querySelector("#menu").addEventListener("click", () => location.reload());
updateSoundButton();
updateRecord();
document.body.dataset.ready = "true";
requestAnimationFrame(frame);

async function startGame() {
  if (gameOver) { location.reload(); return; }
  await audio.unlock();
  audio.ui();
  clearCombat();
  wave = 0;
  elapsed = 0;
  accumulator = 0;
  paused = false;
  allowPortrait = false;
  running = true;
  overlay.hidden = true;
  pauseScreen.hidden = true;
  hud.hidden = false;
  pauseBtn.hidden = false;
  lockEl.hidden = false;
  touch.setActive(true);
  difficultyHud.textContent = `${difficulty.label} // F-16C`;
  spawnWave();
  last = performance.now();
  if (touch.touch) {
    enterMobileLandscape();
    syncOrientation();
  } else {
    canvas.requestPointerLock?.();
  }
}

function togglePause() {
  if (!running || gameOver) return;
  paused = !paused;
  pausedByOrientation = false;
  pauseScreen.hidden = !paused;
  touch.setActive(!paused);
  pauseBtn.hidden = paused;
  keys.clear();
  if (paused) {
    document.exitPointerLock?.();
    audio.setEngine({ active: false });
  } else {
    last = performance.now();
    accumulator = 0;
    if (!touch.touch) canvas.requestPointerLock?.();
  }
  audio.ui();
}

async function toggleSound() {
  preferences.muted = audio.toggleMuted();
  savePreferences(preferences);
  updateSoundButton();
}
function updateSoundButton() {
  soundBtn.textContent = preferences.muted ? "×" : "♪";
  soundBtn.setAttribute("aria-label", preferences.muted ? "Activer le son" : "Couper le son");
}
function updateRecord() {
  document.querySelector("#record").textContent = `Record ${Math.round(preferences.best[difficultyId] || 0).toLocaleString("fr-FR")}`;
}
function showToast(text, duration = 2) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  toastT = duration;
}
function clearCombat() {
  for (const list of [enemies, missiles, bolts]) {
    for (const object of list) {
      scene.remove(object);
      if (list === enemies) releaseCraft(object);
    }
    list.length = 0;
  }
  locked = null;
}

function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  if (running && !paused && (hp > 0 || net)) {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED_STEP && steps < 5) {
      update(FIXED_STEP);
      accumulator -= FIXED_STEP;
      steps++;
    }
    if (steps === 5) accumulator = 0;
  } else if (!running) updateEffects(dt);
  if (toastT > 0) {
    toastT -= dt;
    if (toastT <= 0) toastEl.classList.remove("show");
  }
  updateSky();
  audio.update({ running: running && !paused, danger: clamp(1 - hp / 100, 0, 1) });
  adaptQuality(dt);
  composer.render();
  requestAnimationFrame(frame);
}

function adaptQuality(dt) {
  fpsTime += dt;
  fpsFrames++;
  if (fpsTime < 4) return;
  const fps = fpsFrames / fpsTime;
  if (fps < 42 && qualityScale > 0.7) {
    qualityScale = Math.max(0.7, qualityScale * 0.82);
    bloom.enabled = qualityScale > 0.75;
    resize();
  }
  fpsTime = fpsFrames = 0;
}

// Soleil et ciel "à l'infini" : ils suivent la caméra.
function updateSky() {
  sky.position.copy(camera.position);
  sunDisc.position.copy(camera.position).addScaledVector(SUN_DIR, 1250);
  sunGlow.position.copy(sunDisc.position);
  sun.position.copy(player.position).addScaledVector(LIGHT_DIR, 700);
  sun.target.position.copy(player.position);
  sun.target.updateMatrixWorld();
}

function update(dt) {
  elapsed += dt;
  cooldown = Math.max(0, cooldown - dt);
  lockSoundT -= dt;
  warningT -= dt;
  netTick(dt);
  if (!down) {
    flyPlayer(dt);
    updatePhysio(dt);
  }
  updateMissiles(dt);
  updateEnemies(dt);
  collideEnemies();
  updateBolts(dt);
  updateEffects(dt);
  updateLock();
  updateCamera(dt);
  stars.position.copy(player.position);
  damageSmoke(dt);
  hudT -= dt;
  if (hudT <= 0) {
    hudT = MOBILE ? 1 / 12 : 1 / 20;
    updateRadar();
    updateFlightHud();
  }
  updateGfx();
  lockEl.classList.toggle("on", locked !== null);
  targetText.textContent = locked ? `VERROUILLÉ // ${locked.userData.kind === "tank" ? "CHAR" : "MIG-29"}` : "";
  if (locked && lockSoundT <= 0) { audio.lock(); lockSoundT = 0.75; }
}

function flyPlayer(dt) {
  const out = gloc > 0;
  if (touch.active) throttle = touch.throttle;
  if (!out) {
    if (keys.has("KeyW") || keys.has("KeyZ")) throttle += 0.48 * dt;
    if (keys.has("KeyS")) throttle -= 0.58 * dt;
  }
  throttle = clamp(throttle, 0.12, 1);
  const boosting = !out && throttle > 0.45 && (touch.boost || keys.has("ShiftLeft") || keys.has("ShiftRight"));
  const boost = boosting ? 1.55 : 1;
  const inducedDrag = 1 - clamp((Math.abs(gLoad) - 1) * 0.012, 0, 0.18);
  const targetSpeed = 59 * throttle * boost * inducedDrag;
  speed = damp(speed, targetSpeed, boosting ? 1.5 : 0.85, dt);
  speed = clamp(speed, 17, 76);

  mouseActiveT -= dt;
  if (mouseActiveT <= 0) {
    mousePitch = damp(mousePitch, 0, 11, dt);
    mouseRoll = damp(mouseRoll, 0, 11, dt);
  }
  const keyPitch = (keys.has("Space") || keys.has("ArrowUp") ? 1 : 0) -
    (keys.has("KeyC") || keys.has("ControlLeft") || keys.has("ArrowDown") ? 1 : 0);
  const pitchInput = out ? 0 : clamp(mousePitch + touch.pitch + keyPitch, -1, 1);
  const rollInput = out ? 0 : clamp(mouseRoll + touch.roll, -1, 1);
  const rudder = out ? 0 : clamp(-touch.yaw + (keys.has("KeyA") || keys.has("KeyQ") ? 1 : 0) -
    (keys.has("KeyD") ? 1 : 0), -1, 1);

  const V = Math.max(speed, 12) * UNIT;
  const wMax = (Math.sqrt(G_LIMIT * G_LIMIT - 1) * G0) / V;
  const wDown = ((1 - G_NEG) * G0) / V;
  const bankTarget = -rollInput * MAX_BANK;
  roll = damp(roll, bankTarget, ROLL_RESPONSE, dt);
  // Le roulis suffit à faire virer l'avion, sans avoir à coordonner parfaitement les commandes.
  let wy = out ? 0 : Math.tan(roll) * G0 / V * TURN_ASSIST + rudder * wMax * RUDDER_AUTHORITY;
  let wp = out ? -0.08 : pitchInput * wMax * PITCH_AUTHORITY;
  wp = clamp(wp, -wDown, wMax);
  const magnitude = Math.hypot(wy, wp);
  if (magnitude > wMax) { wy *= wMax / magnitude; wp *= wMax / magnitude; }
  yaw += wy * dt;
  pitch = clamp(pitch + wp * dt, -1.15, 1.15);
  yawT = yaw;
  pitchT = pitch;
  euler.set(pitch, yaw, roll);
  player.quaternion.setFromEuler(euler);

  forward.set(0, 0, -1).applyQuaternion(player.quaternion);
  tmp.copy(forward).multiplyScalar(speed);
  playerVelocity.lerp(tmp, 1 - Math.exp(-4.2 * dt));
  player.position.addScaledVector(playerVelocity, dt);
  player.position.x = clamp(player.position.x, -ARENA + 8, ARENA - 8);
  player.position.z = clamp(player.position.z, -ARENA + 8, ARENA - 8);
  if (player.position.y > 155) { player.position.y = 155; playerVelocity.y = Math.min(0, playerVelocity.y); }
  if (hitTerrain(player.position, 1.6)) hurt(CRASH_DAMAGE);

  if (!gReady) { prevFwd.copy(forward); gReady = true; }
  gVec.copy(forward).sub(prevFwd).multiplyScalar(V / dt);
  prevFwd.copy(forward);
  gVec.y += G0;
  upVec.set(0, 1, 0).applyQuaternion(player.quaternion);
  const raw = gVec.dot(upVec) / G0;
  gLoad = damp(gLoad, raw, 12, dt);

  setFlames(player, clamp(throttle * boost, 0.3, 1.6));
  audio.setEngine({ speed: speed / 76, throttle, boost: boosting, active: true });
  if ((hp < 30 || speed < 20) && warningT <= 0) { audio.warning(); warningT = 1; }
  if (boosting && speed > 50) {
    trailT -= dt;
    if (trailT <= 0) {
      trailT = MOBILE ? 0.06 : 0.035;
      tmp.set(rand(-0.22, 0.22), rand(-0.15, 0.15), 2.1).applyQuaternion(player.quaternion).add(player.position);
      spawnParticle(tmp, ZERO, NEON_CYAN, 0.5, 0.8, 0.34, 0, true, 0.55);
    }
  }
}

function updateFlightHud() {
  speedEl.textContent = `Vitesse ${Math.round(speed * UNIT * 3.6)} km/h`;
  throttleEl.textContent = `Gaz ${Math.round(throttle * 100)}%`;
  enemiesEl.textContent = `Hostiles ${enemies.filter((e) => e.userData.kind === "plane").length}`;
}

function updatePhysio(dt) {
  const straining = (keys.has("KeyE") || touch.strain) && strainE > 0.02 && gloc <= 0;
  strainE = clamp(strainE + (straining ? -0.22 : 0.12) * dt, 0, 1);
  const tol = G_TOL + (straining ? G_STRAIN : 0);

  if (gloc > 0) {
    gloc -= dt;
    blood = 0.1;
    if (gloc <= 0) blood = 0.5;
  } else {
    if (gLoad > tol) blood -= (gLoad - tol) * 0.12 * dt;
    else blood += 0.4 * dt;
    blood = clamp(blood, 0, 1);
    if (blood <= 0.12) {
      gloc = 1.8;
      audio.blip(60, 0.4);
    }
  }

  redout = damp(redout, clamp((-0.5 - gLoad) / 2.5, 0, 1), 3, dt);
  if (redout > 0.7) {
    dmgAcc += 4 * dt;
    if (dmgAcc >= 4) {
      dmgAcc = 0;
      hurt(3);
    }
  }
}

function updateGfx() {
  gHud.style.display = hud.hidden ? "none" : "block";
  const vis = clamp((0.8 - blood) / 0.6, 0, 1);
  if (gloc > 0) {
    vig.style.background = "#000";
  } else {
    const r = 100 - vis * 95;
    vig.style.background = `radial-gradient(circle at 50% 50%, transparent ${r}%, rgba(0,0,0,${Math.min(1, vis * 1.15)}) ${r + 30}%)`;
  }
  redDiv.style.background = `rgba(190,10,10,${redout * 0.75})`;

  gValEl.textContent = `${gLoad.toFixed(1)} G`;
  gValEl.style.color = gLoad > 14 ? "#ff2bd6" : gLoad > 11 ? "#ffe66d" : gLoad < -2 ? "#ff7aa8" : "#23e6ff";
  gStateEl.textContent = gloc > 0 ? "G-LOC" : gLoad < -3 ? "G NÉGATIFS" : vis > 0.2 ? "VISION RÉDUITE" : "";
  gBloodEl.style.width = `${blood * 100}%`;
  gStrainEl.style.width = `${strainE * 100}%`;
}

function fireMissile() {
  if (!running || paused || down || gloc > 0 || cooldown > 0 || missiles.length >= MAX_MISSILES) return;
  cooldown = difficulty.missileCooldown;
  const missile = makeMissile();
  forward.set(0, 0, -1).applyQuaternion(player.quaternion);
  missile.position.copy(player.position).addScaledVector(forward, 2.2);
  missile.userData.speed = 90 + speed * 0.7;
  missile.userData.velocity.copy(forward).multiplyScalar(missile.userData.speed);
  missile.userData.target = locked;
  missile.userData.life = 6;
  scene.add(missile);
  missiles.push(missile);
  if (net) {
    const v = missile.userData.velocity;
    const p = missile.position;
    fireLog.push([++fireSeq, r1(p.x), r1(p.y), r1(p.z), r1(v.x), r1(v.y), r1(v.z), locked ? (locked.userData.remote ? locked.userData.peer : locked.userData.id) : 0]);
    if (fireLog.length > 4) fireLog.shift();
  }
  audio.launch();
}

function updateMissiles(dt) {
  for (let i = missiles.length - 1; i >= 0; i--) {
    const missile = missiles[i];
    const data = missile.userData;
    const target = data.target;

    const mSpeed = data.speed;
    const V_ms = mSpeed * UNIT;

    if (target && target.parent) {
      const curDir = tmp2.copy(data.velocity).normalize();
      const targetDir = tmp.copy(target.position);
      if (target.userData.velocity) {
        const intercept = Math.min(1.2, targetDir.distanceTo(missile.position) / mSpeed);
        targetDir.addScaledVector(target.userData.velocity, intercept * 0.72);
      }
      targetDir.sub(missile.position);

      if (targetDir.lengthSq() > 0.001) {
        targetDir.normalize();
        const angle = curDir.angleTo(targetDir);

        if (angle > 0.0001) {
          const maxTurnRate = (MISSILE_G_LIMIT * G0) / V_ms;
          const step = Math.min(angle, maxTurnRate * dt);

          axis.crossVectors(curDir, targetDir).normalize();
          if (axis.lengthSq() < 0.001) axis.set(0, 1, 0);

          curDir.applyAxisAngle(axis, step);
          data.velocity.copy(curDir).multiplyScalar(mSpeed);
        }
      }
    }

    const oldX = missile.position.x, oldY = missile.position.y, oldZ = missile.position.z;
    missile.position.addScaledVector(data.velocity, dt);
    missile.quaternion.setFromUnitVectors(
      tmp2.set(0, 1, 0),
      tmp.copy(data.velocity).normalize()
    );
    data.life -= dt;
    data.trail = (data.trail || 0) - dt;
    if (data.trail <= 0) {
      data.trail = 0.03;
      spawnParticle(missile.position, ZERO, 0xaef6ff, 0.9, -0.3, 0.35, 0, true, 0.95);
      spawnParticle(missile.position, UP, 0x6a2cff, 0.7, 1.8, 0.9, 0, false, 0.32);
    }

    const hit = missile.userData.remote && !isHost() ? null : enemies.find((enemy) =>
      segmentPointDistanceSq(oldX, oldY, oldZ, missile.position.x, missile.position.y, missile.position.z, enemy.position) < 5.76
    );
    const dead = data.life <= 0 || hitTerrain(missile.position, 0.4) || hit || netHit(missile);
    if (!dead) continue;
    explode(missile.position, hit ? 1.6 : 0.8);
    if (hit && !hit.userData.ghost) destroyEnemy(hit, true, missile.userData.remote ? missile.userData.owner : "me");
    scene.remove(missile);
    missiles.splice(i, 1);
  }
}

function updateEnemies(dt) {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const enemy = enemies[i];
    const data = enemy.userData;
    if (data.ghost) {
      ghostStep(enemy, dt);
      continue;
    }
    if (data.kind === "tank") {
      updateTank(enemy, dt);
      continue;
    }
    data.fire -= dt;
    const boostK = steer(enemy, tmp, dt);
    const cruise = Math.min(difficulty.maxSpeed, difficulty.speed + wave * difficulty.speedPerWave);
    data.velocity.lerp(tmp.multiplyScalar(cruise * boostK), 1 - Math.exp(-difficulty.agility * dt));
    enemy.position.addScaledVector(data.velocity, dt);
    enemy.position.y = clamp(enemy.position.y, 8, 110);
    if (hitTerrain(enemy.position, 1.5)) {
      explode(enemy.position, 2);
      destroyEnemy(enemy, false);
      continue;
    }
    if (data.velocity.lengthSq() > 0.01) {
      // le nez de l'avion est sur -Z
      lookM.lookAt(ZERO, data.velocity, UP);
      lookQ.setFromRotationMatrix(lookM);
      enemy.quaternion.slerp(lookQ, 1 - Math.exp(-5 * dt));
    }

    const dist = enemy.position.distanceTo(player.position);
    if (!down && dist < 3.2) {
      hurt(difficultyId === "easy" ? 12 : difficultyId === "hardcore" ? 28 : 18);
      explode(enemy.position, 1.8);
      destroyEnemy(enemy);
      continue;
    }
    tmp2.set(0, 0, -1).applyQuaternion(enemy.quaternion);
    axisV.copy(player.position).sub(enemy.position).normalize();
    const inGunCone = tmp2.dot(axisV) > (difficultyId === "easy" ? 0.9 : 0.82);
    if (data.fire <= 0 && dist < 145 && inGunCone && elapsed > difficulty.grace) {
      data.fire = difficulty.fireInterval + Math.random() * difficulty.fireJitter;
      shootBolt(enemy);
    }
  }
  if (canSpawn()) {
    tankT -= dt;
    if (tankT <= 0 && tankCount() < difficulty.maxTanks) {
      spawnTank();
      tankT = tankCount() < difficulty.maxTanks ? 0.4 : 12;
    }
  }
  if (canSpawn() && mode !== "pvp" && (hp > 0 || net) && !enemies.some((e) => e.userData.kind === "plane")) {
    heal(difficulty.waveHeal);
    spawnWave();
  }
}

function shootBolt(enemy) {
  if (bolts.length >= MAX_BOLTS) return;
  const bolt = new THREE.Mesh(boltGeo, boltMat);
  bolt.position.copy(enemy.position);
  const target = nearestPlayerPos(enemy.position);
  const distance = enemy.position.distanceTo(target);
  tmp.copy(target);
  if (enemy.userData.kind === "plane" && target === player.position) {
    tmp.addScaledVector(playerVelocity, distance / difficulty.bulletSpeed * difficulty.lead);
  }
  axisV.set(rand(-1, 1), rand(-0.65, 0.65), rand(-1, 1));
  tmp.addScaledVector(axisV, distance * difficulty.aimError);
  tmp.sub(bolt.position).normalize().multiplyScalar(difficulty.bulletSpeed);
  bolt.userData.velocity = tmp.clone();
  bolt.userData.damage = difficulty.bulletDamage;
  if (net) {
    boltLog.push([++boltSeq, r1(bolt.position.x), r1(bolt.position.y), r1(bolt.position.z), r1(tmp.x), r1(tmp.y), r1(tmp.z)]);
    if (boltLog.length > 6) boltLog.shift();
  }
  bolt.userData.life = 3.5;
  scene.add(bolt);
  bolts.push(bolt);
  if (distance < 150 && Math.random() < 0.4) audio.shot();
}

function updateBolts(dt) {
  for (let i = bolts.length - 1; i >= 0; i--) {
    const bolt = bolts[i];
    const oldX = bolt.position.x, oldY = bolt.position.y, oldZ = bolt.position.z;
    bolt.position.addScaledVector(bolt.userData.velocity, dt);
    bolt.userData.life -= dt;
    if (hitTerrain(bolt.position, 0.3)) {
      spawnParticle(bolt.position, UP, NEON_PINK, 0.5, 1, 0.25, 0, true, 0.8);
      scene.remove(bolt);
      bolts.splice(i, 1);
      continue;
    }
    if (!down && segmentPointDistanceSq(oldX, oldY, oldZ, bolt.position.x, bolt.position.y, bolt.position.z, player.position) < 2.89) {
      hurt(bolt.userData.damage || difficulty.bulletDamage);
      explode(bolt.position, 0.6);
      scene.remove(bolt);
      bolts.splice(i, 1);
      continue;
    }
    if (bolt.userData.life <= 0) {
      scene.remove(bolt);
      bolts.splice(i, 1);
    }
  }
}

function updateBursts(dt) {
  for (let i = bursts.length - 1; i >= 0; i--) {
    const burst = bursts[i];
    burst.userData.life -= dt;
    const k = burst.userData.life / burst.userData.max;
    burst.scale.setScalar((0.4 + (1 - k) * 4) * burst.userData.size);
    burst.material.opacity = Math.max(0, k);
    if (burst.userData.life <= 0) {
      scene.remove(burst);
      burst.geometry.dispose();
      burst.material.dispose();
      bursts.splice(i, 1);
    }
  }
}

function updateLock() {
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  let best = null;
  let bestAngle = LOCK_ANGLE;
  for (const enemy of lockables()) {
    tmp.copy(enemy.position).sub(camera.position).normalize();
    const angle = forward.angleTo(tmp);
    if (angle < bestAngle) {
      best = enemy;
      bestAngle = angle;
    }
  }
  locked = best;
  for (const enemy of lockables()) {
    const base = enemy.userData.baseEmissive ?? 0x26001c;
    enemy.children[0].material.emissive.setHex(enemy === locked ? NEON_YELLOW : base);
  }
}

function updateCamera(dt) {
  const back = tmp.set(0, 2.4, 8).applyQuaternion(player.quaternion);
  camDesired.copy(player.position).add(back);
  camera.position.lerp(camDesired, 1 - Math.exp(-8 * dt));
  // tremblements à fort facteur de charge (plafonnés)
  const shake = Math.min(0.4, Math.max(0, Math.abs(gLoad) - 9) * 0.03) + camKick;
  camKick *= Math.exp(-5 * dt);
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
  }
  lookAt.copy(player.position).add(forward.set(0, 0.4, -12).applyQuaternion(player.quaternion));
  camera.lookAt(lookAt);
  const baseFov = camera.aspect < 0.8 ? 76 : 68;
  const fov = damp(camera.fov, baseFov + (speed - 30) * 0.25, 3, dt);
  if (Math.abs(fov - camera.fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

function spawnWave() {
  wave += 1;
  const count = mode === "pvp" ? 0 : Math.min(
    difficulty.basePlanes + (wave - 1) * difficulty.planesPerWave,
    difficulty.maxPlanes
  );
  for (let i = 0; i < count; i++) enemies.push(spawnEnemy());
  while (tankCount() < difficulty.maxTanks) spawnTank();
  waveEl.textContent = `Vague ${wave}`;
  showToast(`VAGUE ${wave} // ${difficulty.label.toUpperCase()}`);
  audio.wave();
}

function spawnEnemy() {
  const enemy = makeCraft("enemy", 0x3a1030, 0x26001c, NEON_PINK);
  enemy.scale.multiplyScalar(0.9);
  let tries = 0;
  do {
    const ang = (idSeq * 2.39996) % (Math.PI * 2) + rand(-0.25, 0.25);
    const far = difficultyId === "hardcore" ? rand(110, 230) : rand(150, 280);
    enemy.position.set(
      clamp(player.position.x + Math.cos(ang) * far, -ARENA + 20, ARENA - 20),
      rand(25, 85),
      clamp(player.position.z + Math.sin(ang) * far, -ARENA + 20, ARENA - 20)
    );
  } while (hitTerrain(enemy.position, 10) && ++tries < 8);
  enemy.userData.velocity = tmp.copy(player.position).sub(enemy.position).normalize()
    .multiplyScalar(difficulty.speed).clone();
  enemy.userData.goal = new THREE.Vector3();
  enemy.userData.fire = difficulty.fireInterval + Math.random() * difficulty.fireJitter;
  enemy.userData.id = ++idSeq;
  enemy.userData.kind = "plane";
  enemy.userData.dodge = Math.random() < 0.5 ? 1 : -1;
  enemy.userData.reaction = difficulty.reaction * rand(0.75, 1.35);
  enemy.userData.role = enemy.userData.id % 3;
  enemy.userData.decision = 0;
  enemy.userData.evade = 0;
  pickGoal(enemy.userData.goal);
  setFlames(enemy, 0.8);
  scene.add(enemy);
  return enemy;
}

function releaseCraft(craft) {
  const materials = new Set();
  craft.traverse((object) => {
    if (object.material) materials.add(object.material);
    if (object.geometry && !craft.userData.sharedGeometry) object.geometry.dispose();
  });
  for (const material of materials) material.dispose(); // les géométries d'avions restent partagées
}

function destroyEnemy(enemy, scored = true, killer = "me") {
  const index = enemies.indexOf(enemy);
  if (index < 0) return;
  enemies.splice(index, 1);
  scene.remove(enemy);
  releaseCraft(enemy);
  spawnDebris(enemy.position, 10, NEON_PINK);
  if (locked === enemy) locked = null;
  for (const missile of missiles) {
    if (missile.userData.target === enemy) missile.userData.target = null;
  }
  if (scored && !enemy.userData.ghost) {
    const tank = enemy.userData.kind === "tank";
    if (killer === "me") creditKill(tank);
    if (net) {
      killLog.push([++killSeq, tank ? 1 : 0, killer === "me" ? myPeer : killer]);
      if (killLog.length > 4) killLog.shift();
    }
  }
}

function hurt(amount) {
  hp = Math.max(0, hp - amount);
  hpEl.textContent = `Coque ${hp}`;
  audio.blip(90, 0.1);
  camKick = Math.min(1.2, Math.max(camKick, amount * 0.04));
  if (hp > 0) return;
  explode(player.position, 3);
  spawnDebris(player.position, 14, NEON_CYAN);
  player.visible = false;
  if (net) {
    down = true;
    deaths++;
    deathBy = lastHitBy;
    hpEl.textContent = "Coque 0 · réapparition…";
    setTimeout(respawn, 3500);
    return;
  }
  running = false;
  gameOver = true;
  pausedByOrientation = false;
  syncOrientation();
  document.exitPointerLock?.();
  overlay.hidden = false;
  hud.hidden = true;
  pauseBtn.hidden = true;
  lockEl.hidden = true;
  targetText.textContent = "";
  touch.setActive(false);
  audio.setEngine({ active: false });
  gHud.style.display = "none";
  radar.style.display = "none";
  vig.style.background = "none";
  redDiv.style.background = "none";
  overlay.querySelector("h1").textContent = "Appareil détruit";
  const result = document.querySelector("#result");
  result.hidden = false;
  result.textContent = `${difficulty.label} · Score ${Math.round(score).toLocaleString("fr-FR")} · vague ${wave}.`;
  overlay.querySelector(".desktop-help").hidden = true;
  overlay.querySelector(".mobile-help").hidden = true;
  startBtn.textContent = "Rejouer";
  preferences.best[difficultyId] = Math.max(preferences.best[difficultyId] || 0, Math.round(score));
  savePreferences(preferences);
  updateRecord();
}

const pv = new THREE.Vector3();
const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
const boltGeo = new THREE.SphereGeometry(0.24, 6, 4);
const boltMat = new THREE.MeshBasicMaterial({ color: 0xff4fe0 });
const missileGeo = new THREE.CylinderGeometry(0.08, 0.12, 1.1, 6);
const missileMat = new THREE.MeshStandardMaterial({
  color: 0xd8fbff, emissive: NEON_CYAN, emissiveIntensity: 2.4,
  roughness: 0.2, metalness: 0.6,
});

const radar = document.createElement("canvas");
radar.id = "radar";
radar.width = radar.height = 140;
radar.style.cssText =
  "position:fixed;right:24px;bottom:24px;z-index:9;pointer-events:none;border-radius:50%;display:none;" +
  "background:radial-gradient(circle,rgba(25,3,48,.78),rgba(5,0,16,.9));" +
  "border:1px solid rgba(35,230,255,.55);" +
  "box-shadow:0 0 20px rgba(35,230,255,.28),inset 0 0 26px rgba(255,43,214,.15)";
document.body.appendChild(radar);
const rctx = radar.getContext("2d");

function updateRadar() {
  radar.style.display = hud.hidden ? "none" : "block";
  rctx.clearRect(0, 0, 140, 140);
  rctx.strokeStyle = "rgba(35,230,255,.5)";
  rctx.shadowColor = "#23e6ff";
  rctx.shadowBlur = 4;
  rctx.beginPath();
  rctx.arc(70, 70, 62, 0, Math.PI * 2);
  rctx.moveTo(108, 70);
  rctx.arc(70, 70, 38, 0, Math.PI * 2);
  rctx.moveTo(70, 8);
  rctx.lineTo(70, 132);
  rctx.moveTo(8, 70);
  rctx.lineTo(132, 70);
  rctx.stroke();
  rctx.shadowBlur = 0;
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  for (const e of enemies) {
    const dx = e.position.x - player.position.x;
    const dz = e.position.z - player.position.z;
    let fx = ((-dx * sy - dz * cy) / 450) * 62;
    let rx = ((dx * cy - dz * sy) / 450) * 62;
    const m = Math.hypot(fx, rx);
    if (m > 60) {
      fx *= 60 / m;
      rx *= 60 / m;
    }
    rctx.shadowColor = e === locked ? "#ffe66d" : "#ff2bd6";
    rctx.shadowBlur = 7;
    rctx.fillStyle = e === locked ? "#ffe66d" : "#ff2bd6";
    rctx.fillRect(70 + rx - 2, 70 - fx - 2, 4, 4);
  }
  rctx.shadowColor = "#23e6ff";
  rctx.shadowBlur = 8;
  rctx.fillStyle = "#23e6ff";
  rctx.beginPath();
  rctx.moveTo(70, 63);
  rctx.lineTo(65, 75);
  rctx.lineTo(75, 75);
  rctx.fill();
  rctx.shadowBlur = 0;
}

function buildTerrain() {
  const rockMats = [0x190729, 0x220b3a, 0x140420].map((color) =>
    new THREE.MeshStandardMaterial({
      color, emissive: 0x0d001c, emissiveIntensity: 0.55,
      roughness: 0.62, metalness: 0.35, envMapIntensity: 0.55, flatShading: true,
    })
  );
  for (let i = 0; i < 60; i++) {
    let x, z;
    do {
      x = rand(-ARENA * 0.92, ARENA * 0.92);
      z = rand(-ARENA * 0.92, ARENA * 0.92);
    } while (Math.hypot(x, z) < 90);
    const r = rand(18, 55);
    const h = rand(25, 75);
    const mesh = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), rockMats[i % rockMats.length]);
    mesh.position.set(x, h / 2, z);
    mesh.rotation.y = Math.random() * 6;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    mountains.push({ x, z, r, h });
  }
}

// collision sol + montagnes (cônes)
function hitTerrain(p, m) {
  if (p.y < m) return true;
  for (const t of mountains) {
    if (p.y >= t.h) continue;
    const rad = t.r * (1 - p.y / t.h) + m * 0.5;
    const dx = p.x - t.x;
    const dz = p.z - t.z;
    if (dx * dx + dz * dz < rad * rad) return true;
  }
  return false;
}

// collision avion contre avion ennemi
function collideEnemies() {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const a = enemies[i];
    if (!a) continue;
    for (let j = i - 1; j >= 0; j--) {
      const b = enemies[j];
      if (!b || a.position.distanceToSquared(b.position) > 6.25) continue;
      explode(a.position, 2);
      explode(b.position, 1.6);
      destroyEnemy(a, false);
      destroyEnemy(b, false);
      break;
    }
  }
}

function damageSmoke(dt) {
  if (hp >= 45 || down) return;
  smokeT -= dt;
  if (smokeT > 0) return;
  smokeT = 0.04 + hp * 0.002;
  pv.set(0, 0, 2).applyQuaternion(player.quaternion).add(player.position);
  spawnParticle(pv, UP, 0x1b0a2b, 1.2, 3, 1.2, -2, false, 0.6);
}

function getGlow() {
  if (!glowTex) {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.3, "rgba(255,255,255,0.6)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
  }
  return glowTex;
}

function spawnParticle(pos, vel, color, size, growth, life, gravity, additive, alpha = 1) {
  if (particles.length >= MAX_PARTICLES) return;
  const mat = new THREE.SpriteMaterial({
    map: getGlow(),
    color,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const s = new THREE.Sprite(mat);
  s.position.copy(pos);
  s.scale.setScalar(size);
  s.userData = { vel: vel.clone(), life, max: life, size, growth, gravity, alpha };
  scene.add(s);
  particles.push(s);
}

function randDir(out) {
  const u = Math.random() * 2 - 1;
  const t = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

function spawnDebris(position, n, color) {
  const count = Math.min(n, MAX_DEBRIS - debris.length);
  if (count <= 0) return;
  const mat = new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 0.35,
    roughness: 0.4, metalness: 0.6, envMapIntensity: 0.8,
  });
  mat.userData.users = count;
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(debrisGeo, mat);
    m.scale.set(rand(0.15, 0.6), rand(0.05, 0.2), rand(0.2, 0.8));
    m.position.copy(position);
    randDir(pv).multiplyScalar(rand(6, 22));
    m.userData = {
      vel: pv.clone(),
      spin: new THREE.Vector3(rand(-8, 8), rand(-8, 8), rand(-8, 8)),
      life: rand(2.5, 4), mat,
    };
    scene.add(m);
    debris.push(m);
  }
}

function updateParticles(dt) {
  const drag = Math.exp(-1.2 * dt);
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    const d = p.userData;
    d.life -= dt;
    if (d.life <= 0) {
      scene.remove(p);
      p.material.dispose();
      particles.splice(i, 1);
      continue;
    }
    d.vel.multiplyScalar(drag);
    d.vel.y -= d.gravity * dt;
    p.position.addScaledVector(d.vel, dt);
    const k = d.life / d.max;
    p.scale.setScalar(Math.max(0.05, d.size + d.growth * (1 - k)));
    p.material.opacity = k * d.alpha;
  }
}

function updateDebris(dt) {
  for (let i = debris.length - 1; i >= 0; i--) {
    const m = debris[i];
    const d = m.userData;
    d.life -= dt;
    if (d.life <= 0) {
      scene.remove(m);
      if (--d.mat.userData.users === 0) d.mat.dispose();
      debris.splice(i, 1);
      continue;
    }
    d.vel.y -= 20 * dt;
    m.position.addScaledVector(d.vel, dt);
    m.rotation.x += d.spin.x * dt;
    m.rotation.y += d.spin.y * dt;
    m.rotation.z += d.spin.z * dt;
    if (m.position.y < 0.15) {
      m.position.y = 0.15;
      d.vel.set(0, 0, 0);
      d.spin.set(0, 0, 0);
    } else if (Math.random() < 0.15) {
      spawnParticle(m.position, ZERO, 0x2a1046, 0.8, 1.5, 0.6, 0, false, 0.4);
    }
  }
}

function updateEffects(dt) {
  updateBursts(dt);
  updateParticles(dt);
  updateDebris(dt);
  if (blastLightT > 0) {
    blastLightT -= dt;
    blastLight.intensity *= Math.exp(-13 * dt);
    if (blastLightT <= 0) blastLight.intensity = 0;
  }
}

// explosion : noyau, boule de feu, fumée, étincelles, flash, secousse et son
function explode(position, scale) {
  const d = position.distanceTo(player.position);
  camKick = Math.min(1.2, Math.max(camKick, (scale * 0.6) / (1 + d * 0.04)));
  audio.boom(clamp((scale * 0.6) / (1 + d * 0.012), 0, 1.2));
  coreBurst(position, scale);
  shockRing(position, scale);
  blastLight.position.copy(position);
  blastLight.color.setHex(scale > 1.5 ? NEON_PINK : NEON_ORANGE);
  blastLight.intensity = 260 * scale;
  blastLightT = 0.32;
  const n = Math.round(10 * scale);
  for (let i = 0; i < n; i++) {
    randDir(pv).multiplyScalar(rand(2, 9) * scale);
    spawnParticle(position, pv, i % 4 === 0 ? 0xfff0b0 : i % 2 ? NEON_ORANGE : NEON_PINK, rand(1.6, 3) * scale, 4 * scale, rand(0.4, 0.9), 0, true, 1);
  }
  for (let i = 0; i < n; i++) {
    randDir(pv).multiplyScalar(rand(1, 4) * scale);
    pv.y += 2;
    spawnParticle(position, pv, 0x200a36, rand(2, 3.5) * scale, 6 * scale, rand(1.4, 2.6), -1, false, 0.55);
  }
  for (let i = 0; i < n * 2; i++) {
    randDir(pv).multiplyScalar(rand(14, 34) * scale);
    spawnParticle(position, pv, i % 5 ? 0xffd890 : NEON_CYAN, 0.5, -0.3, rand(0.4, 0.9), 22, true, 1);
  }
  spawnParticle(position, ZERO, 0xffd8e8, 4.5 * scale, 6 * scale, 0.14, 0, true, 0.9);
}

function coreBurst(position, scale) {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 10, 10),
    new THREE.MeshBasicMaterial({
      color: NEON_ORANGE, transparent: true, opacity: 0.88,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  mesh.position.copy(position);
  mesh.userData.life = 0.35;
  mesh.userData.max = 0.35;
  mesh.userData.size = scale;
  mesh.scale.setScalar(scale);
  scene.add(mesh);
  bursts.push(mesh);
}

function shockRing(position, scale) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.78, 1, 40),
    new THREE.MeshBasicMaterial({
      color: NEON_PINK, transparent: true, opacity: 0.8,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  ring.position.copy(position);
  ring.quaternion.copy(camera.quaternion);
  ring.userData.life = 0.5;
  ring.userData.max = 0.5;
  ring.userData.size = scale * 0.85;
  ring.scale.setScalar(scale);
  scene.add(ring);
  bursts.push(ring);
}

// Les avions F-16 / MiG-29 fusionnés sont dans aircraft.js.

function makeMissile() {
  const mesh = new THREE.Mesh(missileGeo, missileMat);
  mesh.userData.velocity = new THREE.Vector3();
  return mesh;
}

function pickGoal(goal) {
  const c = nearestPlayerPos(goal);
  goal.set(
    clamp(c.x + rand(-160, 160), -ARENA + 20, ARENA - 20),
    rand(25, 60),
    clamp(c.z + rand(-160, 160), -ARENA + 20, ARENA - 20)
  );
}

function randomStars(count) {
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const radius = 900 + Math.random() * 200;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    data[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    data[i * 3 + 1] = Math.abs(radius * Math.cos(phi)) + 20;
    data[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
  }
  return data;
}

// ---------- Décor synthwave : ciel, soleil strié, reflets ----------

function makeSkyDome() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x050014) },
      midColor: { value: new THREE.Color(0x2b0a52) },
      horizonColor: { value: new THREE.Color(0xff2d8f) },
      glowColor: { value: new THREE.Color(0xff9a4d) },
      sunDir: { value: SUN_DIR.clone() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor, midColor, horizonColor, glowColor, sunDir;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -1.0, 1.0);
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.22, h));
        col = mix(col, topColor, smoothstep(0.25, 0.85, h));
        float sunGlow = pow(max(dot(vDir, normalize(sunDir)), 0.0), 12.0);
        col += glowColor * sunGlow * (1.0 - smoothstep(0.0, 0.55, h)) * 0.65;
        float horizon = pow(1.0 - abs(h), 10.0);
        col += horizonColor * horizon * 0.35;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1600, 40, 24), material);
  mesh.frustumCulled = false;
  return mesh;
}

function makeSunTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d");
  const cx = 256, cy = 256, R = 168;

  const halo = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 2.2);
  halo.addColorStop(0, "rgba(255,90,150,0.4)");
  halo.addColorStop(0.5, "rgba(255,60,130,0.1)");
  halo.addColorStop(1, "rgba(255,40,120,0)");
  g.fillStyle = halo;
  g.fillRect(0, 0, 512, 512);

  const disc = g.createLinearGradient(0, cy - R, 0, cy + R);
  disc.addColorStop(0, "#ffe27a");
  disc.addColorStop(0.4, "#ff9a3d");
  disc.addColorStop(0.7, "#ff3d7f");
  disc.addColorStop(1, "#9b1fff");
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fillStyle = disc;
  g.fill();

  // Striures horizontales du soleil rétro
  g.globalCompositeOperation = "destination-out";
  let y = cy + 8;
  let gap = 5;
  while (y < cy + R) {
    const h = 3 + (y - cy) * 0.065;
    g.fillRect(cx - R - 8, y, (R + 8) * 2, h);
    y += h + gap;
    gap += 1.35;
  }
  g.globalCompositeOperation = "source-over";

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSunsetEnv() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#060018");
  grad.addColorStop(0.4, "#32105a");
  grad.addColorStop(0.55, "#a3267f");
  grad.addColorStop(0.61, "#ff5a5f");
  grad.addColorStop(0.66, "#3a0f53");
  grad.addColorStop(1, "#070014");
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 512);

  const glow = g.createRadialGradient(350, 300, 8, 350, 300, 230);
  glow.addColorStop(0, "rgba(255,235,150,0.95)");
  glow.addColorStop(0.28, "rgba(255,120,80,0.5)");
  glow.addColorStop(1, "rgba(255,60,160,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, 1024, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function segmentPointDistanceSq(ax, ay, az, bx, by, bz, point) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const lengthSq = dx * dx + dy * dy + dz * dz;
  const t = lengthSq > 0 ? clamp(((point.x - ax) * dx + (point.y - ay) * dy + (point.z - az) * dz) / lengthSq, 0, 1) : 0;
  const x = ax + dx * t - point.x;
  const y = ay + dy * t - point.y;
  const z = az + dz * t - point.z;
  return x * x + y * y + z * z;
}

function damp(value, target, lambda, dt) {
  return THREE.MathUtils.damp(value, target, lambda, dt);
}

// ===== IA, chars au sol, multijoueur =====
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const board = document.createElement("div");
board.style.cssText =
  "position:fixed;top:18px;right:18px;color:#d8f6ff;font:600 12px/1.55 'Share Tech Mono',ui-monospace,monospace;" +
  "white-space:pre;text-align:right;text-shadow:0 0 8px rgba(35,230,255,.4);pointer-events:none;z-index:11;display:none;" +
  "padding:10px 14px;background:linear-gradient(200deg,rgba(20,3,42,.8),rgba(8,0,22,.45));" +
  "border:1px solid rgba(255,43,214,.3);border-right:2px solid #ff2bd6;" +
  "box-shadow:0 0 20px rgba(255,43,214,.16)";
document.body.appendChild(board);
const codeEl = document.querySelector("#code");
const netMsg = document.querySelector("#netmsg");

function isHost() {
  return !net || (hostLabel !== "" && hostLabel === myPeer);
}
function canSpawn() {
  return !net || (isHost() && performance.now() - netJoined > 2500);
}
function tankCount() {
  return enemies.filter((e) => e.userData.kind === "tank").length;
}
function heal(n) {
  hp = Math.min(100, hp + n);
  hpEl.textContent = `Coque ${hp}`;
}
function creditKill(tank) {
  score += Math.round(100 * difficulty.scoreMultiplier);
  scoreEl.textContent = `Score ${score}`;
  if (tank) heal(35);
  audio.blip(tank ? 740 : 620, 0.07);
}
function lockables() {
  if (mode !== "pvp") return enemies;
  const l = enemies.slice();
  for (const r of remotes.values()) if (r.mesh.visible) l.push(r.mesh);
  return l;
}
function nearestPlayerPos(from) {
  let best = down ? null : player.position;
  let bd = best ? best.distanceToSquared(from) : 1e18;
  for (const r of remotes.values()) {
    if (!r.mesh.visible) continue;
    const d2 = r.mesh.position.distanceToSquared(from);
    if (d2 < bd) {
      bd = d2;
      best = r.mesh.position;
    }
  }
  return best || player.position;
}
function inMountain(x, z, margin) {
  for (const t of mountains) if (Math.hypot(x - t.x, z - t.z) < t.r + margin) return true;
  return false;
}

// IA : interception prédictive, attaques en essaim, énergie, esquive et anticollision.
function steer(enemy, out, dt) {
  const d = enemy.userData;
  const p = enemy.position;
  const target = nearestPlayerPos(p);
  const distance = p.distanceTo(target);
  d.decision -= dt;
  if (d.decision <= 0) {
    d.decision = d.reaction * rand(0.8, 1.5);
    if (Math.random() < 0.35 + difficulty.dodge * 0.4) d.dodge *= -1;
  }

  // Les trois rôles se répartissent la poursuite, les flancs et l'altitude.
  out.copy(target);
  if (target === player.position) {
    out.addScaledVector(playerVelocity, Math.min(1.4, distance / Math.max(1, d.velocity.length())) * difficulty.lead * 0.45);
  }
  tmp2.set(0, 0, -1).applyQuaternion(player.quaternion);
  if (d.role === 1 && distance > 45) {
    axisV.crossVectors(tmp2, UP).normalize().multiplyScalar(65 * d.dodge);
    out.add(axisV);
  } else if (d.role === 2 && distance > 55) {
    out.addScaledVector(tmp2, 45);
    out.y += 28;
  }
  out.sub(p);
  if (distance < 28) {
    out.copy(p).sub(target).normalize().multiplyScalar(70);
    out.y += 12; // dépassement puis réengagement, plutôt que collision suicidaire
  }
  out.normalize();
  let boost = distance > 210 ? 1.3 : distance < 40 ? 0.85 : 1;

  // Rupture de virage contre les missiles : manoeuvre perpendiculaire à leur trajectoire.
  for (const missile of missiles) {
    if (missile.userData.target !== enemy) continue;
    const missileDistance = missile.position.distanceTo(p);
    if (missileDistance > 175) continue;
    axisV.copy(missile.userData.velocity).normalize().cross(UP).normalize();
    out.addScaledVector(axisV, 4.5 * d.dodge * difficulty.dodge);
    out.y += (missileDistance < 65 ? -1.4 : 1.2) * d.dodge * difficulty.dodge;
    boost = 1.3 + difficulty.dodge * 0.3;
  }

  // L'IA difficile et hardcore casse le verrouillage au lieu de rester dans le réticule.
  axisV.copy(p).sub(player.position);
  if (!down && distance < 210 && tmp2.angleTo(axisV) < 0.2) {
    axisV.crossVectors(tmp2, UP).normalize();
    out.addScaledVector(axisV, 2.8 * d.dodge * difficulty.dodge);
    out.y += d.dodge * difficulty.dodge;
    boost = Math.max(boost, 1.15 + difficulty.dodge * 0.25);
  }

  // Anticipation du relief sur la trajectoire, pas seulement évitement au contact.
  const lookAhead = 28 + d.velocity.length() * 0.45;
  tmp2.copy(d.velocity).normalize();
  for (const mountain of mountains) {
    const futureX = p.x + tmp2.x * lookAhead;
    const futureZ = p.z + tmp2.z * lookAhead;
    const dx = futureX - mountain.x;
    const dz = futureZ - mountain.z;
    const horizontal = Math.hypot(dx, dz) || 1;
    if (horizontal < mountain.r + 32 && p.y < mountain.h + 24) {
      out.x += dx / horizontal * 4;
      out.z += dz / horizontal * 4;
      out.y += 3.2;
      boost = Math.max(boost, 1.2);
    }
  }
  if (p.y < 24) out.y += (24 - p.y) * 0.22;
  if (p.y > 105) out.y -= 1.5;
  if (Math.abs(p.x) > ARENA - 70) out.x += -Math.sign(p.x) * 4;
  if (Math.abs(p.z) > ARENA - 70) out.z += -Math.sign(p.z) * 4;

  for (const other of enemies) {
    if (other === enemy || other.userData.kind !== "plane") continue;
    axisV.copy(p).sub(other.position);
    const separation = axisV.length();
    if (separation < 24 && separation > 0.01) out.addScaledVector(axisV, 2.5 / separation);
  }
  if (out.lengthSq() < 0.001) out.copy(d.goal).sub(p);
  out.normalize();
  return boost;
}

function makeTank() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x241238, emissive: 0x120022, emissiveIntensity: 0.7,
    roughness: 0.4, metalness: 0.6, envMapIntensity: 0.8,
  });
  const neon = new THREE.MeshBasicMaterial({ color: NEON_PINK });
  const add = (geo, x, y, z, parent = g) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
  };
  add(new THREE.BoxGeometry(3, 0.9, 4.8), 0, -0.3, 0);
  add(new THREE.BoxGeometry(0.8, 0.9, 5.2), 1.8, -0.4, 0);
  add(new THREE.BoxGeometry(0.8, 0.9, 5.2), -1.8, -0.4, 0);
  const turret = new THREE.Group();
  turret.position.y = 0.45;
  add(new THREE.CylinderGeometry(1, 1.2, 0.7, 12), 0, 0.2, 0, turret);
  add(new THREE.CylinderGeometry(0.13, 0.13, 3.4, 8).rotateX(Math.PI / 2), 0, 0.25, -2.2, turret);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 1.7), neon);
  strip.position.set(0, 0.58, 0.35);
  turret.add(strip);
  g.add(turret);
  g.userData.turret = turret;
  g.userData.baseEmissive = 0x120022;
  g.traverse((o) => {
    if (o.isMesh && o.material.isMeshStandardMaterial) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}
function spawnTank() {
  const t = makeTank();
  let x, z;
  let tries = 0;
  do {
    x = rand(-ARENA * 0.85, ARENA * 0.85);
    z = rand(-ARENA * 0.85, ARENA * 0.85);
  } while (inMountain(x, z, 12) && ++tries < 20);
  t.position.set(x, 1, z);
  Object.assign(t.userData, { kind: "tank", id: ++idSeq, fire: rand(1, 3), heading: rand(0, 6.28), turn: 0 });
  scene.add(t);
  enemies.push(t);
}
function aimTurret(t) {
  const tp = nearestPlayerPos(t.position);
  t.userData.turret.rotation.y = Math.atan2(-(tp.x - t.position.x), -(tp.z - t.position.z)) - t.rotation.y;
}
function updateTank(t, dt) {
  const d = t.userData;
  d.turn -= dt;
  if (d.turn <= 0) {
    d.turn = rand(4, 9);
    d.heading = rand(0, 6.28);
  }
  const nx = t.position.x - Math.sin(d.heading) * 5 * dt;
  const nz = t.position.z - Math.cos(d.heading) * 5 * dt;
  if (Math.abs(nx) < ARENA - 15 && Math.abs(nz) < ARENA - 15 && !inMountain(nx, nz, 10)) {
    t.position.x = nx;
    t.position.z = nz;
    t.rotation.y = d.heading;
  } else d.turn = 0;
  aimTurret(t);
  d.fire -= dt;
  if (d.fire <= 0 && elapsed > difficulty.grace && nearestPlayerPos(t.position).distanceTo(t.position) < 110) {
    d.fire = (2 + Math.random() * 1.5) * (difficultyId === "easy" ? 1.4 : difficultyId === "hardcore" ? 0.65 : 1);
    shootBolt(t);
  }
}
function ghostStep(e, dt) {
  const d = e.userData;
  if (!d.tp) return;
  e.position.lerp(d.tp, 1 - Math.exp(-10 * dt));
  if (d.kind === "tank") {
    e.rotation.y = d.ty;
    aimTurret(e);
  } else {
    euler.set(d.tpi, d.ty, 0);
    lookQ.setFromEuler(euler);
    e.quaternion.slerp(lookQ, 1 - Math.exp(-8 * dt));
  }
}

// ----- multijoueur (room : présence partagée, pas de serveur) -----
function peerColor(label) {
  let h = 0;
  for (const c of label) h = (h * 31 + c.charCodeAt(0)) % 160;
  return new THREE.Color().setHSL((175 + h) / 360, 1, 0.62).getHex();
}
function netHit(m) {
  if (mode !== "pvp") return false;
  if (m.userData.remote) {
    if (!down && m.position.distanceTo(player.position) < 2.4) {
      lastHitBy = m.userData.owner;
      hurt(34);
      return true;
    }
  } else {
    for (const r of remotes.values()) if (r.mesh.visible && m.position.distanceTo(r.mesh.position) < 2.6) return true;
  }
  return false;
}
function spawnRemoteMissile(owner, f) {
  const m = makeMissile();
  m.position.set(f[1], f[2], f[3]);
  m.userData.velocity.set(f[4], f[5], f[6]);
  m.userData.speed = m.userData.velocity.length();
  m.userData.life = 4.5;
  m.userData.remote = true;
  m.userData.owner = owner;
  const t = f[7];
  m.userData.target = typeof t === "string" ? (t === myPeer ? player : remotes.get(t)?.mesh || null) : t ? enemies.find((e) => e.userData.id === t) || null : null;
  scene.add(m);
  missiles.push(m);
}
function makeBolt(b) {
  const m = new THREE.Mesh(boltGeo, boltMat);
  m.position.set(b[1], b[2], b[3]);
  m.userData.velocity = new THREE.Vector3(b[4], b[5], b[6]);
  m.userData.life = 3;
  scene.add(m);
  bolts.push(m);
}
function enemyList() {
  return enemies.map((e) => {
    const d = e.userData;
    const tank = d.kind === "tank";
    const len = d.velocity ? d.velocity.length() || 1 : 1;
    const yaw = tank ? e.rotation.y : Math.atan2(-d.velocity.x, -d.velocity.z);
    const pi = tank ? 0 : Math.asin(clamp(d.velocity.y / len, -1, 1));
    return [d.id, tank ? 1 : 0, r1(e.position.x), r1(e.position.y), r1(e.position.z), r2(yaw), r2(pi)];
  });
}
function syncGhosts(pr) {
  waveEl.textContent = `Vague ${pr.w || 1}`;
  const ids = new Set();
  for (const e of pr.E) {
    ids.add(e[0]);
    let g = enemies.find((x) => x.userData.id === e[0]);
    if (!g) {
      if (e[1]) g = makeTank();
      else {
        g = makeCraft("enemy", 0x3a1030, 0x26001c, NEON_PINK);
        g.scale.multiplyScalar(0.9);
        setFlames(g, 0.8);
      }
      g.position.set(e[2], e[3], e[4]);
      Object.assign(g.userData, { id: e[0], kind: e[1] ? "tank" : "plane", ghost: true, velocity: new THREE.Vector3(), goal: new THREE.Vector3(), fire: 2, dodge: 1, tp: new THREE.Vector3(), turn: 0, heading: 0 });
      scene.add(g);
      enemies.push(g);
    }
    g.userData.tp.set(e[2], e[3], e[4]);
    g.userData.ty = e[5];
    g.userData.tpi = e[6];
  }
  for (let i = enemies.length - 1; i >= 0; i--) {
    if (ids.has(enemies[i].userData.id)) continue;
    explode(enemies[i].position, 2);
    destroyEnemy(enemies[i], false);
  }
  for (const b of pr.B || []) if (b[0] > lastBolt) { lastBolt = b[0]; makeBolt(b); }
  for (const k of pr.K || []) if (k[0] > lastKill) { lastKill = k[0]; if (k[2] === myPeer) creditKill(!!k[1]); }
}
function respawn() {
  hp = 100;
  down = false;
  lastHitBy = "";
  player.visible = true;
  gloc = 0;
  blood = 1;
  speed = 42;
  gLoad = 1;
  player.position.set(rand(-ARENA * 0.6, ARENA * 0.6), 90, rand(-ARENA * 0.6, ARENA * 0.6));
  yaw = yawT = rand(0, 6.28);
  pitch = pitchT = 0.1;
  roll = 0;
  gReady = false;
  hpEl.textContent = "Coque 100";
}
function netTick(dt) {
  if (!net) return;
  let me = null;
  let host = "~";
  const peers = net.peers();
  for (const p of peers) {
    if (p.kind !== "viewer") continue;
    if (p.sameTab) me = p;
    if (p.peer < host) host = p.peer;
  }
  if (!me) return;
  myPeer = me.peer;
  hostLabel = host;
  const hostNow = host === myPeer;
  if (hostNow !== wasHost) {
    wasHost = hostNow;
    lastBolt = 0;
    lastKill = 0;
    if (hostNow) for (const e of enemies) e.userData.ghost = false;
    else {
      for (const e of enemies) scene.remove(e);
      enemies.length = 0;
    }
  }
  const seen = new Set();
  for (const p of peers) {
    if (p.kind !== "viewer" || p.isMe) continue;
    const pr = p.presence;
    seen.add(p.peer);
    let r = remotes.get(p.peer);
    if (!r) {
      const tint = peerColor(p.peer);
      r = { mesh: makeCraft("player", tint, 0x080818, tint), lastF: 0, dc: pr.dc | 0, dead: 0, pr };
      r.mesh.userData.remote = true;
      r.mesh.userData.peer = p.peer;
      if (pr.p) r.mesh.position.fromArray(pr.p);
      scene.add(r.mesh);
      remotes.set(p.peer, r);
    }
    r.pr = pr;
    if (pr.p) r.mesh.position.lerp(tmp.fromArray(pr.p), 1 - Math.exp(-12 * dt));
    if (pr.r) {
      euler.set(pr.r[1], pr.r[0], pr.r[2]);
      lookQ.setFromEuler(euler);
      r.mesh.quaternion.slerp(lookQ, 1 - Math.exp(-12 * dt));
    }
    setFlames(r.mesh, 1);
    const dd = pr.d ? 1 : 0;
    if (dd && !r.dead) {
      explode(r.mesh.position, 3);
      spawnDebris(r.mesh.position, 14, NEON_CYAN);
    }
    r.dead = dd;
    r.mesh.visible = !dd;
    if ((pr.dc | 0) > r.dc) {
      r.dc = pr.dc | 0;
      if (mode === "pvp" && pr.kb === myPeer) {
        kills++;
        score += 200;
        scoreEl.textContent = `Score ${score}`;
      }
    }
    for (const f of pr.f || []) {
      if (f[0] > (r.lastF || 0)) {
        r.lastF = f[0];
        spawnRemoteMissile(p.peer, f);
      }
    }
    if (p.peer === host && !hostNow && pr.E) syncGhosts(pr);
  }
  for (const [k, r] of remotes) {
    if (seen.has(k)) continue;
    scene.remove(r.mesh);
    remotes.delete(k);
  }
  sendT -= dt;
  if (sendT <= 0) {
    sendT = 0.066;
    const patch = {
      p: [r1(player.position.x), r1(player.position.y), r1(player.position.z)],
      r: [r2(yaw), r2(pitch), r2(roll)],
      h: hp, d: down ? 1 : 0, sc: score, k: kills, dc: deaths, kb: deathBy, f: fireLog.slice(),
      E: null, B: null, K: null,
    };
    if (hostNow) {
      patch.E = enemyList();
      patch.B = boltLog.slice();
      patch.K = killLog.slice();
      patch.w = wave;
    }
    net.presence(patch).catch(() => {});
  }
  boardT -= dt;
  if (boardT <= 0) {
    boardT = 0.5;
    let s = `${mode.toUpperCase()}${hostNow ? " · hôte" : ""}\nToi  ${score} pts · ${kills} frags · ${Math.max(0, hp)} hp`;
    for (const [k, r] of remotes) s += `\n${k.slice(-3)}  ${r.pr.sc | 0} pts · ${r.pr.k | 0} frags · ${r.pr.h | 0} hp`;
    board.textContent = s;
  }
}
async function startNet(m) {
  if (!MULTIPLAYER_ENABLED) return;
  netMsg.textContent = "Connexion…";
  try {
    const room = window.claude && (await window.claude.use("room"));
    if (!room) throw new Error("room");
    const name = (codeEl.value || "salon1").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "salon1";
    net = await room.join(m + "-" + name);
  } catch (e) {
    net = null;
    netMsg.textContent = "Multijoueur indisponible ici : ouvre la page depuis claude.ai, connecté (membre ou invité).";
    return;
  }
  mode = m;
  for (const e of enemies) scene.remove(e);
  enemies.length = 0;
  wave = 0;
  netJoined = performance.now();
  board.style.display = "block";
  overlay.hidden = true;
  hud.hidden = false;
  running = true;
  if (!touch.touch) canvas.requestPointerLock?.();
}
document.querySelector("#coop").addEventListener("click", () => startNet("coop"));
document.querySelector("#pvp").addEventListener("click", () => startNet("pvp"));

// Audio procédural et musique synthwave : audio.js.

