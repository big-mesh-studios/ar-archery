/**
 * Keyboard, mouse and touch input.
 *
 * Three ways to aim, none of which use on-screen arrow buttons:
 * - **Mouse**: click the canvas once to capture the pointer. Raw `movementX/Y`
 *   then drives the aim with no screen-edge limit. `Esc` releases the pointer
 *   so the HUD can be used; click the view again to re-capture.
 * - **Touch / pen**: drag anywhere on the view to aim. Drag and the on-screen
 *   Draw button are tracked as separate pointers, so one finger can aim while
 *   another holds the draw.
 * - **Keyboard**: arrows / WASD nudge the aim, with `Shift` (or Fine aim) for
 *   quarter sensitivity.
 *
 * Drawing is hold-to-charge and release-to-shoot: hold `Space` / `Enter` / `F`,
 * hold the left mouse button while the pointer is captured, or hold the HUD
 * Draw button. Releasing fires; the longer the hold, the more power.
 */

export interface InputHandlers {
  onOrbit(deltaX: number, deltaY: number): void;
  onZoom(delta: number): void;
  onAimYaw(direction: number): void;
  onAimPitch(direction: number): void;
  onDrawStart(): void;
  onDrawRelease(): void;
  onDrawCancel(): void;
  onReset(): void;
  canShoot(): boolean;
}

const DRAW_KEYS = new Set(["Space", "Enter", "KeyF"]);

/** Base sensitivity multiplier for Shift / Fine aim. */
export const FINE_SCALE = 0.25;

/** Fingers move fewer pixels than a mouse; compensate a little. */
const TOUCH_BOOST = 1.15;

interface DragPointer {
  x: number;
  y: number;
  readonly kind: "mouse" | "touch";
}

type DrawSource = "key" | "mouse";

const isTextEntry = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
};

export const createInput = (
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): (() => void) => {
  /** Active touch / pen / mouse-fallback drags, keyed by pointer id. */
  const drags = new Map<number, DragPointer>();
  let shiftHeld = false;
  let fineAim = false;
  let pointerLocked = false;
  let lockPending = false;
  let keyDrawing = false;
  let mouseDrawing = false;

  const precision = (): number => (shiftHeld || fineAim ? FINE_SCALE : 1);

  const setCursor = (): void => {
    canvas.style.cursor = pointerLocked
      ? "none"
      : drags.size > 0
        ? "grabbing"
        : "grab";
  };

  const beginDraw = (source: DrawSource): void => {
    if (keyDrawing || mouseDrawing) return;
    if (!handlers.canShoot()) return;
    if (source === "key") keyDrawing = true;
    else mouseDrawing = true;
    handlers.onDrawStart();
  };

  const endDraw = (source: DrawSource): void => {
    if (source === "key" ? !keyDrawing : !mouseDrawing) return;
    if (source === "key") keyDrawing = false;
    else mouseDrawing = false;
    handlers.onDrawRelease();
  };

  const cancelDraw = (): void => {
    if (!keyDrawing && !mouseDrawing) return;
    keyDrawing = false;
    mouseDrawing = false;
    handlers.onDrawCancel();
  };

  const requestPointerLock = (): void => {
    if (pointerLocked || lockPending) return;
    if (typeof canvas.requestPointerLock !== "function") return;
    lockPending = true;
    try {
      const request = canvas.requestPointerLock();
      if (request instanceof Promise) {
        void request.catch(() => {
          lockPending = false;
        });
      }
    } catch {
      // Lock refused; dragging still aims.
      lockPending = false;
    }
  };

  const capture = (event: PointerEvent): void => {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; the drag still works.
    }
  };

  const onPointerDown = (event: PointerEvent): void => {
    const isMouse = event.pointerType === "mouse" || event.pointerType === "";
    if (
      isMouse ? event.button !== 0 : event.button !== 0 && event.button !== -1
    )
      return;

    event.preventDefault();

    if (isMouse && !pointerLocked) {
      // First click captures the mouse. Don't also start a draw from that same
      // click; once captured, holding the left button draws.
      requestPointerLock();
    } else if (isMouse && pointerLocked) {
      beginDraw("mouse");
    }

    drags.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      kind: isMouse ? "mouse" : "touch",
    });
    capture(event);
    setCursor();
  };

  const onPointerMove = (event: PointerEvent): void => {
    const scale = precision();

    if (pointerLocked) {
      const mx = event.movementX || 0;
      const my = event.movementY || 0;
      if (mx !== 0 || my !== 0) handlers.onOrbit(mx * scale, my * scale);
      return;
    }

    const drag = drags.get(event.pointerId);
    if (drag === undefined) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (dx === 0 && dy === 0) return;

    const boost = drag.kind === "touch" ? TOUCH_BOOST : 1;
    handlers.onOrbit(dx * scale * boost, dy * scale * boost);
  };

  const onPointerUp = (event: PointerEvent): void => {
    drags.delete(event.pointerId);
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    const isMouse = event.pointerType === "mouse" || event.pointerType === "";
    if (isMouse) endDraw("mouse");
    setCursor();
  };

  const onPointerCancel = (event: PointerEvent): void => {
    drags.delete(event.pointerId);
    const isMouse = event.pointerType === "mouse" || event.pointerType === "";
    if (isMouse) cancelDraw();
    setCursor();
  };

  const onWheel = (event: WheelEvent): void => {
    handlers.onZoom(event.deltaY);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isTextEntry(event.target)) return;

    if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
      shiftHeld = true;
    }

    const fineScale = precision();

    // Aiming keys repeat while held; Shift makes nudges fine.
    switch (event.code) {
      case "ArrowLeft":
      case "KeyA":
        event.preventDefault();
        handlers.onAimYaw(-fineScale);
        return;
      case "ArrowRight":
      case "KeyD":
        event.preventDefault();
        handlers.onAimYaw(fineScale);
        return;
      case "ArrowUp":
      case "KeyW":
        event.preventDefault();
        handlers.onAimPitch(fineScale);
        return;
      case "ArrowDown":
      case "KeyS":
        event.preventDefault();
        handlers.onAimPitch(-fineScale);
        return;
      case "KeyR":
        if (!event.repeat) handlers.onReset();
        return;
      default:
        break;
    }

    if (DRAW_KEYS.has(event.code)) {
      event.preventDefault();
      if (!event.repeat) beginDraw("key");
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
      shiftHeld = false;
    }
    if (DRAW_KEYS.has(event.code)) {
      event.preventDefault();
      endDraw("key");
    }
  };

  const onBlur = (): void => {
    cancelDraw();
    drags.clear();
    shiftHeld = false;
    lockPending = false;
    setCursor();
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") onBlur();
  };

  const onPointerLockChange = (): void => {
    pointerLocked = document.pointerLockElement === canvas;
    lockPending = false;
    if (!pointerLocked) {
      drags.clear();
      cancelDraw();
    }
    setCursor();
    window.dispatchEvent(
      new CustomEvent<boolean>("archery:pointerlock", {
        detail: pointerLocked,
      }),
    );
  };

  const onPointerLockError = (): void => {
    lockPending = false;
    window.dispatchEvent(
      new CustomEvent<boolean>("archery:pointerlock", { detail: false }),
    );
  };

  // Lets the game hand the cursor back (e.g. on the match-complete card).
  const onReleasePointer = (): void => {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  };

  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibilityChange);
  document.addEventListener("pointerlockchange", onPointerLockChange);
  document.addEventListener("pointerlockerror", onPointerLockError);
  window.addEventListener("archery:releasepointer", onReleasePointer);

  // Fine-aim toggle, exposed to the HUD via a custom event.
  const onFineAim = (event: Event): void => {
    const detail = (event as CustomEvent<boolean>).detail;
    fineAim = typeof detail === "boolean" ? detail : !fineAim;
  };
  window.addEventListener("archery:fineaim", onFineAim);

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerCancel);
    canvas.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("pointerlockchange", onPointerLockChange);
    document.removeEventListener("pointerlockerror", onPointerLockError);
    window.removeEventListener("archery:fineaim", onFineAim);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  };
};
