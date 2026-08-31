import type { FeatureVector } from "../types/index.js";

type SplitNode = {
  feature: keyof FeatureVector;
  splitValue: number;
  left: IsolationTreeNode;
  right: IsolationTreeNode;
};

type LeafNode = {
  size: number;
};

type IsolationTreeNode = SplitNode | LeafNode;

export class IsolationForest {
  private trees: IsolationTreeNode[] = [];
  private sampleSize: number;

  /**
   * @param rng Optional seeded RNG. Defaults to Math.random() for backward compat,
   * but pass a seeded function (e.g. makeRng(seed)) for full reproducibility.
   */
  constructor(private numTrees: number = 100, sampleSize: number = 256, private rng: () => number = Math.random) {
    this.sampleSize = sampleSize;
  }

  public train(data: FeatureVector[]) {
    this.trees = [];
    const actualSampleSize = Math.min(this.sampleSize, data.length);
    if (actualSampleSize <= 1) return; // Cannot train on 0 or 1 samples

    for (let i = 0; i < this.numTrees; i++) {
      const sample = this.shuffleAndSample(data, actualSampleSize);
      this.trees.push(this.buildTree(sample, 0, Math.ceil(Math.log2(actualSampleSize))));
    }
  }

  public score(x: FeatureVector): number {
    if (this.trees.length === 0) return 0;

    let pathLengthSum = 0;
    for (const tree of this.trees) {
      pathLengthSum += this.pathLength(x, tree, 0);
    }
    const avgPathLength = pathLengthSum / this.numTrees;

    const c = this.cFactor(this.sampleSize);
    return Math.pow(2, - (avgPathLength / c));
  }

  private shuffleAndSample(data: FeatureVector[], size: number): FeatureVector[] {
    const arr = [...data];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr.slice(0, size);
  }

  private buildTree(data: FeatureVector[], currentHeight: number, maxHeight: number): IsolationTreeNode {
    if (data.length <= 1 || currentHeight >= maxHeight) {
      return { size: data.length };
    }

    const features = Object.keys(data[0]) as Array<keyof FeatureVector>;
    const feature = features[Math.floor(this.rng() * features.length)];

    let min = data[0][feature];
    let max = min;
    for (let i = 1; i < data.length; i++) {
      const val = data[i][feature];
      if (val < min) min = val;
      if (val > max) max = val;
    }

    if (min === max) {
      return { size: data.length };
    }

    const splitValue = min + this.rng() * (max - min);

    const left: FeatureVector[] = [];
    const right: FeatureVector[] = [];
    for (const p of data) {
      if (p[feature] < splitValue) {
        left.push(p);
      } else {
        right.push(p);
      }
    }

    return {
      feature,
      splitValue,
      left: this.buildTree(left, currentHeight + 1, maxHeight),
      right: this.buildTree(right, currentHeight + 1, maxHeight)
    };
  }

  private pathLength(x: FeatureVector, node: IsolationTreeNode, currentLength: number): number {
    if ('size' in node) {
      if (node.size <= 1) return currentLength;
      return currentLength + this.cFactor(node.size);
    }
    if (x[node.feature] < node.splitValue) {
      return this.pathLength(x, node.left, currentLength + 1);
    } else {
      return this.pathLength(x, node.right, currentLength + 1);
    }
  }

  private cFactor(n: number): number {
    if (n <= 1) return 0;
    // H(i) harmonic number approximation: ln(i) + 0.5772156649 (Euler's constant)
    const h = Math.log(n - 1) + 0.5772156649;
    return 2 * h - (2 * (n - 1) / n);
  }
}
