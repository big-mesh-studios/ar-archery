/** Scoring targets on stands, rendered with a painted concentric-ring face. */

import {
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Texture,
  Vector3,
  type Scene,
} from "@random-mesh/rmsl/scene";
import { heightAt, type BakedCourse } from "@ar-archery/course";
import type { ArcheryTarget } from "@ar-archery/engine";
import { BLACK, BLUE, GOLD, RED, WHITE } from "@ar-archery/engine";

export interface TargetView {
  readonly group: Group;
  /** Re-render which targets remain standing. */
  setTargets(targets: readonly ArcheryTarget[]): void;
  dispose(): void;
}

/** Paint the classic WA target face onto a canvas. */
export const createTargetTexture = (
  target: ArcheryTarget,
): HTMLCanvasElement => {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("A 2D context is required for targets.");

  const centre = size / 2;
  const zones = [...target.zones].sort((a, b) => b.radius - a.radius); // outer first
  const outer = target.radius;

  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, size, size);

  for (const zone of zones) {
    const r = (zone.radius / outer) * (size / 2 - 8);
    ctx.beginPath();
    ctx.arc(centre, centre, r, 0, Math.PI * 2);
    ctx.fillStyle = zone.color ?? WHITE;
    ctx.fill();
  }

  // Ring boundaries.
  ctx.strokeStyle = "rgba(30,30,30,0.45)";
  ctx.lineWidth = 1.5;
  for (const zone of zones) {
    const r = (zone.radius / outer) * (size / 2 - 8);
    ctx.beginPath();
    ctx.arc(centre, centre, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Centre cross for the innermost "X".
  ctx.strokeStyle = BLACK;
  ctx.lineWidth = 3;
  const innermost = target.zones[0]?.radius ?? outer * 0.1;
  const innerR = (innermost / outer) * (size / 2 - 8) * 0.5;
  ctx.beginPath();
  ctx.moveTo(centre - innerR, centre - innerR);
  ctx.lineTo(centre + innerR, centre + innerR);
  ctx.moveTo(centre + innerR, centre - innerR);
  ctx.lineTo(centre - innerR, centre + innerR);
  ctx.stroke();

  void BLUE;
  void GOLD;
  void RED;
  return canvas;
};

export const createTargetView = (
  scene: Scene,
  course: BakedCourse,
): TargetView => {
  const group = new Group();
  group.name = "targets";
  scene.add(group);

  const poleMaterial = new MeshLambertMaterial({ color: 0x4a3a2a });
  const footMaterial = new MeshLambertMaterial({ color: 0x333333 });
  const disposables: { dispose(): void }[] = [];

  let rendered = new Map<number, Group>();

  const clear = (): void => {
    for (const child of rendered.values()) group.remove(child);
    rendered = new Map();
  };

  const makeTarget = (target: ArcheryTarget): Group => {
    const holder = new Group();
    const x = target.position.x;
    const z = target.position.z;
    const ground = heightAt(course, x, z);
    const faceCentre = target.position;

    // Face: textured square plane sized to the scoring diameter.
    const faceGeometry = new PlaneGeometry(
      target.radius * 2,
      target.radius * 2,
    );
    const texture = new Texture(createTargetTexture(target));
    const faceMaterial = new MeshBasicMaterial({
      color: 0xffffff,
      map: texture,
    });
    const face = new Mesh(faceGeometry, faceMaterial);
    face.position.set(faceCentre.x, faceCentre.y, faceCentre.z);

    // Face orientation: plane +z toward `target.normal`.
    const normal = new Vector3(target.normal.x, 0, target.normal.z).normalize();
    const matrix = new Matrix4();
    const eye = normal
      .clone()
      .add(new Vector3(faceCentre.x, faceCentre.y, faceCentre.z));
    matrix.lookAt(
      eye,
      new Vector3(faceCentre.x, faceCentre.y, faceCentre.z),
      new Vector3(0, 1, 0),
    );
    const q = new Quaternion();
    q.setFromRotationMatrix(matrix);
    face.quaternion.copy(q);
    face.name = `target-${target.id}-face`;
    holder.add(face);

    // Stand: single pole + foot + crossbar at the back of the target.
    const poleHeight = Math.max(
      0.3,
      faceCentre.y - ground - target.radius * 0.25,
    );
    const poleGeometry = new CylinderGeometry(0.045, 0.055, poleHeight, 6);
    const pole = new Mesh(poleGeometry, poleMaterial);
    // Pole stands slightly behind the face along -normal.
    const poleOffset = normal.clone().multiplyScalar(-target.radius * 0.2);
    pole.position.set(
      x + poleOffset.x,
      ground + poleHeight / 2,
      z + poleOffset.z,
    );
    holder.add(pole);

    const footGeometry = new CylinderGeometry(0.16, 0.2, 0.05, 8);
    const foot = new Mesh(footGeometry, footMaterial);
    foot.position.set(x + poleOffset.x, ground + 0.025, z + poleOffset.z);
    holder.add(foot);

    // A second leg on the other side keeps a two-legged stand.
    const legGeometry = new CylinderGeometry(0.035, 0.045, poleHeight, 6);
    const leg2 = new Mesh(legGeometry, poleMaterial);
    const legOffset = normal.clone().multiplyScalar(-target.radius * 0.2);
    const sideways = new Vector3(0, 1, 0);
    const rightAxis = new Vector3().crossVectors(sideways, normal);
    const sideScale = target.radius * 0.45;
    const rightLen = rightAxis.length();
    const side =
      rightLen > 1e-4
        ? rightAxis.multiplyScalar(sideScale / rightLen)
        : new Vector3(sideScale, 0, 0);
    leg2.position.set(
      x + legOffset.x + side.x,
      ground + poleHeight / 2,
      z + legOffset.z + side.z,
    );
    holder.add(leg2);

    const foot2 = new Mesh(
      new CylinderGeometry(0.14, 0.18, 0.05, 8),
      footMaterial,
    );
    foot2.position.set(leg2.position.x, ground + 0.025, leg2.position.z);
    holder.add(foot2);

    disposables.push(faceGeometry, poleGeometry, footGeometry, legGeometry);

    return holder;
  };

  return {
    group,
    setTargets(targets) {
      clear();
      for (const target of targets) {
        const holder = makeTarget(target);
        rendered.set(target.id, holder);
        group.add(holder);
      }
    },
    dispose() {
      clear();
      for (const d of disposables) d.dispose();
      scene.remove(group);
    },
  };
};
