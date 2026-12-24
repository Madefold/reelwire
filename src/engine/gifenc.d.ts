declare module 'gifenc' {
  type Palette = number[][];
  export function quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number, o?: { format?: 'rgb565' | 'rgb444' | 'rgba4444' }): Palette;
  export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: Palette, format?: 'rgb565' | 'rgb444' | 'rgba4444'): Uint8Array;
  export function GIFEncoder(o?: { auto?: boolean; initialCapacity?: number }): {
    writeHeader(): void; writeFrame(index: Uint8Array, width: number, height: number, o?: { palette?: Palette; first?: boolean; delay?: number; repeat?: number }): void;
    finish(): void; bytes(): Uint8Array<ArrayBuffer>; reset(): void;
  };
}
