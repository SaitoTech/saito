const assert = require('node:assert/strict');
const test = require('node:test');

global.document = { querySelector: () => null };

const Create = require('../../../mods/redsquare/lib/create');

function createWith(peers, extra = []) {
  const create = new Create(
    {
      modules: {
        getRespondTos: () => peers
      }
    },
    {}
  );

  for (const action of extra) {
    create.registerAction(action);
  }

  return create;
}

test('sidebar create omits article publishing and keeps other actions', () => {
  const create = createWith(
    [
      { id: 'stack-publish', label: 'Publish', modname: 'Stack', callback() {} },
      { id: 'bugs-create', label: 'Create Bug', icon: 'fa-solid fa-bug', callback() {} }
    ],
    [{ id: 'stack-publish', label: 'New Article', onClick() {} }]
  );

  assert.deepEqual(
    create.getActions().map((action) => action.id),
    ['bugs-create']
  );
});

test('sidebar create is empty when article publishing is the only action', () => {
  const create = createWith([
    { id: 'stack-publish', label: 'Publish', modname: 'Stack', callback() {} }
  ]);

  assert.deepEqual(create.getActions(), []);
});
