declare module 'jsfeat' {
  export interface GrayImage {
    cols: number;
    rows: number;
    data: Uint8Array;
  }
  export class pyramid_t {
    constructor(levels: number);
    data: GrayImage[];
    allocate(width: number, height: number, type: number): void;
    build(input: GrayImage, skipFirstLevel: boolean): void;
  }
  export const U8C1_t: number;
  export const imgproc: {
    grayscale(rgba: Uint8ClampedArray, width: number, height: number, target: GrayImage): void;
  };
  export const optical_flow_lk: {
    track(
      from: pyramid_t,
      to: pyramid_t,
      points: Float32Array,
      tracked: Float32Array,
      count: number,
      window: number,
      iterations: number,
      status: Uint8Array
    ): void;
  };
}
