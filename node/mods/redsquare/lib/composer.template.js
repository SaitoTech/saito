function escapeAttribute(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

module.exports = ({ avatar = '', name = '' } = {}) => {
  const safeName = escapeAttribute(name || 'You');
  const safeAvatar = escapeAttribute(avatar || '/saito/img/dreamscape.png');

  return `
    <section class="feed-composer" aria-label="Create a post" hidden>
      <div class="drop-hint" aria-hidden="true">Drop images to attach</div>
      <img class="avatar saito-identicon" src="${safeAvatar}" alt="${safeName}" />
      <div class="compose-body">
        <textarea
          class="draft"
          rows="1"
          placeholder="What's happening?"
          aria-label="What's happening?"
        ></textarea>
        <div class="attachments"></div>
        <div class="bar">
          <div class="tools">
          <button type="button" class="tool" data-compose="image" aria-label="Add images" title="Add images">
            <i class="fa-regular fa-image" aria-hidden="true"></i>
          </button>
            <button type="button" class="tool" data-compose="emoji" aria-label="Add emoji" title="Add emoji">
              <i class="fa-regular fa-face-smile" aria-hidden="true"></i>
            </button>
            <button type="button" class="tool" data-compose="gif" aria-label="Add GIF" title="Add GIF">
              <i class="fa-solid fa-photo-film" aria-hidden="true"></i>
            </button>
          </div>
          <button type="button" class="post" disabled>Post</button>
        </div>
        <input
          class="file-input treated"
          type="file"
          accept="image/png,image/jpeg,image/jpg,image/gif,image/webp"
          tabindex="-1"
          aria-hidden="true"
        />
      </div>
    </section>
  `;
};
