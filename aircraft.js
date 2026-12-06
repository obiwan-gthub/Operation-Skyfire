import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// All dimensions below are authored at twice their final world size. The
// returned group applies the historical 0.5 scale (nose -Z, tail +Z).
const MAIN = 0;
const GLASS = 1;
const DARK = 2;
const ORDNANCE = 3;
const NEON = 4;
const SLOT_COUNT = 5;
const MESH_NAMES = ["fuselage", "canopy", "engines-intakes", "ordnance", "neon"];
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const templates = { player: null, enemy: null };

function loft(sections, segments = 8) {
  const positions = [];
  const indices = [];

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    const z = section[0];
    const rx = section[1];
    const ry = section[2];
    const cy = section[3] || 0;
    for (let j = 0; j < segments; j++) {
      const angle = (j / segments) * Math.PI * 2 + Math.PI / segments;
      positions.push(rx * Math.cos(angle), cy + ry * Math.sin(angle), z);
    }
  }

  for (let i = 0; i < sections.length - 1; i++) {
    const a = i * segments;
    const b = a + segments;
    for (let j = 0; j < segments; j++) {
      const next = (j + 1) % segments;
      indices.push(a + j, a + next, b + j);
      indices.push(a + next, b + next, b + j);
    }
  }

  const noseCenter = positions.length / 3;
  const nose = sections[0];
  positions.push(0, nose[3] || 0, nose[0]);
  const tailCenter = positions.length / 3;
  const tail = sections[sections.length - 1];
  positions.push(0, tail[3] || 0, tail[0]);
  const tailRing = (sections.length - 1) * segments;
  for (let j = 0; j < segments; j++) {
    const next = (j + 1) % segments;
    indices.push(noseCenter, next, j);
    indices.push(tailCenter, tailRing + j, tailRing + next);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function planform(points, thickness = 0.09, y = 0) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, y + thickness * 0.5, 0);
  return geometry;
}

// points are [z, y]; the extrusion is centered on x.
function fin(points, thickness = 0.08, x = 0) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(x + thickness * 0.5, 0, 0);
  return geometry;
}

function beam(ax, ay, az, bx, by, bz, radius = 0.022) {
  const direction = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const length = direction.length();
  const geometry = new THREE.CylinderGeometry(radius, radius, length, 5, 1, false);
  const rotation = new THREE.Quaternion().setFromUnitVectors(UP, direction.normalize());
  const midpoint = new THREE.Vector3((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  geometry.applyMatrix4(new THREE.Matrix4().compose(midpoint, rotation, ONE));
  return geometry;
}

function addMissile(parts, x, y, z, scale = 1) {
  const body = new THREE.CylinderGeometry(0.06 * scale, 0.08 * scale, 1.35 * scale, 6);
  body.rotateX(Math.PI / 2);
  body.translate(x, y, z);
  parts[ORDNANCE].push(body);

  const nose = new THREE.ConeGeometry(0.08 * scale, 0.36 * scale, 6);
  nose.rotateX(-Math.PI / 2);
  nose.translate(x, y, z - 0.855 * scale);
  parts[ORDNANCE].push(nose);

  const horizontalFins = new THREE.BoxGeometry(0.22 * scale, 0.025 * scale, 0.3 * scale);
  horizontalFins.translate(x, y, z + 0.43 * scale);
  parts[ORDNANCE].push(horizontalFins);
  const verticalFins = new THREE.BoxGeometry(0.025 * scale, 0.22 * scale, 0.3 * scale);
  verticalFins.translate(x, y, z + 0.43 * scale);
  parts[ORDNANCE].push(verticalFins);
}

function addNozzle(parts, x, radius) {
  const nozzle = new THREE.CylinderGeometry(radius * 0.92, radius, 0.8, 10, 1, true);
  nozzle.rotateX(Math.PI / 2);
  nozzle.translate(x, 0, 4.2);
  parts[DARK].push(nozzle);

  const exhaust = new THREE.CircleGeometry(radius * 0.78, 10);
  exhaust.translate(x, 0, 4.585);
  parts[DARK].push(exhaust);

  const hotRing = new THREE.TorusGeometry(radius * 0.92, 0.022, 4, 10);
  hotRing.translate(x, 0, 4.6);
  parts[NEON].push(hotRing);
}

function mirroredWing(parts, side, points, thickness, y) {
  const mirrored = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    mirrored[i] = [points[i][0] * side, points[i][1]];
  }
  parts[MAIN].push(planform(mirrored, thickness, y));
}

function buildPlayer(parts) {
  // Faceted, single-engine F-16 fuselage with a pointed radome.
  parts[MAIN].push(loft([
    [-4.6, 0.015, 0.015, 0.02],
    [-3.78, 0.15, 0.14, 0.025],
    [-2.9, 0.28, 0.24, 0.015],
    [-2.12, 0.39, 0.32, 0],
    [-1.05, 0.48, 0.38, -0.015],
    [0.25, 0.51, 0.39, 0],
    [1.75, 0.45, 0.35, 0],
    [3.15, 0.38, 0.32, 0],
    [3.92, 0.34, 0.29, 0],
  ], 10));

  // Bubble canopy, deliberately low-poly rather than a transparent texture.
  const canopy = new THREE.SphereGeometry(1, 8, 5);
  canopy.scale(0.38, 0.43, 1.13);
  canopy.translate(0, 0.35, -1.78);
  parts[GLASS].push(canopy);

  // Signature chin/ventral intake and its dark, forward-facing oval mouth.
  parts[MAIN].push(loft([
    [-1.62, 0.43, 0.27, -0.36],
    [-1.35, 0.44, 0.28, -0.35],
    [-0.38, 0.35, 0.23, -0.29],
  ], 8));
  const intake = new THREE.CircleGeometry(1, 8);
  intake.scale(0.36, 0.205, 1);
  intake.rotateY(Math.PI);
  intake.translate(0, -0.36, -1.626);
  parts[DARK].push(intake);

  for (let side = -1; side <= 1; side += 2) {
    // Cropped-delta wing and the small forward strake/LERX.
    mirroredWing(parts, side, [
      [0.39, -0.78], [3.1, 1.18], [3.1, 1.96], [0.4, 2.08],
    ], 0.09, -0.055);
    mirroredWing(parts, side, [
      [0.31, -2.12], [0.73, -0.78], [1.02, -0.47], [0.43, -0.57],
    ], 0.055, 0.015);

    // All-moving horizontal stabilator.
    mirroredWing(parts, side, [
      [0.28, 1.94], [1.7, 2.83], [1.72, 3.52], [0.28, 3.27],
    ], 0.075, 0.015);

    // Wingtip Sidewinder, rail light, and leading-edge neon strip.
    addMissile(parts, side * 3.09, -0.075, 1.47, 0.95);
    const tipLight = new THREE.BoxGeometry(0.045, 0.052, 0.64);
    tipLight.translate(side * 3.1, -0.035, 1.57);
    parts[NEON].push(tipLight);
    parts[NEON].push(beam(
      side * 0.43, 0.012, -0.72,
      side * 3.08, 0.012, 1.18,
      0.019,
    ));

    // Small ventral fins do not alter the F-16's single main vertical tail.
    parts[MAIN].push(fin([
      [2.6, -0.19], [2.98, -0.59], [3.4, -0.56], [3.56, -0.18],
    ], 0.045, side * 0.19));
  }

  // One tall swept vertical stabilizer: a key F-16 silhouette cue.
  parts[MAIN].push(fin([
    [1.52, 0.27], [2.53, 1.94], [3.34, 1.86], [3.72, 0.25],
  ], 0.085, 0));

  const spine = new THREE.BoxGeometry(0.052, 0.03, 2.05);
  spine.translate(0, 0.397, 0.72);
  parts[NEON].push(spine);
  addNozzle(parts, 0, 0.35);
}

function buildEnemy(parts) {
  // Central lifting body and pointed MiG-29 radome.
  parts[MAIN].push(loft([
    [-4.6, 0.015, 0.015, 0.025],
    [-3.7, 0.17, 0.135, 0.025],
    [-2.8, 0.33, 0.245, 0.015],
    [-1.9, 0.48, 0.35, 0],
    [-0.75, 0.62, 0.37, 0],
    [0.85, 0.61, 0.32, 0],
    [2.35, 0.49, 0.28, 0],
    [3.48, 0.32, 0.23, 0],
  ], 10));

  const canopy = new THREE.SphereGeometry(1, 8, 5);
  canopy.scale(0.39, 0.44, 0.96);
  canopy.translate(0, 0.37, -2.03);
  parts[GLASS].push(canopy);

  for (let side = -1; side <= 1; side += 2) {
    // Separate engine nacelles make the twin-engine rear unmistakable.
    const nacelle = loft([
      [-1.28, 0.28, 0.25, -0.055],
      [-0.55, 0.39, 0.36, -0.025],
      [1.5, 0.4, 0.37, 0],
      [3.35, 0.36, 0.34, 0],
      [3.93, 0.34, 0.31, 0],
    ], 8);
    nacelle.translate(side * 0.54, 0, 0);
    parts[MAIN].push(nacelle);

    // Rectangular auxiliary-ramp intake under each nacelle.
    const intakeDuct = new THREE.BoxGeometry(0.63, 0.53, 1.16);
    intakeDuct.translate(side * 0.57, -0.29, -0.75);
    parts[MAIN].push(intakeDuct);
    const intakeFace = new THREE.BoxGeometry(0.52, 0.4, 0.035);
    intakeFace.translate(side * 0.57, -0.3, -1.345);
    parts[DARK].push(intakeFace);

    // Broad swept wing plus the long Fulcrum LERX beside the cockpit.
    mirroredWing(parts, side, [
      [0.62, -0.73], [3.1, 1.16], [3.1, 1.91], [0.57, 2.25],
    ], 0.1, -0.045);
    mirroredWing(parts, side, [
      [0.3, -2.55], [0.72, -1.68], [1.48, -0.48], [0.66, -0.65],
    ], 0.065, 0.035);

    // Swept horizontal tail.
    mirroredWing(parts, side, [
      [0.45, 2.02], [1.82, 2.72], [1.83, 3.39], [0.4, 3.24],
    ], 0.08, 0.025);

    // Two fins, each rotated outboard around its root.
    const tailFin = fin([
      [1.28, 0.25], [2.25, 1.79], [3.03, 1.72], [3.62, 0.23],
    ], 0.075, side * 0.82);
    tailFin.rotateZ(-side * 0.2);
    parts[MAIN].push(tailFin);

    // Under-wing missile and pylon.
    const pylon = new THREE.BoxGeometry(0.075, 0.24, 0.5);
    pylon.translate(side * 1.77, -0.17, 1.28);
    parts[MAIN].push(pylon);
    addMissile(parts, side * 1.77, -0.35, 1.22, 1.05);

    const tipLight = new THREE.BoxGeometry(0.05, 0.055, 0.65);
    tipLight.translate(side * 3.1, -0.015, 1.54);
    parts[NEON].push(tipLight);
    parts[NEON].push(beam(
      side * 0.69, 0.045, -0.68,
      side * 3.08, 0.022, 1.16,
      0.02,
    ));
    parts[NEON].push(beam(
      side * 0.34, 0.075, -2.42,
      side * 1.43, 0.075, -0.49,
      0.017,
    ));
    addNozzle(parts, side * 0.54, 0.35);
  }

  const spine = new THREE.BoxGeometry(0.055, 0.03, 2.05);
  spine.translate(0, 0.352, 0.69);
  parts[NEON].push(spine);
}

function mergeParts(parts) {
  const normalized = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    let geometry = parts[i];
    if (geometry.index) {
      const indexed = geometry;
      geometry = indexed.toNonIndexed();
      indexed.dispose();
    }
    // No material uses UVs: dropping them reduces both memory and merge work.
    geometry.deleteAttribute("uv");
    geometry.deleteAttribute("uv1");
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
    normalized[i] = geometry;
  }

  const merged = mergeGeometries(normalized, false);
  for (let i = 0; i < normalized.length; i++) normalized[i].dispose();
  if (!merged) throw new Error("Unable to merge aircraft geometry");
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function buildTemplate(kind) {
  const parts = new Array(SLOT_COUNT);
  for (let i = 0; i < SLOT_COUNT; i++) parts[i] = [];
  if (kind === "enemy") buildEnemy(parts);
  else buildPlayer(parts);

  const geometries = new Array(SLOT_COUNT);
  for (let i = 0; i < SLOT_COUNT; i++) {
    geometries[i] = parts[i].length ? mergeParts(parts[i]) : null;
  }

  // Unit-length cone, rooted at z=0 so scale.z directly animates its length.
  const flameGeometry = new THREE.ConeGeometry(0.245, 1.4, 7, 1, true);
  flameGeometry.rotateX(Math.PI / 2);
  flameGeometry.translate(0, 0, 0.7);
  flameGeometry.computeBoundingSphere();

  return {
    geometries,
    flameGeometry,
    engines: kind === "enemy" ? [-0.54, 0.54] : [0],
  };
}

function getTemplate(kind) {
  const key = kind === "enemy" ? "enemy" : "player";
  if (!templates[key]) templates[key] = buildTemplate(key);
  return templates[key];
}

export function makeCraft(kind, color, emissive, accent = 0xff2bd6) {
  const template = getTemplate(kind);
  const group = new THREE.Group();

  // Materials are intentionally per aircraft: children[0] can be highlighted
  // for target lock without affecting any other craft.
  const mainMaterial = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 0.7,
    roughness: 0.3,
    metalness: 0.76,
    envMapIntensity: 1.15,
    flatShading: true,
    side: THREE.FrontSide,
  });
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x071726,
    emissive: accent,
    emissiveIntensity: 0.16,
    roughness: 0.1,
    metalness: 0.68,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.55,
    flatShading: true,
  });
  const darkMaterial = new THREE.MeshStandardMaterial({
    color: 0x070a12,
    emissive: 0x010208,
    roughness: 0.27,
    metalness: 0.86,
    flatShading: true,
  });
  const ordnanceMaterial = new THREE.MeshStandardMaterial({
    color: 0xb9c9d8,
    emissive: 0x071018,
    roughness: 0.32,
    metalness: 0.67,
    flatShading: true,
  });
  const neonMaterial = new THREE.MeshBasicMaterial({ color: accent, toneMapped: false });

  // Five merged static draw calls; MAIN is first by contract.
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const geometry = template.geometries[slot];
    if (!geometry) continue;
    let material;
    if (slot === MAIN) material = mainMaterial;
    else if (slot === GLASS) material = glassMaterial;
    else if (slot === DARK) material = darkMaterial;
    else if (slot === ORDNANCE) material = ordnanceMaterial;
    else material = neonMaterial;

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = MESH_NAMES[slot];
    if (slot !== NEON) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }

  group.userData.flames = [];
  group.userData.baseEmissive = emissive;
  group.userData.sharedGeometry = true;
  const flameMaterial = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  for (let i = 0; i < template.engines.length; i++) {
    const flame = new THREE.Mesh(template.flameGeometry, flameMaterial);
    flame.name = "flame";
    flame.position.set(template.engines[i], 0, 4.56);
    flame.scale.z = 0.8;
    group.userData.flames.push(flame);
    group.add(flame);
  }

  group.scale.setScalar(0.5);
  return group;
}

export function setFlames(craft, level) {
  if (!craft || !craft.userData || !craft.userData.flames) return;
  const flames = craft.userData.flames;
  const amount = Number.isFinite(level) ? Math.max(0, level) : 0;
  const opacity = 0.45 + Math.min(1, amount) * 0.45;
  for (let i = 0; i < flames.length; i++) {
    const flame = flames[i];
    flame.scale.set(1, 1, 0.3 + amount * 0.9 + Math.random() * 0.1);
    flame.material.opacity = opacity;
  }
}
