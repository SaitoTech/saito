// QA 21 Dec: SaitoSign emails used to be plain text, so the mail service's
// four-line tracking link was the first thing people saw. These build a short
// HTML message with one button. Names and file names are typed by users, so
// everything is escaped.
function escapeHTML(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buttonEmail({ before = [], button, link, after = [] }) {
  const paragraph = (line) => `<p style="margin:0 0 16px">${escapeHTML(line)}</p>`;
  const small = (line) => `<p style="margin:0 0 12px;font-size:13px;color:#666666">${escapeHTML(line)}</p>`;
  const href = escapeHTML(link);
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222222;max-width:560px">',
    ...before.map(paragraph),
    `<p style="margin:24px 0"><a href="${href}" style="display:inline-block;padding:12px 22px;border-radius:6px;background:#c93a00;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHTML(button)}</a></p>`,
    ...after.map(small),
    small('If the button does not work, copy this address into your browser:'),
    `<p style="margin:0;font-size:12px;color:#666666;word-break:break-all">${href}</p>`,
    '</div>'
  ].join('\n');
  const text = [...before, `${button}:\n${link}`, ...after].join('\n\n');
  return { text, html, ishtml: true };
}

const NO_REPLY = 'no-reply@saito.tech';

// Who an email is from. The address stays Saito's own, because mail that
// claims to come from the user's Gmail address would look forged; the name
// says who asked, and replies go to that person.
function sender({ name = '', email = '' } = {}) {
  const shown = String(name).replace(/[\u0000-\u001f\u007f"<>\\,;:()[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const known = shown && !shown.includes('@') && shown !== 'A SaitoSign user';
  const address = String(email).trim();
  return {
    from: known ? `"${shown} via SaitoSign" <${NO_REPLY}>` : `SaitoSign <${NO_REPLY}>`,
    ...(/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(address) ? { replyTo: address } : {}),
    trackLinks: false
  };
}

module.exports = { buttonEmail, escapeHTML, sender };
