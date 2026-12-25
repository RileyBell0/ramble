/** The little of d3-force-3d and d3-octree the map uses; they ship no types of their own. */
declare module "d3-force-3d" {
  type Simulation = {
    force(name: string, force: unknown): Simulation;
    alpha(): number;
    alpha(to: number): Simulation;
    stop(): Simulation;
    tick(): Simulation;
  };
  export function forceSimulation(nodes: unknown[], dimensions: number): Simulation;
}
declare module "d3-octree" {
  export type Octree<T> = {
    visitAfter(each: (node: object, x0: number, y0: number, z0: number, x1: number) => void): Octree<T>;
  };
  export function octree<T>(all: T[], x: (one: T) => number, y: (one: T) => number, z: (one: T) => number): Octree<T>;
}
