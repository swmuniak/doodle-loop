declare module 'onnxruntime-node' {
  export class Tensor {
    readonly dims: readonly number[];
    readonly type: string;
    readonly data: Float32Array | Int32Array | Uint8Array | BigInt64Array;
    constructor(
      type: 'float32' | 'int32' | 'uint8' | 'int64',
      data: Float32Array | Int32Array | Uint8Array | BigInt64Array,
      dims: readonly number[]
    );
  }

  export interface InferenceSessionOptions {
    executionProviders?: string[];
    graphOptimizationLevel?: 'disabled' | 'basic' | 'extended' | 'all';
    intraOpNumThreads?: number;
    interOpNumThreads?: number;
    executionMode?: 'sequential' | 'parallel';
  }

  export class InferenceSession {
    readonly inputNames: readonly string[];
    readonly outputNames: readonly string[];
    static create(path: string, options?: InferenceSessionOptions): Promise<InferenceSession>;
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  }

  const ort: {
    Tensor: typeof Tensor;
    InferenceSession: typeof InferenceSession;
  };
  export default ort;
}
