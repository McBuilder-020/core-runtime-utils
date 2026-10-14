declare module 'canvas-confetti' {
  interface Options {
    particleCount?: number;
    angle?: number;
    spread?: number;
    origin?: { x?: number; y?: number };
    colors?: string[];
    shapes?: string[];
    scalar?: number;
    zIndex?: number;
    resize?: boolean;
    useWorker?: boolean;
    gravity?: number;
    drift?: number;
    ticks?: number;
    disableForReducedMotion?: boolean;
  }

  interface ConfettiInstance {
    (options?: Options): Promise<null>;
  }

  function confetti(options?: Options): Promise<null>;
  namespace confetti {
    function create(canvas: HTMLCanvasElement, options?: Options): ConfettiInstance;
  }
  export default confetti;
}

