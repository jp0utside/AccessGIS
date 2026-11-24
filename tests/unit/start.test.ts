// Starting a mode at a given feature (ModeContext.start), so benchmark tasks give every mode
// the same start (docs/DESIGN.md section 12.2).

import { afterEach, describe, expect, it } from 'vitest';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createFocusRegionMode, regionBBox } from '../../src/modes/focus-region';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import { startFromQuery } from '../../src/stage/lab';
import { makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => h?.dispose());

const BELMONT = 6;

describe('starting a mode at a feature', () => {
  it('reading order starts on the place, inside its cell, and says where that is', async () => {
    h = await makeHarness({}, { start: BELMONT });
    const mode = createReadingOrderMode();
    h.manager.enter(mode);
    expect(h.ctx.session.focusId).toBe(BELMONT);
    expect(mode.context?.()).toBe('features');
    expect(h.lastSaid()).toMatch(
      /^Reading order\. Starting at Belmont Library, in Belmont\. 23 of 34\. Cell \d+ of 10: /,
    );
    expect(h.panel.content?.title).toBe('Belmont Library');
    expect(h.surface.last('highlight')?.[0]).toMatchObject({ id: BELMONT });
    // Nothing was logged: the start is where the task begins, not an input.
    expect(h.ctx.registry.log).toHaveLength(0);
    // Stepping carries on from there, and Backspace goes out to the cell it is in.
    h.press('ArrowRight');
    expect(h.lastSaid()).toMatch(/24 of 34\.$/);
    h.press('ArrowLeft');
    h.press('Backspace');
    expect(h.lastSaid()).toMatch(/^Back to the cells\. Cell \d+ of 10: .*Belmont/);
  });

  it('reading order says only the name at the brief level', async () => {
    h = await makeHarness({ verbosity: 'brief' }, { start: BELMONT });
    h.manager.enter(createReadingOrderMode());
    expect(h.lastSaid()).toBe('Belmont Library');
  });

  it('the arrow picker starts on the place', async () => {
    h = await makeHarness({}, { start: BELMONT });
    h.manager.enter(createArrowPickerMode());
    expect(h.ctx.session.focusId).toBe(BELMONT);
    expect(h.lastSaid()).toMatch(/^Arrow picker\. You are at Belmont Library, in Belmont\./);
    expect(h.panel.content).toMatchObject({ kicker: 'You are at', title: 'Belmont Library' });
  });

  it('the focus region has no feature focus, so its region starts centered on the place', async () => {
    h = await makeHarness({}, { start: BELMONT });
    h.manager.enter(createFocusRegionMode({ query: () => new Promise(() => undefined) }));
    const point = h.ctx.session.facts(BELMONT).point;
    expect(h.ctx.session.focusId).toBeNull();
    expect(h.surface.last('region')?.[0]).toEqual(regionBBox(point, 4000));
    expect(h.lastSaid()).toMatch(/2\.5 miles wide, centered on Belmont Library\./);
  });

  it('a layer can be chosen with the start, and an unknown start is ignored', async () => {
    h = await makeHarness({}, { layer: 'cities', start: 27 });
    h.manager.enter(createArrowPickerMode());
    expect(h.ctx.session.focusFacts()).toMatchObject({ layerId: 'cities', label: 'Belmont' });
    h.dispose();
    h = await makeHarness({}, { start: 9999 });
    h.manager.enter(createArrowPickerMode());
    expect(h.ctx.session.focusFacts()?.label).toBe('Westlake Branch Library');
    h.manager.exit();
    h.manager.enter(createFocusRegionMode({ query: () => new Promise(() => undefined) }));
    expect(h.lastSaid()).toContain('in the middle of the map');
  });

  it('the page address gives the layer and the start feature', () => {
    const from = (query: string) => startFromQuery(new URLSearchParams(query));
    expect(from('layer=cities&start=27')).toEqual({ layerId: 'cities', start: 27 });
    expect(from('start=6')).toEqual({ layerId: null, start: 6 });
    expect(from('start=abc')).toEqual({ layerId: null, start: null });
    expect(from('start=')).toEqual({ layerId: null, start: null });
    expect(from('')).toEqual({ layerId: null, start: null });
  });
});
