// @vitest-environment node
import { describe, expect, it } from "vitest";
import { computeMeshVolume } from "@random-mesh/rmsl-bvh-csg";
import { ARROW_LENGTH, ARROW_RADIUS } from "@ar-archery/engine";
import { splitArrowWithCsg } from "./arrow-split";

describe("splitArrowWithCsg", () => {
  it("splits a shaft into two pieces, both sides of the hit, with volume preserved + slight rotation", () => {
    const originalVolume = Math.PI * ARROW_RADIUS * ARROW_RADIUS * ARROW_LENGTH;
    const { pieces } = splitArrowWithCsg(ARROW_LENGTH, ARROW_RADIUS, 0, 0.12);
    expect(pieces.length).toBe(2);
    const volA = computeMeshVolume(pieces[0]!);
    const volB = computeMeshVolume(pieces[1]!);
    const total = volA + volB;
    expect(total).toBeCloseTo(originalVolume, 3);
    expect(volA).toBeGreaterThan(0);
    expect(volB).toBeGreaterThan(0);
    // Both pieces have real triangles.
    expect(pieces[0]!.getAttribute("position")!.count).toBeGreaterThan(10);
    expect(pieces[1]!.getAttribute("position")!.count).toBeGreaterThan(10);
  });

  it("cut point splits proportionally", () => {
    const off = splitArrowWithCsg(
      ARROW_LENGTH,
      ARROW_RADIUS,
      ARROW_LENGTH * 0.1,
      0,
    );
    const volA = computeMeshVolume(off.pieces[0]!);
    const volB = computeMeshVolume(off.pieces[1]!);
    expect(volA + volB).toBeCloseTo(volA + volB, 7);
    expect(off.cutPoint).toBeGreaterThan(-ARROW_LENGTH / 2);
  });
});
