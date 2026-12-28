const { walletKeys } = require('./auth');

function readRecipientSecret(search, hash) {
  const read = (query) => {
    const params = new URLSearchParams(String(query || '').replace(/^\?/, ''));
    return params.get('verify') || '';
  };
  const searched = read(search);
  if (searched) {
    return searched;
  }
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) {
    return '';
  }
  const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
  return read(query);
}

function locationWithoutRecipientSecret(href) {
  const url = new URL(String(href || ''), 'http://localhost');
  url.searchParams.delete('verify');
  const raw = url.hash.replace(/^#/, '');
  if (raw) {
    const splitAt = raw.indexOf('?');
    const prefix = splitAt >= 0 ? raw.slice(0, splitAt) : '';
    const query = splitAt >= 0 ? raw.slice(splitAt + 1) : (raw.includes('=') ? raw : '');
    if (query) {
      const params = new URLSearchParams(query);
      params.delete('verify');
      const nextQuery = params.toString();
      const hashBody = prefix
        ? (nextQuery ? `${prefix}?${nextQuery}` : prefix)
        : nextQuery;
      url.hash = hashBody ? `#${hashBody}` : '';
    }
  }
  const relative = `${url.pathname}${url.search}${url.hash}`;
  if (/^https?:/i.test(String(href || ''))) {
    return `${url.origin}${relative}`;
  }
  return relative;
}

function readShareParameters(search, hash) {
  const read = (query) => {
    const params = new URLSearchParams(String(query || '').replace(/^\?/, ''));
    return {
      id: params.get('share') || '',
      token: params.get('token') || ''
    };
  };
  const searched = read(search);
  if (searched.id && searched.token) {
    return searched;
  }
  const raw = String(hash || '');
  const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '';
  return read(query);
}

function openedThroughShare(source) {
  return source?.receivedBy === 'link' || Boolean(source?.shareId) || source?.hasShareParameters === true;
}

function documentIsEditable(source) {
  if (openedThroughShare(source)) {
    return false;
  }
  return source?.finalized !== true && source?.isCreator === true && source?.hasCreatorProof === true;
}

// The person who sent this document and has nothing to sign on it, as far as
// this device knows. They are shown its progress, not asked to sign. Someone
// who opened a personal invitation, or already signs here, is not included.
function viewingAsSender(app, record, mod) {
  const creator = String(record?.creator || '').trim();
  const keys = walletKeys(app);
  if (!mod?.share?.id || record?.finalized !== true || !keys.includes(creator) || Number.isInteger(mod.invitedSigner)) {
    return false;
  }
  return !(record.users || []).some((user, index) => keys.includes(String(user?.publickey || '').trim())
    && (record.actions || []).some((action) => Number(action.user) === index
      && (action.type === 'signature' || action.type === 'initial')));
}

function awaitingIdentity(source) {
  if (source?.viewerVerified === true || source?.eligibleSigner !== true) {
    return false;
  }
  if (openedThroughShare(source)) {
    return true;
  }
  return source?.finalized === true && source?.isCreator !== true;
}

function visibleSignerIndex(source) {
  if (!openedThroughShare(source) || awaitingIdentity(source)) {
    return null;
  }
  return Number.isInteger(source?.recognizedSigner) ? source.recognizedSigner : null;
}

module.exports = {
  viewingAsSender,
  readRecipientSecret,
  locationWithoutRecipientSecret,
  readShareParameters,
  openedThroughShare,
  documentIsEditable,
  awaitingIdentity,
  visibleSignerIndex
};
