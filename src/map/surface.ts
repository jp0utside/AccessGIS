// What modes may ask of the visible map. Modes never touch the ArcGIS view directly, so they
// work the same with the real map, with no map (tests, a failed load) or with the screen off.

import type { FeatureFacts } from '../commands/types';
import type { BBox, Direction8 } from '../data/types';

export interface MapSurface {
  /** Draw this layer as the one the focus moves through. */
  setFocusLayer(layerId: string): void;
  /** Mark the focused feature, or remove the mark. */
  highlight(target: FeatureFacts | null): void;
  /** Mark a feature that is offered but not yet chosen (switch scanning). */
  candidate(target: FeatureFacts | null): void;
  /** Outline a grid cell. */
  outline(bbox: BBox | null): void;
  /** Show the focus region and keep the view on it. */
  region(bbox: BBox | null): void;
  /** Change the view to hold all the boxes. */
  fit(boxes: BBox[]): void;
  zoom(dir: 'in' | 'out'): void;
  pan(direction: Direction8, meters: number): void;
  /** Remove highlight, candidate, outline and region. */
  clear(): void;
  destroy(): void;
}

/** A surface that draws nothing. */
export class NullSurface implements MapSurface {
  setFocusLayer(): void {}
  highlight(): void {}
  candidate(): void {}
  outline(): void {}
  region(): void {}
  fit(): void {}
  zoom(): void {}
  pan(): void {}
  clear(): void {}
  destroy(): void {}
}

/** A surface that records what it was asked to do, for tests. */
export class RecordingSurface implements MapSurface {
  readonly calls: { method: keyof MapSurface; args: unknown[] }[] = [];
  private record(method: keyof MapSurface, ...args: unknown[]): void {
    this.calls.push({ method, args });
  }
  last(method: keyof MapSurface): unknown[] | undefined {
    for (let i = this.calls.length - 1; i >= 0; i--) {
      if (this.calls[i]!.method === method) return this.calls[i]!.args;
    }
    return undefined;
  }
  setFocusLayer(layerId: string): void {
    this.record('setFocusLayer', layerId);
  }
  highlight(target: FeatureFacts | null): void {
    this.record('highlight', target);
  }
  candidate(target: FeatureFacts | null): void {
    this.record('candidate', target);
  }
  outline(bbox: BBox | null): void {
    this.record('outline', bbox);
  }
  region(bbox: BBox | null): void {
    this.record('region', bbox);
  }
  fit(boxes: BBox[]): void {
    this.record('fit', boxes);
  }
  zoom(dir: 'in' | 'out'): void {
    this.record('zoom', dir);
  }
  pan(direction: Direction8, meters: number): void {
    this.record('pan', direction, meters);
  }
  clear(): void {
    this.record('clear');
  }
  destroy(): void {
    this.record('destroy');
  }
}
