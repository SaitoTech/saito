const IntroTemplate = require('./intro.template');
const { dismissIntro } = require('../intro');

class Intro {
  constructor(app, mod, main) {
    this.app = app;
    this.mod = mod;
    this.main = main;
  }

  render() {
    const container = document.querySelector('.saito-container');
    if (!container) {
      return;
    }
    container.classList.add('saitosign');
    this.app.browser.replaceElementContentBySelector(IntroTemplate(), '.saito-container');

    document.querySelectorAll('.intro-page [data-intro-start]').forEach((start) => {
      start.onclick = () => this.main.showSplash();
    });
    const dismiss = document.querySelector('.intro-page [data-intro-dismiss]');
    if (dismiss) {
      dismiss.onclick = () => {
        dismissIntro();
        this.main.showSplash();
      };
    }
  }
}

module.exports = Intro;
