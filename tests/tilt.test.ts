import { anglesOf, DEADZONE, FULL_DEFLECTION, gravityInScreen, toAxis } from '../src/tilt';

describe('tilt', () => {
  it('reads flat as zero', () => {
    const a = anglesOf(gravityInScreen(0, 0, 0));
    expect(a.roll).toBeCloseTo(0);
    expect(a.pitch).toBeCloseTo(0);
  });

  it('right edge down is positive roll in portrait', () => {
    expect(anglesOf(gravityInScreen(0, 20, 0)).roll).toBeGreaterThan(0);
  });

  it('top edge away (beta decreasing) is positive pitch', () => {
    const held = anglesOf(gravityInScreen(40, 0, 0)).pitch;
    const tipped = anglesOf(gravityInScreen(20, 0, 0)).pitch;
    expect(tipped).toBeGreaterThan(held);
  });

  it('keeps meaning screen-relative in landscape', () => {
    // Landscape (screen rotated 90): tipping the device's top edge (now the
    // screen's left side) down should read as rolling left.
    expect(anglesOf(gravityInScreen(-20, 0, 90)).roll).toBeLessThan(0);
  });

  it('maps angles to a stick with a deadzone and saturation', () => {
    expect(toAxis(0.01, 0)).toBe(0);
    expect(toAxis(FULL_DEFLECTION * 2, 0)).toBe(1);
    expect(toAxis(-FULL_DEFLECTION * 2, 0)).toBe(-1);
    const justOut = toAxis(FULL_DEFLECTION * (DEADZONE + 0.01), 0);
    expect(justOut).toBeGreaterThan(0);
    expect(justOut).toBeLessThan(0.05);
  });

  it('is relative to the calibrated neutral', () => {
    expect(toAxis(0.5, 0.5)).toBe(0);
  });
});
