/**
 * three.js rendering for the display. Reads simulation state; never writes it.
 */

import * as THREE from 'three';
import { COURSE, Ring } from './course';
import { DroneState } from './sim';
import { terrainHeight, WATER_LEVEL, WORLD_SIZE } from './terrain';

const SKY = new THREE.Color('#9fc6e6');
const RING_NEXT = new THREE.Color('#ffb547');
const RING_LATER = new THREE.Color('#ffffff');
const RING_DONE = new THREE.Color('#4fd1c5');

/** Mulberry32: a tiny seeded PRNG so trees land in the same places every load. */
function seeded(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function terrainColour(h: number, out: THREE.Color): THREE.Color {
  if (h < WATER_LEVEL + 1.2) return out.set('#d9c58f'); // sand
  if (h < 14) return out.set('#6fa65a').lerp(new THREE.Color('#4f8a45'), Math.min(1, h / 14));
  if (h < 30) return out.set('#4f8a45').lerp(new THREE.Color('#857a66'), (h - 14) / 16);
  if (h < 48) return out.set('#857a66');
  return out.set('#f2f4f7'); // snow
}

function buildTerrain(): THREE.Mesh {
  const segments = 200;
  const geometry = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const colours = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = terrainHeight(pos.getX(i), pos.getZ(i));
    pos.setY(i, h);
    terrainColour(h, c).toArray(colours, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function buildWater(): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE),
    new THREE.MeshLambertMaterial({ color: '#3d7fb0', transparent: true, opacity: 0.85 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = WATER_LEVEL;
  return mesh;
}

function buildTrees(): THREE.Group {
  const rand = seeded(7);
  const group = new THREE.Group();
  const count = 900;
  const trunk = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.25, 0.35, 1.6, 5),
    new THREE.MeshLambertMaterial({ color: '#6b4a2f' }),
    count
  );
  const crown = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1.6, 4.2, 6),
    new THREE.MeshLambertMaterial({ color: '#2f6b3a', flatShading: true }),
    count
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  let placed = 0;
  for (let tries = 0; tries < count * 6 && placed < count; tries++) {
    const x = (rand() - 0.5) * WORLD_SIZE * 0.85;
    const z = (rand() - 0.5) * WORLD_SIZE * 0.85;
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1.5 || h > 30 || Math.hypot(x, z) < 30) continue;
    if (COURSE.some((r) => Math.hypot(r.x - x, r.z - z) < 10)) continue;
    const scale = 0.7 + rand() * 0.9;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * Math.PI * 2);
    s.set(scale, scale, scale);
    m.compose(p.set(x, h + 0.8 * scale, z), q, s);
    trunk.setMatrixAt(placed, m);
    m.compose(p.set(x, h + 3.4 * scale, z), q, s);
    crown.setMatrixAt(placed, m);
    placed++;
  }
  trunk.count = crown.count = placed;
  crown.castShadow = true;
  group.add(trunk, crown);
  return group;
}

function buildLaunchPad(): THREE.Group {
  const group = new THREE.Group();
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(6, 6, 0.2, 40),
    new THREE.MeshLambertMaterial({ color: '#2b3442' })
  );
  pad.position.y = 0.1;
  pad.receiveShadow = true;
  const mark = new THREE.Mesh(
    new THREE.RingGeometry(3.2, 3.8, 40),
    new THREE.MeshBasicMaterial({ color: '#ffb547', side: THREE.DoubleSide })
  );
  mark.rotation.x = -Math.PI / 2;
  mark.position.y = 0.21;
  group.add(pad, mark);
  return group;
}

/** Original quadcopter: a flat body, four arms in an X, and spinning rotor discs. */
export class DroneModel {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly rotors: THREE.Mesh[] = [];
  private spin = 0;

  constructor(colour: string) {
    const shell = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.45, metalness: 0.2 });
    const dark = new THREE.MeshStandardMaterial({ color: '#1d232c', roughness: 0.7 });

    const core = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.9), shell);
    core.castShadow = true;
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), dark);
    canopy.position.set(0, 0.1, -0.1);
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 10, 8),
      new THREE.MeshBasicMaterial({ color: '#4fd1c5' })
    );
    eye.position.set(0, 0, -0.47);
    this.body.add(core, canopy, eye);

    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.95), dark);
      arm.position.set(sx * 0.42, 0, sz * 0.42);
      arm.rotation.y = Math.atan2(sx, sz);
      arm.castShadow = true;
      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 10), dark);
      motor.position.set(sx * 0.75, 0.07, sz * 0.75);
      const rotor = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.38, 0.015, 20),
        new THREE.MeshBasicMaterial({ color: '#d8dee6', transparent: true, opacity: 0.35 })
      );
      rotor.position.set(sx * 0.75, 0.15, sz * 0.75);
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.72, 0.012, 0.06),
        new THREE.MeshBasicMaterial({ color: '#2a2f36' })
      );
      rotor.add(blade);
      this.rotors.push(rotor);
      this.body.add(arm, motor, rotor);
      // Front arms get a coloured light so heading reads at a distance.
      if (sz < 0) {
        const led = new THREE.Mesh(
          new THREE.SphereGeometry(0.05, 8, 6),
          new THREE.MeshBasicMaterial({ color: sx > 0 ? '#59e36b' : '#ff5b5b' })
        );
        led.position.set(sx * 0.75, -0.04, sz * 0.75);
        this.body.add(led);
      }
    }
    this.root.add(this.body);
    this.root.scale.setScalar(1.6);
  }

  update(drone: DroneState, dt: number): void {
    this.root.position.set(drone.x, drone.y + 0.25, drone.z);
    this.root.rotation.set(0, drone.yaw, 0);
    // Body leans: forward stick pitches the nose down, right stick rolls right.
    this.body.rotation.set(-drone.pitch, 0, -drone.bank, 'YXZ');
    this.spin += dt * (6 + drone.rotor * 50);
    this.rotors.forEach((r, i) => (r.rotation.y = i % 2 ? this.spin : -this.spin));
    this.root.visible = drone.crashTimer <= 0 || Math.floor(drone.crashTimer * 8) % 2 === 0;
  }
}

class RingMarker {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshStandardMaterial;

  constructor(ring: Ring) {
    this.material = new THREE.MeshStandardMaterial({
      color: RING_LATER, emissive: RING_LATER, emissiveIntensity: 0.15, roughness: 0.4,
    });
    this.mesh = new THREE.Mesh(new THREE.TorusGeometry(ring.radius, 0.35, 10, 48), this.material);
    this.mesh.position.set(ring.x, ring.y, ring.z);
    this.mesh.rotation.y = ring.yaw;
  }

  setState(state: 'next' | 'later' | 'done', time: number): void {
    const colour = state === 'next' ? RING_NEXT : state === 'done' ? RING_DONE : RING_LATER;
    this.material.color.copy(colour);
    this.material.emissive.copy(colour);
    this.material.emissiveIntensity = state === 'next' ? 0.7 + Math.sin(time * 5) * 0.25 : 0.12;
    this.material.opacity = state === 'later' ? 0.55 : 1;
    this.material.transparent = state === 'later';
  }
}

export class SkyScene {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(65, 1, 0.1, 1400);
  private readonly sun = new THREE.DirectionalLight('#fff4e0', 1.6);
  private readonly models = new Map<string, DroneModel>();
  private readonly rings: RingMarker[];
  private readonly arrow: THREE.Mesh;
  private readonly camPos = new THREE.Vector3(0, 6, 14);
  private readonly camLook = new THREE.Vector3();
  private time = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.background = SKY;
    this.scene.fog = new THREE.Fog(SKY, 120, 520);
    this.scene.add(new THREE.HemisphereLight('#dceaff', '#55663f', 0.9));
    this.sun.position.set(60, 120, 40);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -40;
    sc.right = sc.top = 40;
    sc.near = 10;
    sc.far = 300;
    this.scene.add(this.sun, this.sun.target);

    this.scene.add(buildTerrain(), buildWater(), buildTrees(), buildLaunchPad());
    this.rings = COURSE.map((r) => new RingMarker(r));
    this.rings.forEach((r) => this.scene.add(r.mesh));

    // A small chevron floating ahead of the drone, pointing at the next ring.
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, -1.3);
    arrowShape.lineTo(0.8, 0.7);
    arrowShape.lineTo(0, 0.2);
    arrowShape.lineTo(-0.8, 0.7);
    arrowShape.closePath();
    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    arrowGeo.rotateX(Math.PI / 2); // tip now points along -z
    this.arrow = new THREE.Mesh(
      arrowGeo,
      new THREE.MeshBasicMaterial({ color: '#ffb547', side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    this.scene.add(this.arrow);
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.floor(w * this.renderer.getPixelRatio())
      || this.canvas.height !== Math.floor(h * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
    }
  }

  private modelFor(id: string, index: number): DroneModel {
    let model = this.models.get(id);
    if (!model) {
      const palette = ['#e8eef5', '#ffb547', '#ff7aa2', '#7aa8ff'];
      model = new DroneModel(palette[index % palette.length]);
      this.models.set(id, model);
      this.scene.add(model.root);
    }
    return model;
  }

  /** Draw one frame, following `followId` with the chase camera. */
  render(drones: Map<string, DroneState>, followId: string | null, dt: number): void {
    this.time += dt;
    this.resize();

    let i = 0;
    for (const [id, drone] of drones) this.modelFor(id, i++).update(drone, dt);
    for (const [id, model] of this.models) {
      if (!drones.has(id)) {
        this.scene.remove(model.root);
        this.models.delete(id);
      }
    }

    const target = followId ? drones.get(followId) : undefined;
    if (target) {
      const next = target.nextRing;
      this.rings.forEach((r, idx) => {
        const done = target.lapTime !== null && idx < next && target.ringsThisLap > 0;
        r.setState(idx === next ? 'next' : done ? 'done' : 'later', this.time);
      });
      this.followCamera(target, dt);
      this.pointArrow(target);
      // Keep the shadow box centred on the action.
      this.sun.position.set(target.x + 60, target.y + 120, target.z + 40);
      this.sun.target.position.set(target.x, target.y, target.z);
    }
    this.renderer.render(this.scene, this.camera);
  }

  private followCamera(d: DroneState, dt: number): void {
    const back = 11;
    const up = 4.5;
    const desired = new THREE.Vector3(d.x + Math.sin(d.yaw) * back, d.y + up, d.z + Math.cos(d.yaw) * back);
    const ground = terrainHeight(desired.x, desired.z) + 1.5;
    desired.y = Math.max(desired.y, ground, WATER_LEVEL + 1.5);
    const k = 1 - Math.exp(-4 * dt);
    this.camPos.lerp(desired, k);
    this.camLook.lerp(new THREE.Vector3(d.x, d.y + 1, d.z), 1 - Math.exp(-10 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private pointArrow(d: DroneState): void {
    const ring = COURSE[d.nextRing];
    const dx = ring.x - d.x;
    const dz = ring.z - d.z;
    const dist = Math.hypot(dx, dz);
    this.arrow.visible = dist > 12 && d.crashTimer <= 0;
    // Arrow geometry points along -z after the rotateX above.
    this.arrow.position.set(d.x - Math.sin(d.yaw) * 3.2, d.y + 1.6, d.z - Math.cos(d.yaw) * 3.2);
    this.arrow.rotation.set(0, Math.atan2(-dx, -dz), 0);
  }
}
