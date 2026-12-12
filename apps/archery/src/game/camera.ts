/**
 * Address + arrow-lock camera for archery.
 *
 * While an arrow is in the air the camera is *attached* to it: each frame the
 * camera moves by exactly the arrow's translation and looks straight at it.
 * A chase camera that smooths toward a point behind the arrow cannot keep up
 * with a 30–58 m/s arrow — the arrow escapes the frame between frames. Locking
 * on means the arrow stays centred and legible for the whole flight.
 */

import { PerspectiveCamera, Vector3 } from "@random-mesh/rmsl/scene";
import { heightAt, type BakedCourse } from "@ar-archery/course";
import type { Vec3 } from "@ar-archery/engine";

export type CameraMode = "address" | "flight";

/** Camera offset from the arrow, in metres, while locked on. */
const LOCK_BACK = 3.4;
const LOCK_HEIGHT = 1.35;
/** Look slightly above the shaft, so the arrow sits low and the path ahead reads. */
const LOCK_LOOK_UP = 0.4;

/** Seconds spent easing from the address view into the lock-on offset. */
const LOCK_BLEND = 0.16;

/** How quickly the lock-on heading swings behind the arrow's flight path. */
const HEADING_SPEED = 7;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export class ArcheryCamera {
  mode: CameraMode = "address";
  zoom = 1;

  private readonly position = new Vector3();
  private readonly look = new Vector3();
  private readonly targetPosition = new Vector3();
  private readonly targetLook = new Vector3();
  private readonly lockStart = new Vector3();
  private readonly lockArrowPoint = new Vector3();
  private readonly lockForward = new Vector3(0, 0, -1);
  private readonly desiredForward = new Vector3(0, 0, -1);
  private lockElapsed = LOCK_BLEND;
  private initialised = false;

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly course: BakedCourse,
  ) {}

  setZoom(delta: number): void {
    this.zoom = clamp(this.zoom * (1 + delta * 0.0012), 0.55, 1.9);
  }

  /** Address view: just behind the shooter, looking down the aim line. */
  address(shooter: Vec3, aimYaw: number, aimPitch: number): void {
    this.mode = "address";
    const forwardX = Math.sin(aimYaw);
    const forwardZ = -Math.cos(aimYaw);
    const rightX = Math.cos(aimYaw);
    const rightZ = Math.sin(aimYaw);
    const horizontal = Math.cos(aimPitch);
    const forwardY = Math.sin(aimPitch);
    const forwardX3 = forwardX * horizontal;
    const forwardZ3 = forwardZ * horizontal;

    const back = 5.6 * this.zoom;
    const height = 2.4;

    this.targetPosition.set(
      shooter.x - forwardX * back + rightX * 1.5,
      shooter.y + height,
      shooter.z - forwardZ * back + rightZ * 1.5,
    );
    this.targetLook.set(
      shooter.x + forwardX3 * 18,
      shooter.y - 1.45 + forwardY * 18 + 1.2,
      shooter.z + forwardZ3 * 18,
    );
  }

  /**
   * Lock the view onto the flying arrow. Called every rendered frame: the
   * camera is rebuilt directly behind the arrow's horizontal flight direction,
   * slightly above it, and looks a little above the shaft so the arrow sits
   * low in frame and the target ahead stays visible. Because the camera offset
   * is rebuilt from the arrow position each frame (not smoothed toward it),
   * the arrow can never escape the frame at full speed.
   */
  lockArrow(arrow: Vec3, direction: Vec3): void {
    if (this.mode !== "flight") {
      this.mode = "flight";
      this.lockStart.copy(this.position);
      this.lockElapsed = 0;
      this.setDesiredForward(direction);
      this.lockForward.copy(this.desiredForward);
    }
    this.setDesiredForward(direction);
    this.lockArrowPoint.set(arrow.x, arrow.y, arrow.z);
  }

  private setDesiredForward(direction: Vec3): void {
    const horizontal = Math.hypot(direction.x, direction.z);
    if (horizontal < 1e-4) return;
    this.desiredForward.set(
      direction.x / horizontal,
      0,
      direction.z / horizontal,
    );
  }

  update(dt: number): void {
    if (!this.initialised) {
      this.position.copy(this.targetPosition);
      this.look.copy(this.targetLook);
      this.initialised = true;
    }

    if (this.mode === "flight") {
      // Ease the heading behind the arrow's current course; the position
      // itself is rebuilt rigidly from the arrow below, so there is no lag.
      const heading = 1 - Math.exp(-HEADING_SPEED * dt);
      this.lockForward.lerp(this.desiredForward, heading);
      if (this.lockForward.lengthSq() < 1e-8) {
        this.lockForward.copy(this.desiredForward);
      } else {
        this.lockForward.normalize();
      }

      const arrow = this.lockArrowPoint;
      const forwardX = this.lockForward.x;
      const forwardZ = this.lockForward.z;
      this.targetPosition.set(
        arrow.x - forwardX * LOCK_BACK,
        arrow.y + LOCK_HEIGHT,
        arrow.z - forwardZ * LOCK_BACK,
      );
      this.targetLook.set(arrow.x, arrow.y + LOCK_LOOK_UP, arrow.z);

      // Rigid tracking after the short blend, so the arrow stays pinned below
      // centre for the whole flight.
      this.lockElapsed = Math.min(LOCK_BLEND, this.lockElapsed + dt);
      const t = this.lockElapsed / LOCK_BLEND;
      const ease = t * t * (3 - 2 * t);
      this.position.copy(this.lockStart).lerp(this.targetPosition, ease);
      this.look.copy(this.targetLook);
    } else {
      const speed = 2.6;
      const alpha = 1 - Math.exp(-speed * dt);
      this.position.lerp(this.targetPosition, alpha);
      this.look.lerp(this.targetLook, Math.min(1, alpha * 1.3));
    }

    const floor =
      heightAt(this.course, this.position.x, this.position.z) + 1.05;
    if (this.position.y < floor) this.position.y = floor;

    this.camera.position.copy(this.position);
    this.camera.lookAt(this.look);
  }
}
