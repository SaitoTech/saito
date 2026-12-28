const ModTemplate = require('../../lib/templates/modtemplate');
const Main = require('./lib/ui/main');
const HomePage = require('./index');

class Game01 extends ModTemplate {
  constructor(app) {
    super(app);

    this.appname = 'Game 01';
    this.name = 'Game01';
    this.slug = 'game01';
    this.description = 'Classic-style platform physics experiment for Popup Chinese';
    this.categories = 'Games Arcade Entertainment';
    this.status = 'alpha';
    this.class = 'app';
    this.styles = ['/saito/saito.css', '/game01/style.css'];
    this.scripts = ['/game01/js/phaser.min.js'];
    this.main = null;
  }

  async initialize(app) {
    await super.initialize(app);
  }

  async render() {
    if (!this.browser_active) {
      return;
    }

    if (!this.main) {
      this.main = new Main(this.app, this);
    }

    await super.render();
    this.main.render();
  }

  webServer(app, expressapp, express) {
    const webdir = `${__dirname}/web`;
    const slug = encodeURI(this.returnSlug());
    const mod_self = this;

    expressapp.get(['/' + slug, '/' + slug + '/'], function (req, res) {
      res.setHeader('Content-type', 'text/html');
      res.charset = 'UTF-8';
      res.send(HomePage(app, mod_self, app.build_number));
    });

    expressapp.use('/' + slug, express.static(webdir));
  }
}

module.exports = Game01;
