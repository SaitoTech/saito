const ROOT = '/scan';

function url(parts = [], query = {}) {
  const path = parts.map((part) => encodeURIComponent(String(part))).join('/');
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (name === 'as_of_height') continue;
    if (value !== undefined && value !== null && value !== '') search.set(name, String(value));
  }
  return ROOT + (path ? '/' + path : '') + (search.size ? '?' + search : '');
}

function occurrenceContext(ctx, height) {
  if (height != null && ctx.as_of_height != null && BigInt(height) > BigInt(ctx.as_of_height))
    return { ...ctx, as_of_block_hash: undefined };
  return ctx;
}

function addressUrl(address, context) {
  if (context.asset) {
    return url(['asset', context.asset, 'transfers'], {
      address,
      as_of_block_hash: context.as_of_block_hash
    });
  }
  return url(['address', address], context);
}

const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[c]
  );

module.exports = { ROOT, url, addressUrl, escape, occurrenceContext };
