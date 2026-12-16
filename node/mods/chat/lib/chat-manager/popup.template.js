module.exports = (app, mod, group, isStatic = false) => {
  if (!group) {
    return '';
  }
  if (!group.name) {
    group.name = '';
  }

  let class_name = 'chat-container';

  if (isStatic) {
    class_name = 'chat-static';
  }

  let dm = group.members.length == 2 && !group?.member_ids;
  if (group.name === mod.communityGroupName || group.id === mod.communityGroup?.id) {
    dm = false;
  }
  let dm_counterparty = '';
  let encrypted = dm ? `<i class="fa-solid fa-lock chat-encrypted-icon" title="Encrypted" aria-label="Encrypted"></i>` : '';

  if (dm) {
    for (let i = 0; i < group.members.length; i++) {
      if (group.members[i] !== mod.publicKey) {
        dm_counterparty = group.members[i];
      }
    }
  }

  let unknown_contact = '';
  if (dm && dm_counterparty) {
    const key = app.keychain.returnKey(dm_counterparty, true);
    if (!key?.added) {
      unknown_contact = `<div class="chat-unknown-contact">unknown contact -- <span class="chat-unknown-contact-add" data-publickey="${app.browser.escapeHTML(dm_counterparty)}">add user</span></div>`;
    }
  }

  let html = `<div class="${class_name} chat-popup ${dm ? 'saito-dm-chat' : ''}" id="chat-popup-${group.id}">
          			<div class="chat-header" id="chat-header-${group.id}">
			            	<div class="chat-mobile-back"><i class="fa-solid fa-arrow-left"></i></div>
              			<div class="chat-details">
              				${encrypted}
              				<div id="chat-group-${group.id}" class="chat-group${dm ? ' saito-address' : ''}" data-id="${app.browser.escapeHTML(dm ? dm_counterparty : group.name)}">${app.browser.escapeHTML(group.name)}</div>
              			</div>
			              <div class="chat-action-icons">
			                <div class="chat-actions"></div>
			                <div class="chat-action-menu" data-id="${group.id}"><i class="fa-solid fa-ellipsis-vertical"></i></div>
				             </div>
            			<div class="chat-header-nav">
				            <i class="fa-solid fa-window-minimize chat-sizing-icon chat-minimizer-icon"></i>
				            <i class="fa-regular fa-square chat-sizing-icon chat-maximizer-icon"></i>
				            <i id="chat-container-close" class="chat-container-close fas fa-times"></i>
			            </div>
			          </div>
          ${unknown_contact}

          <div class="chat-body">
            <!--div id="load-older-chats" class="saito-chat-button" data-id="${group.id}">check for earlier messages</div-->
            ${mod.returnChatBody(group.id)}
          </div>

          <div class="chat-footer">
            ${
              dm
                ? `<button type="button" class="chat-file-button" title="Send a file" aria-label="Send a file"><i class="fa-solid fa-paperclip"></i></button>
            <input type="file" class="chat-file-input" hidden />`
                : ''
            }
            <i class="fa-regular fa-paper-plane chat-input-submit saito-button-mouse-over" id="chat-input-submit"></i>
          	<div class="saito-mentions-list saito-overlay-panel compact hidden" id="saito-mentions-list"></div>
          </div>


      </div>
  `;

  return html;
};
