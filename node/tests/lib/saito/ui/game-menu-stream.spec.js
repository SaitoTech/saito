const { JSDOM } = require('jsdom');
const GameMenu = require('../../../../lib/saito/ui/game-menu/game-menu');

function installDom() {
  const dom = new JSDOM('<!DOCTYPE html><body><div id="saito-header"></div></body>');
  global.document = dom.window.document;
  global.window = dom.window;
  return dom;
}

function streamModule() {
  return {
    respondTo(type) {
      if (type !== 'game-menu') {
        return null;
      }
      return {
        submenus: [
          {
            parent: 'game-game',
            text: 'Stream',
            id: 'game-stream',
            class: 'game-stream',
            callback() {}
          }
        ]
      };
    }
  };
}

function harness(modules) {
  const app = {
    modules: {
      respondTo() {
        return modules;
      }
    },
    browser: {
      addElementToDom(html) {
        document.body.insertAdjacentHTML('beforeend', html);
      },
      prependElementToSelector(html, selector) {
        document.querySelector(selector).insertAdjacentHTML('afterbegin', html);
      },
      replaceElementById(html, id) {
        document.getElementById(id).outerHTML = html;
      }
    },
    connection: { on() {} }
  };
  const game_mod = {
    name: 'Spider',
    styles: [],
    attachStyleSheets() {},
    opengame: false,
    enable_observer: false,
    debug: false,
    game: { options: {} }
  };
  return new GameMenu(app, game_mod);
}

function gameItems(menu) {
  const index = menu.options.findIndex((option) => option.id === 'game-game');
  return index === -1 ? [] : menu.sub_options[index].map((item) => item.id);
}

describe('GameMenu Stream parent', () => {
  beforeEach(() => {
    installDom();
  });

  test('installs Stream under Game even when the game has not created Game yet', () => {
    const menu = harness([streamModule()]);

    menu.render();

    expect(menu.returnMenuFromID('game-game')).toEqual(
      expect.objectContaining({ id: 'game-game', text: 'Game' })
    );
    expect(gameItems(menu)).toContain('game-stream');
    expect(document.getElementById('game-stream')?.textContent).toContain('Stream');
  });

  test('keeps an existing Game menu and still installs Stream', () => {
    const menu = harness([streamModule()]);
    menu.addMenuOption('game-game', 'Game');
    menu.addSubMenuOption('game-game', {
      text: 'Start New Game',
      id: 'game-new',
      class: 'game-new',
      callback() {}
    });

    menu.render();

    expect(menu.options.filter((option) => option.id === 'game-game')).toHaveLength(1);
    expect(gameItems(menu)).toEqual(
      expect.arrayContaining(['game-new', 'game-stream', 'game-debug', 'game-exit'])
    );
  });

  test('skips a module response that has no submenus', () => {
    const menu = harness([
      {
        respondTo() {
          return { id: 'game-extra', text: 'Extra' };
        }
      },
      streamModule()
    ]);

    menu.render();

    expect(menu.returnMenuFromID('game-extra')).toEqual(
      expect.objectContaining({ id: 'game-extra' })
    );
    expect(gameItems(menu)).toContain('game-stream');
  });
});
