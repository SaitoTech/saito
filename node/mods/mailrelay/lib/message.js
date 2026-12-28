const messageFields = new Set(['to', 'cc', 'bcc', 'from', 'subject', 'text', 'html', 'ishtml', 'attachments']);
const attachmentFields = new Set(['filename', 'content']);

function checkFields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error('Unsupported MailRelay message format');
  }
}

function headerString(value) {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) {
    throw new Error('Invalid MailRelay header');
  }
  return value;
}

function inlineAttachment(attachment) {
  checkFields(attachment, attachmentFields);
  if (!attachment.filename || typeof attachment.content !== 'string') {
    throw new Error('MailRelay attachments require a filename and inline text content');
  }
  return { filename: headerString(attachment.filename), content: attachment.content };
}

module.exports = function buildMessage(email, { fromPeer = false } = {}) {
  checkFields(email, messageFields);
  const message = {
    from: fromPeer ? 'network@saito.tech' : headerString(email.from || 'network@saito.tech'),
    subject: headerString(email.subject ?? '')
  };

  for (const field of ['to', 'cc', 'bcc']) {
    const value = email[field];
    if (value != null) {
      const addresses = Array.isArray(value) ? value : [value];
      message[field] = addresses.map(headerString);
    }
  }
  if (!message.to?.some((address) => address.trim())) {
    throw new Error('The MailRelay message has no recipient');
  }

  const { text = '', html = '', ishtml = false } = email;
  if (typeof text !== 'string' || typeof html !== 'string' || typeof ishtml !== 'boolean') {
    throw new Error('MailRelay requires a string message body');
  }
  if (ishtml) {
    message.html = html || text;
  } else {
    message.text = text || html;
  }

  if (email.attachments != null && email.attachments !== '') {
    if (!Array.isArray(email.attachments)) {
      throw new Error('MailRelay attachments must be an array');
    }
    message.attachments = email.attachments.map(inlineAttachment);
  }
  return message;
};
