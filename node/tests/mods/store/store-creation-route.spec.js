/**
 * @jest-environment jsdom
 */
const Main = require('../../../mods/store/lib/ui/main');

const OWN = 'a'.repeat(66);
const OTHER = 'b'.repeat(66);

function buildMain({ profile = '', hasStore = false, checked = true } = {}) {
  const app = {
    BROWSER: false,
    connection: { on() {} },
    browser: {}
  };
  const mod = {
    app,
    publicKey: OWN,
    store_public_key: 'peer',
    returnProfileStoreUrl: () => profile
  };
  const main = new Main(app, mod);
  main.menu.has_store = hasStore;
  main.menu.store_check_done = checked;
  main.menu.checked_key = OWN;
  main.menu.setMode = jest.fn();
  main.setComposition = jest.fn();
  main.setAdminUrl = jest.fn();
  main.setStorefrontUrl = jest.fn();
  main.manager.showStorefront = jest.fn(async () => {});
  main.prepare_store = {
    overlay: { visible: false },
    render: jest.fn()
  };
  main.mod.header = { setCatalogActive: jest.fn() };
  return main;
}

describe('own storefront initialization', () => {
  test('an existing store opens the administration interface without the creation overlay', async () => {
    const main = buildMain({ profile: 'https://saito.example/store/' + OWN });
    await main.openStorefront(OWN, { admin: false, updateUrl: false });
    expect(main.setComposition).toHaveBeenCalledWith('admin');
    expect(main.manager.showStorefront).toHaveBeenCalledWith(
      OWN,
      expect.objectContaining({ viewMode: 'admin', adminSection: 'home' })
    );
    expect(main.prepare_store.render).not.toHaveBeenCalled();
  });

  test('View Store still opens the owner public storefront', async () => {
    const main = buildMain({ profile: 'https://saito.example/store/' + OWN });
    await main.openStorefront(OWN, { admin: false, asPublic: true, updateUrl: false });
    expect(main.manager.showStorefront).toHaveBeenCalledWith(
      OWN,
      expect.objectContaining({ viewMode: 'public' })
    );
    expect(main.prepare_store.render).not.toHaveBeenCalled();
  });

  test('an empty initialized store is not treated as missing', async () => {
    const main = buildMain({ profile: 'https://saito.example/store/' + OWN, hasStore: false });
    await expect(main.ownStoreRecordExists()).resolves.toBe(true);
  });

  test('the owner of a missing store gets admin and one creation overlay', async () => {
    const main = buildMain();
    await main.openStorefront(OWN, { admin: false, updateUrl: false });
    expect(main.manager.showStorefront).toHaveBeenCalledWith(
      OWN,
      expect.objectContaining({ viewMode: 'admin', adminSection: 'home' })
    );
    expect(main.prepare_store.render).toHaveBeenCalledTimes(1);
    expect(main.setAdminUrl).toHaveBeenCalledWith(OWN);

    await main.openStorefront(OWN, { admin: false, updateUrl: false });
    expect(main.prepare_store.render).toHaveBeenCalledTimes(1);
  });

  test('dismissing the overlay does not open it again', async () => {
    const main = buildMain();
    await main.openStorefront(OWN, { admin: false });
    main.prepare_store.onDismiss();
    await main.openStorefront(OWN, { admin: true });
    expect(main.prepare_store.render).toHaveBeenCalledTimes(1);
    main.openSell();
    expect(main.prepare_store.render).toHaveBeenCalledTimes(2);
  });

  test('creating a store opens administration before the overlay', async () => {
    const main = buildMain();
    main.openStoreCreation();
    expect(main.setComposition).toHaveBeenCalledWith('admin');
    expect(main.manager.showStorefront).toHaveBeenCalledWith(
      OWN,
      expect.objectContaining({ viewMode: 'admin', adminSection: 'home' })
    );
    expect(main.setAdminUrl).toHaveBeenCalledWith(OWN);
    expect(main.prepare_store.render).toHaveBeenCalledTimes(1);

    main.prepare_store.onDismiss();
    expect(main.prepare_store.render).toHaveBeenCalledTimes(1);
  });

  test('another person\'s storefront never starts creation', async () => {
    const main = buildMain();
    await main.openStorefront(OTHER, { admin: false });
    expect(main.manager.showStorefront).toHaveBeenCalledWith(
      OTHER,
      expect.objectContaining({ viewMode: 'public' })
    );
    expect(main.prepare_store.render).not.toHaveBeenCalled();

    await main.openStorefront(OTHER, { admin: true });
    expect(main.manager.showStorefront).toHaveBeenCalledWith(
      OTHER,
      expect.objectContaining({ viewMode: 'admin-denied' })
    );
    expect(main.prepare_store.render).not.toHaveBeenCalled();
  });
});
