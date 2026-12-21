module.exports = (app, chat_mod) => {
  let html = `<div id="saito-chats-modal" class="saito-modal">
                <div class="saito-modal-title">My Chats</div>
                <div class="saito-modal-content saito-menu-select-heavy">
              `;

  for (let group of chat_mod.groups) {
    const id = app.browser.escapeHTML(group.id);
    let identicon_source = group.id;

    if (group.members.length == 2) {
      for (let mem of group.members) {
        if (mem !== chat_mod.publicKey) {
          identicon_source = mem;
        }
      }
    }

    let imgsrc = app.keychain.returnIdenticon(identicon_source);
    let encrypted =
      group.members.length == 2 &&
      !group?.member_ids &&
      group.name !== chat_mod.communityGroupName &&
      group.id !== chat_mod.communityGroup?.id;

    html += `
			 <div class="saito-contact" data-id="${id}">
			 <div class="saito-user" data-id="${id}" data-disable="true">
			    ${encrypted ? `<i class="fa-solid fa-lock chat-encrypted-icon" title="Encrypted" aria-label="Encrypted"></i>` : ''}
			    <div class="saito-identicon-box">
			      <img class="saito-identicon" src="${app.browser.escapeHTML(imgsrc)}" data-disable="true"/>
			    </div>
			    <div class="saito-address saito-address-long" data-id="${app.browser.escapeHTML(group.name)}" data-disable="true">${app.browser.escapeHTML(group.name)}</div>
			    <div class="saito-userline">${group.txs.length} messages</div>    
			  </div>
			 </div>`;
  }

  html += '</div></div>';

  return html;
};
