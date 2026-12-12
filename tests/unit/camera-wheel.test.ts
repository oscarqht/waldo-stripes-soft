import { describe, expect, it } from 'vitest';
import { wheelSource, wheelZoomFactor } from '../../src/render/cameraRig';

const px = (deltaY: number, deltaX = 0) => ({ deltaX, deltaY, deltaMode: 0 });

describe('wheel source', () => {
  it('treats notched mouse wheels as zoom', () => {
    expect(wheelSource({ deltaX: 0, deltaY: 3, deltaMode: 1 })).toBe('mouse');
    expect(wheelSource(px(100))).toBe('mouse');
    expect(wheelSource(px(-120))).toBe('mouse');
    expect(wheelSource(px(53))).toBe('mouse');
    /* Chrome / Safari on macOS: multiples of 4.000244140625 */
    expect(wheelSource(px(4.000244140625))).toBe('mouse');
    expect(wheelSource(px(-4.000244140625 * 3))).toBe('mouse');
  });

  it('treats touchpad two-finger scrolling as panning', () => {
    expect(wheelSource(px(3))).toBe('touchpad');
    expect(wheelSource(px(-7.5))).toBe('touchpad');
    expect(wheelSource(px(12))).toBe('touchpad');
    expect(wheelSource(px(40.5))).toBe('touchpad');
    expect(wheelSource(px(100, 2))).toBe('touchpad');
    expect(wheelSource(px(0, -6))).toBe('touchpad');
  });
});

describe('wheel zoom factor', () => {
  it('zooms in when scrolling up and out when scrolling down', () => {
    expect(wheelZoomFactor(px(-100), false)).toBeGreaterThan(1);
    expect(wheelZoomFactor(px(100), false)).toBeLessThan(1);
    expect(wheelZoomFactor(px(0), false)).toBe(1);
  });

  it('gives every wheel notch a clear but bounded step', () => {
    for (const dy of [4.000244140625, 53, 100, 120, 1000]) {
      const f = wheelZoomFactor(px(-dy), false);
      expect(f).toBeGreaterThanOrEqual(Math.exp(0.08) - 1e-9);
      expect(f).toBeLessThanOrEqual(Math.exp(0.3) + 1e-9);
    }
    expect(wheelZoomFactor({ deltaX: 0, deltaY: -3, deltaMode: 1 }, false)).toBeCloseTo(Math.exp(3 * 33 * 0.0016), 6);
  });

  it('follows a pinch proportionally', () => {
    expect(wheelZoomFactor(px(-2), true)).toBeCloseTo(Math.exp(0.02), 6);
    expect(wheelZoomFactor(px(5), true)).toBeCloseTo(Math.exp(-0.05), 6);
    expect(wheelZoomFactor(px(-500), true)).toBeCloseTo(Math.exp(0.3), 6);
  });
});
