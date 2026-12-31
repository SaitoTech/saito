const Merchant = require('../../../mods/store/lib/merchant');
const { normalizeStoreStyle } = Merchant;

function merchantHarness(identity) {
  const current = {
    name: 'Corner Shop',
    description: 'Goods',
    logo: 'data:image/png;base64,abc',
    style: { primary: '#07869A' },
    updated_at: 10,
    ...identity
  };
  const saved = [];
  const merchant = new Merchant(
    {},
    {
      database: {
        returnStoreIdentity: async () => ({ ...current, style: { ...(current.style || {}) } }),
        saveStoreIdentity: async (_key, row) => {
          saved.push(row);
          Object.assign(current, row, { updated_at: 11 });
          return { ...current };
        }
      }
    }
  );
  return { merchant, saved, current };
}

describe('Store style validation', () => {
  test('accepts hex colours and empty resets', () => {
    expect(normalizeStoreStyle({ primary: '#07869A' })).toEqual({ primary: '#07869A' });
    expect(normalizeStoreStyle({ primary: '#0af' })).toEqual({ primary: '#0af' });
    expect(
      normalizeStoreStyle({
        primary: '#07869A',
        foreground: '#252525',
        background: '#FBFAF7',
        card: '#FFFFFF'
      })
    ).toEqual({
      primary: '#07869A',
      foreground: '#252525',
      background: '#FBFAF7',
      card: '#FFFFFF'
    });
    expect(normalizeStoreStyle({})).toEqual({});
    expect(normalizeStoreStyle('')).toEqual({});
    expect(normalizeStoreStyle({ primary: '' })).toEqual({});
  });

  test('rejects unknown properties and non-hex colours', () => {
    expect(() => normalizeStoreStyle({ primary: '#07869A', border: '#fff' })).toThrow(
      'Unsupported store style'
    );
    expect(() => normalizeStoreStyle({ primary: 'red' })).toThrow('Store colour must be a hex colour');
    expect(() => normalizeStoreStyle({ foreground: 'rgb(37, 37, 37)' })).toThrow(
      'Store colour must be a hex colour'
    );
    expect(() => normalizeStoreStyle({ background: 'var(--saito-background)' })).toThrow(
      'Store colour must be a hex colour'
    );
    expect(() => normalizeStoreStyle('body { color: red }')).toThrow('Invalid store style');
    expect(() => normalizeStoreStyle(['#07869A'])).toThrow('Invalid store style');
  });

  test('updating one colour keeps the others', () => {
    expect(
      normalizeStoreStyle(
        { foreground: '#252525' },
        { primary: '#07869A', card: '#FFFFFF' }
      )
    ).toEqual({ primary: '#07869A', card: '#FFFFFF', foreground: '#252525' });
    expect(
      normalizeStoreStyle({ foreground: '' }, { primary: '#07869A', foreground: '#252525' })
    ).toEqual({ primary: '#07869A' });
  });
});

describe('Store identity style persistence', () => {
  test('saves a valid primary colour', async () => {
    const { merchant, saved } = merchantHarness({ style: {} });
    const response = await merchant.update({}, { style: { primary: '#07869A' } }, 'seller-key');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      name: 'Corner Shop',
      description: 'Goods',
      logo: 'data:image/png;base64,abc',
      style: { primary: '#07869A' }
    });
    expect(response.style).toEqual({ primary: '#07869A' });
  });

  test('rejects invalid style and leaves the stored value unchanged', async () => {
    const { merchant, saved } = merchantHarness();
    await expect(merchant.update({}, { style: { primary: 'red' } }, 'seller-key')).rejects.toThrow(
      'Store colour must be a hex colour'
    );
    expect(saved).toHaveLength(0);
  });

  test('name updates preserve the existing style', async () => {
    const { merchant, saved } = merchantHarness({
      style: { primary: '#07869A', foreground: '#252525', background: '#FBFAF7', card: '#FFFFFF' }
    });
    await merchant.update({}, { name: 'New Name' }, 'seller-key');
    expect(saved[0]).toMatchObject({
      name: 'New Name',
      description: 'Goods',
      logo: 'data:image/png;base64,abc',
      style: { primary: '#07869A', foreground: '#252525', background: '#FBFAF7', card: '#FFFFFF' }
    });
  });

  test('style updates preserve name, description and logo', async () => {
    const { merchant, saved } = merchantHarness();
    await merchant.update({}, { style: { primary: '#112233' } }, 'seller-key');
    expect(saved[0]).toMatchObject({
      name: 'Corner Shop',
      description: 'Goods',
      logo: 'data:image/png;base64,abc',
      style: { primary: '#112233' }
    });
  });

  test('updating one colour preserves the other stored colours', async () => {
    const { merchant, saved } = merchantHarness({
      style: { primary: '#07869A', foreground: '#252525', background: '#FBFAF7', card: '#FFFFFF' }
    });
    await merchant.update({}, { style: { card: '#F4F1EA' } }, 'seller-key');
    expect(saved[0].style).toEqual({
      primary: '#07869A',
      foreground: '#252525',
      background: '#FBFAF7',
      card: '#F4F1EA'
    });
  });

  test('resetting one colour leaves the others unchanged', async () => {
    const { merchant, saved } = merchantHarness({
      style: { primary: '#07869A', foreground: '#252525', background: '#FBFAF7', card: '#FFFFFF' }
    });
    await merchant.update({}, { style: { foreground: '' } }, 'seller-key');
    expect(saved[0].style).toEqual({
      primary: '#07869A',
      background: '#FBFAF7',
      card: '#FFFFFF'
    });
  });

  test('logo updates preserve the existing style', async () => {
    const { merchant, saved } = merchantHarness();
    await merchant.update({}, { logo: '' }, 'seller-key');
    expect(saved[0]).toMatchObject({
      name: 'Corner Shop',
      description: 'Goods',
      logo: '',
      style: { primary: '#07869A' }
    });
  });

  test('reset clears the stored style', async () => {
    const { merchant, saved } = merchantHarness({
      style: { primary: '#07869A', foreground: '#252525' }
    });
    await merchant.update({}, { style: {} }, 'seller-key');
    expect(saved[0].style).toEqual({});
    expect(saved[0].name).toBe('Corner Shop');
  });

  test('public identity includes the stored style', async () => {
    const { merchant } = merchantHarness({
      style: { primary: '#07869A', foreground: '#252525', background: '#FBFAF7', card: '#FFFFFF' }
    });
    const response = await merchant.load({ public_key: 'seller-key', include: ['identity'] });
    expect(response.style).toEqual({
      primary: '#07869A',
      foreground: '#252525',
      background: '#FBFAF7',
      card: '#FFFFFF'
    });
  });
});
