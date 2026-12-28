module.exports = (feed = 'foryou') => {
  const tabs = [
    ['foryou', 'For You'],
    ['following', 'Following'],
    ['media', 'Media']
  ];

  const buttons = tabs
    .map(([id, label]) => {
      const selected = id === feed;

      return `
        <button
          type="button"
          class="tab${selected ? ' active' : ''}"
          role="tab"
          id="redsquare-feed-${id}"
          data-feed="${id}"
          aria-selected="${selected ? 'true' : 'false'}"
          tabindex="${selected ? '0' : '-1'}"
        ><span class="label">${label}</span></button>
      `;
    })
    .join('');

  return `
    <nav class="feed-nav" role="tablist" aria-label="Feed" hidden>
      ${buttons}
    </nav>
  `;
};
