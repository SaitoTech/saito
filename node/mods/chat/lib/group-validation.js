// Invited groups use a generated public key. DMs and community chats use hashes,
// and embedded chats can use a game, league or call identifier.
function isChatId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_.:+/=-]+$/.test(id) && !(id in Object.prototype);
}

function isGroupInvite(app, invite) {
  return !!(
    invite &&
    typeof invite === 'object' &&
    !Array.isArray(invite) &&
    typeof invite.name === 'string' &&
    app.crypto.isPublicKey(invite.id) &&
    app.crypto.isPublicKey(invite.admin) &&
    (invite.sender === undefined || app.crypto.isPublicKey(invite.sender))
  );
}

function decodeGroupInvite(app, parameter) {
  // URLSearchParams turns unescaped "+" in older links into spaces.
  const encoded = parameter.replace(/ /g, '+');
  try {
    const decoded = app.crypto.base64ToString(encoded);
    // Buffer's Base64 decoder silently skips invalid characters.
    if (app.crypto.stringToBase64(decoded) !== encoded) {
      return null;
    }
    const invite = JSON.parse(decoded);
    if (isGroupInvite(app, invite)) {
      const { id, name, admin, sender } = invite;
      return { id, name, admin, sender };
    }
  } catch {
    // An invalid link must not interrupt Chat startup.
  }
  return null;
}

function isMemberMap(app, members) {
  return (
    members != null &&
    typeof members === 'object' &&
    !Array.isArray(members) &&
    Object.keys(members).every((key) => app.crypto.isPublicKey(key))
  );
}

function isStoredChatGroup(app, id, group) {
  if (
    !isChatId(id) ||
    group?.id !== id ||
    typeof group.name !== 'string' ||
    !Array.isArray(group.members) ||
    !Array.isArray(group.txs)
  ) {
    return false;
  }
  if (group.member_ids == null) {
    return true;
  }
  return (
    app.crypto.isPublicKey(id) &&
    isMemberMap(app, group.member_ids) &&
    group.members.every((key) => app.crypto.isPublicKey(key))
  );
}

module.exports = { isChatId, isGroupInvite, decodeGroupInvite, isMemberMap, isStoredChatGroup };
