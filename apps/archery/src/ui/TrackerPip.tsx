import { onSettled } from "solid-js";
import { POSE_CONNECTIONS, type VisionStatus } from "@ar-archery/vision";
import type { ArcheryTracker } from "../vision/archery-tracker";
import styles from "./hud.module.css";

export interface TrackerPipProps {
  readonly tracker: ArcheryTracker | undefined;
  readonly status: VisionStatus;
}

const STATUS_LABEL: Record<VisionStatus, string> = {
  off: "camera off",
  loading: "loading pose model",
  ready: "pose live",
  simulated: "simulated tracker",
  error: "pose unavailable",
};

/** Mirrored camera + pose skeleton + draw meter. rAF, not Solid, at 60 FPS. */
export function TrackerPip(props: TrackerPipProps) {
  let canvas: HTMLCanvasElement | undefined;

  const sourceLabel = (): string =>
    props.status === "ready"
      ? (props.tracker?.sourceLabel ?? "pose live")
      : STATUS_LABEL[props.status];

  onSettled(() => {
    let frameHandle = 0;
    const draw = (): void => {
      if (canvas !== undefined) paint(canvas, props.tracker);
      frameHandle = requestAnimationFrame(draw);
    };
    frameHandle = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameHandle);
  });

  return (
    <div class={styles.pip}>
      <canvas ref={(element) => (canvas = element)} width={360} height={270} />
      <div class={styles.pipCaption}>{sourceLabel()}</div>
    </div>
  );
}

const paint = (
  canvas: HTMLCanvasElement,
  tracker: ArcheryTracker | undefined,
): void => {
  const context = canvas.getContext("2d");
  if (context === null) return;

  const width = canvas.width;
  const height = canvas.height;
  const frame = tracker?.latest;
  const video = tracker?.videoElement;
  const live =
    video !== undefined && video.readyState >= 2 && video.videoWidth > 0;

  context.clearRect(0, 0, width, height);

  if (live) {
    context.save();
    context.translate(width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, width, height);
    context.restore();
    context.fillStyle = "rgba(3, 10, 8, 0.18)";
    context.fillRect(0, 0, width, height);
  } else {
    paintPlaceholder(context, width, height);
  }

  const landmarks = frame?.detection.landmarks ?? [];
  if (landmarks.length >= 33) {
    context.lineWidth = 1.5;
    context.strokeStyle = "rgba(134, 239, 172, 0.55)";
    for (const [from, to] of POSE_CONNECTIONS) {
      const a = landmarks[from];
      const b = landmarks[to];
      if (a === undefined || b === undefined) continue;
      if ((a.visibility ?? 1) < 0.2 || (b.visibility ?? 1) < 0.2) continue;
      context.beginPath();
      context.moveTo(width - a.x * width, a.y * height);
      context.lineTo(width - b.x * width, b.y * height);
      context.stroke();
    }

    const wrists = [15, 16];
    for (let index = 0; index < landmarks.length; index++) {
      const landmark = landmarks[index]!;
      if ((landmark.visibility ?? 1) < 0.2) continue;
      const isWrist = wrists.includes(index);
      context.fillStyle = isWrist ? "#fef3c7" : "rgba(147, 197, 253, 0.85)";
      context.beginPath();
      context.arc(
        width - landmark.x * width,
        landmark.y * height,
        isWrist ? 4.5 : 2.2,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  }
};

const paintPlaceholder = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void => {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#0b1d16");
  gradient.addColorStop(1, "#07110d");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.strokeStyle = "rgba(134, 239, 172, 0.12)";
  context.lineWidth = 1;
  for (let x = 0; x < width; x += 30) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  }
  for (let y = 0; y < height; y += 30) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }
  context.fillStyle = "rgba(134, 239, 172, 0.55)";
  context.font = "600 13px ui-sans-serif, system-ui, sans-serif";
  context.fillText("NO CAMERA FEED", 14, 24);
};
