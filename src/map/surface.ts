// What modes may ask of the visible map. Modes never touch the ArcGIS view directly, so they
// work the same with the real map, with no map (tests, a failed load) or with the screen off.

import type { FeatureFacts } from '../commands/types';
import type { BBox, Direction8, LonLat } from '../data/types';

/** The move of the focus that a change of view follows. */
export interface Travel {
  from: LonLat;
  to: LonLat;
}

export interface MotionOptions {
  /** False: the view cuts straight to the new place. */
  animate: boolean;
  /** A move longer than this share of the view width zooms out, pans and zooms back in. */
  jumpShare: number;
}

/** One arrow from the focused feature to a feature next to it. */
export interface ArrowSpec {
  from: LonLat;
  to: LonLat;
  /** True for the arrow on offer: drawn thick, with an arrowhead and the target's name. */
  active: boolean;
  label: string;
}

export type MoveKind = 'cut' | 'glide' | 'travel';

/**
 * How the view gets to a new place. A long move (farther on screen than the set share of the
 * view width) travels: zoom out, pan, zoom back in, so the eye can follow the jump. With motion
 * off the view always cuts.
 */
export function planMove(options: {
  /** Distance on screen between the old and the new focus, or null when it is not known. */
  distancePx: number | null;
  viewWidthPx: number;
  jumpShare: number;
  animate: boolean;
}): MoveKind {
  if (!options.animate) return 'cut';
  if (
    options.distancePx !== null &&
    options.viewWidthPx > 0 &&
    options.distancePx > options.jumpShare * options.viewWidthPx
  )
    return 'travel';
  return 'glide';
}

export interface MapSurface {
  /** Draw this layer as the one the focus moves through. */
  setFocusLayer(layerId: string): void;
  /** Mark the focused feature, or remove the mark. */
  highlight(target: FeatureFacts | null): void;
  /** Mark a feature that is offered but not yet chosen (switch scanning). */
  candidate(target: FeatureFacts | null): void;
  /**
   * Outline a grid cell. With `cursor` the cell itself is what the focus or the scan is on, so
   * it is drawn in the focus standard; without it the outline is plain ink.
   */
  outline(bbox: BBox | null, cursor?: boolean): void;
  /** Show the focus region and keep the view on it. */
  region(bbox: BBox | null): void;
  /** Draw the arrow picker's arrows, or remove them. */
  arrows(arrows: ArrowSpec[] | null): void;
  /** Change the view to hold all the boxes. `travel` says which move of the focus it follows. */
  fit(boxes: BBox[], travel?: Travel): void;
  /** Set how the view moves (the motion and movement sensitivity settings). */
  setMotion(options: MotionOptions): void;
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
  arrows(): void {}
  fit(): void {}
  setMotion(): void {}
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
  outline(bbox: BBox | null, cursor?: boolean): void {
    this.record('outline', bbox, cursor);
  }
  region(bbox: BBox | null): void {
    this.record('region', bbox);
  }
  arrows(arrows: ArrowSpec[] | null): void {
    this.record('arrows', arrows);
  }
  fit(boxes: BBox[], travel?: Travel): void {
    this.record('fit', boxes, travel);
  }
  setMotion(options: MotionOptions): void {
    this.record('setMotion', options);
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
