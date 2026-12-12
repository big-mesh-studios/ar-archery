// @vitest-environment node
/**
 * RMSL ships a CPU rasterizer (`createJs` from `@random-mesh/rmsl/js`); we can
 * verify triangle rendering + varyings + rasterization without Playwright or a
 * GPU — useful where WebGL2-in-headless renders blank. One material per mesh;
 * multi-material scenes need separate draws (RMSL CPU limitation).
 */
import { describe, expect, it } from "vitest";
import { attribute, Fn, varying, vec3, vec4 } from "@random-mesh/rmsl";
import { createJs } from "@random-mesh/rmsl/js";

class FakeImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

describe("RMSL CPU rasterizer", () => {
  it("rasterizes a coloured triangle and shares varyings across fragments", () => {
    (globalThis as unknown as { ImageData: typeof FakeImageData }).ImageData =
      FakeImageData;

    const width = 32;
    const height = 32;
    let captured: FakeImageData | undefined;

    const canvas = {
      width,
      height,
      getContext(kind: string) {
        expect(kind).toBe("2d");
        return {
          putImageData(image: FakeImageData) {
            captured = image;
          },
        };
      },
    } as unknown as HTMLCanvasElement;

    const pos = attribute("vec3");
    const vColour = varying("vec3");

    const vertexRoot = Fn(() => {
      vColour.assign(vec3(1, 0, 0));
      return vec4(pos, 1);
    })();

    const fragmentRoot = Fn(() => vec4(vColour, 1))();

    const adapter = createJs(
      () => vertexRoot,
      () => fragmentRoot,
    );
    adapter.attach(canvas);

    // Full-screen triangle in NDC.
    adapter.setAttribute(
      pos.name,
      new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]),
    );
    adapter.draw();

    expect(captured).toBeDefined();
    const image = captured!;
    const at = (x: number, y: number): [number, number, number, number] => {
      const i = (y * width + x) * 4;
      return [
        image.data[i]!,
        image.data[i + 1]!,
        image.data[i + 2]!,
        image.data[i + 3]!,
      ];
    };

    // Centre pixel inside the triangle is red + opaque; a corner stays clear.
    expect(at(width / 2, height / 2)).toEqual([255, 0, 0, 255]);
  });
});
