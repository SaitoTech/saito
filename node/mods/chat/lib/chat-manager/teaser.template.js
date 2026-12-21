module.exports = (app, mod, group, chat_open) => {
  const id = app.browser.escapeHTML(group.id);

  let last_msg = '<em>new chat</em>';
  let time = '';

  if (group.txs.length > 0) {
    let tx = group.txs[group.txs.length - 1];

    if (tx.file) {
      const fileName = app.browser.escapeHTML(tx.file.name || 'file');
      last_msg = `<em>[file] ${fileName}</em>`;
    } else if (typeof tx.msg === 'string' && tx.msg.indexOf('<img') == 0) {
      last_msg = '<em>[image]</em>';
    } else {
      last_msg = app.browser.sanitize(tx.msg);
    }

    const regex = /<blockquote.*<\/blockquote>/is;
    last_msg = last_msg.replace(regex, '<em>RE:</em> ').replace('<br>', '');
    const regex2 = /<a[^>]+>/i;
    last_msg = last_msg.replace(regex2, '').replace('</a>', '');

    if (tx?.mentioned) {
      for (let m of tx.mentioned) {
        last_msg = last_msg.replace(`data-id="${m}"`, '');
      }
    }
  }

  let identicon_source = group.id;

  if (group.members.length == 2 && !group?.member_ids) {
    for (let mem of group.members) {
      if (mem !== mod.publicKey) {
        identicon_source = mem;
      }
    }
  }

  let notification = group?.notification ? ' new-notification' : '';
  group.notification = false;

  let imgsrc = app.keychain.returnIdenticon(identicon_source);

  let classes = 'saito-user ' + notification;
  if (group?.online) {
    classes += group.online;
  }
  if (chat_open) {
    classes += ' saito-chat-active';
  }

  // reduce flicker of browser mutation observer
  let display_name = group.name;
  if (app.crypto.isPublicKey(display_name)) {
    display_name = app.keychain.returnUsername(display_name);
  }

  let html = `
  <div class="${app.browser.escapeHTML(classes)}" id="saito-user-${id}" data-id="${id}" data-disable="true">
    <div class="saito-identicon-box">
      <img class="saito-identicon" src="${app.browser.escapeHTML(imgsrc)}" data-disable="true"/>
      <div class="online-status-indicator"><i class="fa-solid fa-bolt-lightning"></i></div>
    </div>
    <div class="saito-address saito-address-long">
    	<div class="chat-group-name">${app.browser.escapeHTML(display_name)}</div>
    	${
        group.members.length == 2 &&
        !group?.member_ids &&
        group.name !== mod.communityGroupName &&
        group.id !== mod.communityGroup?.id
          ? `<i class="fa-solid fa-lock chat-encrypted-icon" title="Encrypted" aria-label="Encrypted"></i>`
          : ''
      }
    	${group?.muted ? `<i class="fa-solid fa-volume-xmark"></i>` : ''}
    </div>
    <div class="saito-userline">${last_msg}</div>
    <div class="saito-chat-notifications">`;

  if (group.mentioned) {
    html += `<div class="saito-notification-dot">@</div>`;
  }
  if (group.unread > 0) {
    html += `<div class="saito-notification-dot">${app.browser.escapeHTML(group.unread)}</div>`;
  }

  html += `</div>
  </div>`;

  return html;
};
