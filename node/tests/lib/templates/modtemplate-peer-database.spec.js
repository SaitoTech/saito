const ModTemplate = require('../../../lib/templates/modtemplate');

function makeMod() {
  return Object.assign(Object.create(ModTemplate.prototype), {
    app: {
      storage: {
        queryDatabase: jest.fn(),
        runDatabase: jest.fn().mockResolvedValue({ changes: 1 })
      }
    },
    name: 'Example',
    slug: 'example',
    dbname: 'example',
    db_tables: ['records'],
    shortlinks_enabled: 1,
    shortlink_prune_counter: 0
  });
}

describe('ModTemplate peer database request removal', () => {
  test('does not handle legacy peer database requests', async () => {
    const mod = makeMod();
    const callback = jest.fn();

    const handled = await mod.handlePeerTransaction(
      mod.app,
      {
        returnMessage: () => ({
          request: 'example load records',
          data: {
            dbname: 'example',
            tablename: 'records',
            select: '*',
            where: ''
          }
        })
      },
      { publicKey: 'remote-peer' },
      callback
    );

    expect(handled).toBe(0);
    expect(callback).not.toHaveBeenCalled();
    expect(mod.app.storage.queryDatabase).not.toHaveBeenCalled();
  });

  test('continues handling unrelated inherited peer requests', async () => {
    const mod = makeMod();
    const callback = jest.fn();

    const handled = await mod.handlePeerTransaction(
      mod.app,
      {
        returnMessage: () => ({
          request: 'example create shortlink',
          data: { link: 'https://example.test/page', title: 'Example' }
        })
      },
      { publicKey: 'remote-peer' },
      callback
    );

    expect(handled).toBe(1);
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ err: '', shortlink: expect.stringMatching(/^\/example\/s\//) })
    );
    expect(mod.app.storage.runDatabase).toHaveBeenCalledTimes(1);
    expect(mod.app.storage.queryDatabase).not.toHaveBeenCalled();
  });
});
