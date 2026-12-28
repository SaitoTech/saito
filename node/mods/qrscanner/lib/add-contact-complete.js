const AddContactCompleteTemplate = require('./add-contact-complete.template');

module.exports = AddContact = {
  async render(app, data) {
    document.querySelector('body').innerHTML = AddContactCompleteTemplate(data);

    await data.header.render(app, data);
    data.header.attachEvents(app, data);
  },

  attachEvents(app, data) {}
};
