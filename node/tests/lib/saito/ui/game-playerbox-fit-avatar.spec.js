const { analyzeAvatarPixels } = require('../../../../lib/saito/ui/game-playerbox/fit-avatar');

function rgbaCanvas(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

describe('game avatar visible-artwork analysis', () => {
  test('treats a fully opaque identicon as full bleed', () => {
    const data = rgbaCanvas(20, 20, () => [40, 80, 120, 255]);
    const result = analyzeAvatarPixels(data, 20, 20);
    expect(result.fullBleed).toBe(true);
    expect(result.minX).toBe(0);
    expect(result.minY).toBe(0);
    expect(result.maxX).toBe(19);
    expect(result.maxY).toBe(19);
  });

  test('ignores transparent padding around a portrait', () => {
    const data = rgbaCanvas(20, 20, (x, y) => {
      if (x >= 4 && x <= 15 && y >= 3 && y <= 16) {
        return [20, 90, 40, 255];
      }
      return [0, 0, 0, 0];
    });
    const result = analyzeAvatarPixels(data, 20, 20);
    expect(result.fullBleed).toBe(false);
    expect(result.minX).toBe(4);
    expect(result.minY).toBe(3);
    expect(result.maxX).toBe(15);
    expect(result.maxY).toBe(16);
  });

  test('treats edge-connected white padding as empty without erasing interior white art', () => {
    const data = rgbaCanvas(20, 20, (x, y) => {
      if (x >= 5 && x <= 14 && y >= 5 && y <= 14) {
        if (x >= 8 && x <= 11 && y >= 8 && y <= 11) {
          return [255, 255, 255, 255];
        }
        return [30, 70, 40, 255];
      }
      return [250, 250, 250, 255];
    });
    const result = analyzeAvatarPixels(data, 20, 20);
    expect(result.fullBleed).toBe(false);
    expect(result.minX).toBe(5);
    expect(result.minY).toBe(5);
    expect(result.maxX).toBe(14);
    expect(result.maxY).toBe(14);
  });

  test('treats a light checkerboard backdrop as padding', () => {
    const data = rgbaCanvas(20, 20, (x, y) => {
      if (x >= 5 && x <= 14 && y >= 5 && y <= 14) {
        return [30, 70, 40, 255];
      }
      const light = (x + y) % 2 === 0 ? 254 : 239;
      return [light, light, light, 255];
    });
    const result = analyzeAvatarPixels(data, 20, 20);
    expect(result.fullBleed).toBe(false);
    expect(result.minX).toBe(5);
    expect(result.minY).toBe(5);
    expect(result.maxX).toBe(14);
    expect(result.maxY).toBe(14);
  });

  test('keeps artwork that extends past a circular background', () => {
    const data = rgbaCanvas(21, 21, (x, y) => {
      const dx = x - 10;
      const dy = y - 11;
      const inCircle = dx * dx + dy * dy <= 36;
      const hat = y <= 4 && x >= 8 && x <= 12;
      if (inCircle || hat) {
        return [25, 80, 45, 255];
      }
      return [0, 0, 0, 0];
    });
    const result = analyzeAvatarPixels(data, 21, 21);
    expect(result.fullBleed).toBe(false);
    expect(result.minY).toBe(0);
    expect(result.maxY).toBe(17);
  });
});
