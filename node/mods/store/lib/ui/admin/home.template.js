function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function successBanner() {
  return `
    <aside class="listing-success" data-listing-success role="status" aria-live="polite">
      <button type="button" class="saito-icon-button close" data-action="dismiss-success" aria-label="Dismiss">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
      <p class="title">Successful Listing!</p>
      <p class="body">Your listing is now live on the Saito Network.</p>
      <p class="body">If you'd like to modify its price, description or sales terms, you can do so at any time by opening your listing.</p>
    </aside>
  `;
}

function formatSaito(app, nolan) {
  let value = 0n;
  try {
    value = BigInt(nolan ?? 0);
  } catch (err) {
    return '';
  }
  if (value <= 0n) {
    return '';
  }
  if (app?.wallet?.convertNolanToSaito) {
    return `${app.wallet.convertNolanToSaito(value)} SAITO`;
  }
  return `${value.toString()} SAITO`;
}

function revenueLines(app, home = {}) {
  const lines = [];
  const saito = formatSaito(app, home?.saito_nolan);
  if (saito) {
    lines.push(saito);
  }
  for (const entry of home?.web3_revenue || []) {
    const ticker = String(entry?.ticker || '').trim();
    const amount = String(entry?.amount || '').trim();
    if (ticker && amount && amount !== '0') {
      lines.push(`${amount} ${ticker}`);
    }
  }
  return lines;
}

function activityAmount(app, entry = {}) {
  const ticker = String(entry.web3_ticker || '').trim();
  const amount = String(entry.web3_amount || '').trim();
  if (ticker && amount && amount !== '0') {
    return `${amount} ${ticker}`;
  }
  return formatSaito(app, entry.saito_nolan);
}

function shortKey(value = '') {
  const key = String(value || '').trim();
  if (key.length <= 14) {
    return key;
  }
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

function formatWhen(value) {
  let n = Number(value) || 0;
  if (n > 0 && n < 1e12) {
    n *= 1000;
  }
  if (!n) {
    return '';
  }
  try {
    return new Date(n).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  } catch (err) {
    return '';
  }
}

function taskState(home, progress, loaded) {
  const published = loaded && Number(home?.published_listings) > 0;
  const customized = loaded && home?.customized === true;
  return [
    {
      id: 'product',
      title: 'Add your first product',
      body: 'Publish a product so customers have something to buy.',
      action: 'list-item',
      label: 'Add product',
      done: published
    },
    {
      id: 'customize',
      title: 'Customize your store',
      body: 'Add your store identity and configure its appearance.',
      action: 'open-settings',
      label: 'Store settings',
      done: customized
    },
    {
      id: 'preview',
      title: 'Preview your storefront',
      body: 'Open the public store and see how your products appear to customers.',
      action: 'preview-store',
      label: 'Preview store',
      done: !!progress?.previewed
    },
    {
      id: 'share',
      title: 'Share your store',
      body: 'Open your storefront and share it with customers.',
      action: 'share-store',
      label: 'Open storefront',
      done: !!progress?.shared
    }
  ];
}

function activitySection(app, home, loading, failed) {
  if (loading) {
    return `
      <section class="merchant-panel" aria-busy="true">
        <h3>Recent activity</h3>
        <p class="merchant-checklist-note">Loading activity…</p>
      </section>
    `;
  }
  if (failed) {
    return `
      <section class="merchant-panel">
        <h3>Recent activity</h3>
        <div class="merchant-empty">
          <p class="merchant-empty-title">Activity unavailable</p>
          <p>New listings and confirmed sales will show here once store records load.</p>
        </div>
      </section>
    `;
  }
  const items = Array.isArray(home?.activity) ? home.activity : [];
  if (!items.length) {
    return `
      <section class="merchant-panel">
        <h3>Recent activity</h3>
        <div class="merchant-empty">
          <p class="merchant-empty-title">No activity yet</p>
          <p>When you publish a listing or receive a confirmed sale, it will appear here.</p>
        </div>
      </section>
    `;
  }
  const rows = items
    .map((entry) => {
      const title = String(entry.title || '').trim() || 'Untitled product';
      const kind = entry.kind === 'sale' ? 'Sale received' : 'Listing published';
      const amount = activityAmount(app, entry);
      const when = formatWhen(entry.at);
      const buyer = entry.kind === 'sale' && entry.buyer ? `Buyer ${shortKey(entry.buyer)}` : '';
      const meta = [when, amount, buyer].filter(Boolean).map(escapeHtml).join(' · ');
      return `
        <li class="merchant-activity-item">
          <span class="merchant-activity-kind">${escapeHtml(kind)}</span>
          <span class="merchant-activity-title">${escapeHtml(title)}</span>
          ${meta ? `<span class="merchant-activity-meta">${meta}</span>` : ''}
        </li>
      `;
    })
    .join('');
  return `
    <section class="merchant-panel">
      <h3>Recent activity</h3>
      <ol class="merchant-activity">${rows}</ol>
    </section>
  `;
}

function dashboard({
  app,
  shareUrl = '',
  home = null,
  loading = false,
  failed = false,
  progress = {}
} = {}) {
  const loaded = !!home && !loading && !failed;
  const tasks = taskState(home, progress, loaded);
  const doneCount = tasks.filter((task) => task.done).length;
  const complete = loaded && doneCount === tasks.length;
  const lines = loaded ? revenueLines(app, home) : [];
  const url = escapeHtml(shareUrl);

  const welcome = `
    <header class="merchant-welcome">
      <div class="store-admin-page-header merchant-welcome-heading">
        <h2 class="store-admin-page-title">Welcome to Your Store</h2>
        ${
          shareUrl
            ? `<a class="saito-button-primary" data-action="preview-store" href="${url}">View Store</a>`
            : ''
        }
      </div>
      <p class="merchant-lead">Let's get your store ready for business.</p>
    </header>
  `;

  const taskItems = tasks
    .map((task, index) => {
      const firstOpen = !task.done && tasks.slice(0, index).every((item) => item.done);
      const buttonClass = firstOpen ? 'saito-button-primary' : 'saito-button-secondary';
      const action = task.done
        ? '<span class="merchant-task-done">Done</span>'
        : `<button type="button" class="${buttonClass}" data-action="${task.action}">${escapeHtml(task.label)}</button>`;
      return `
        <li class="merchant-task${task.done ? ' is-done' : ''}">
          <span class="merchant-task-mark" aria-hidden="true">${task.done ? '✓' : ''}</span>
          <div class="merchant-task-copy">
            <p class="merchant-task-title">${escapeHtml(task.title)}</p>
            <p class="merchant-task-body">${escapeHtml(task.body)}</p>
          </div>
          ${action}
        </li>
      `;
    })
    .join('');

  const progressNote = loading
    ? 'Checking your store…'
    : failed
      ? 'Store records are unavailable'
      : `${doneCount} of ${tasks.length} complete`;

  const shareField = shareUrl
    ? `<div class="merchant-share">
        <input class="merchant-share-url" type="text" readonly value="${url}" aria-label="Public storefront link" />
        <button type="button" class="saito-icon-button merchant-share-copy" data-action="copy-store-link" title="Copy store link" aria-label="Copy store link">
          <i class="fas fa-copy" aria-hidden="true"></i>
        </button>
      </div>`
    : '';

  const checklist = complete
    ? `
    <section class="merchant-checklist is-complete" data-merchant-checklist>
      <div class="merchant-ready">
        <h3>Your store is ready!</h3>
        <p>You've finished setting up your store. You can return to this management console anytime to add new listings, check the status of your sales, manage orders, and withdraw proceeds in supported third-party cryptocurrencies when applicable.</p>
        <p>When you're ready to share your store with customers, give them the following link. Anyone who opens it will arrive at your public storefront.</p>
        ${shareField}
      </div>
    </section>
  `
    : `
    <section class="merchant-checklist" data-merchant-checklist>
      <div class="merchant-checklist-head">
        <div>
          <h3>Things to do next</h3>
          <p>${escapeHtml(progressNote)}</p>
        </div>
      </div>
      ${
        !loading
          ? `<div class="merchant-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${tasks.length}" aria-valuenow="${doneCount}">
              <span style="width:${Math.round((doneCount / tasks.length) * 100)}%"></span>
            </div>
            ${
              failed
                ? '<p class="merchant-checklist-note">Product and storefront setup stay open until the store records can be loaded.</p>'
                : ''
            }
            <ol class="merchant-tasks">${taskItems}</ol>`
          : ''
      }
    </section>
  `;

  const metric = (label, value, hint, action = '') => `
    <article class="merchant-metric">
      <p class="merchant-metric-label">${escapeHtml(label)}</p>
      <p class="merchant-metric-value">${value}</p>
      <p class="merchant-metric-hint">${escapeHtml(hint)}</p>
      ${
        action
          ? `<button type="button" class="merchant-metric-link" data-action="${action}">View</button>`
          : ''
      }
    </article>
  `;

  let overview = '';
  if (loading || (!failed && !home)) {
    overview = `
      <section class="merchant-overview" aria-busy="true">
        ${metric('Sales', '…', 'Confirmed sales')}
        ${metric('Revenue', '…', 'By currency')}
        ${metric('Active listings', '…', 'Available to buy')}
      </section>
    `;
  } else if (failed) {
    overview = `
      <section class="merchant-panel">
        <h3>Store overview</h3>
        <div class="merchant-empty">
          <p class="merchant-empty-title">Overview unavailable</p>
          <p>Sales and listing totals appear when the store can be reached. Nothing is shown in their place.</p>
        </div>
      </section>
    `;
  } else {
    const revenue =
      lines.length > 0
        ? lines.map((line) => `<span>${escapeHtml(line)}</span>`).join('')
        : '<span class="is-empty">No completed sales</span>';
    const pending =
      home.pending_purchases > 0
        ? metric(
            'Purchases in progress',
            String(home.pending_purchases),
            'Payment started and not yet confirmed'
          )
        : '';
    overview = `
      <section class="merchant-overview">
        ${metric('Sales', String(home.sales_count), 'Confirmed on the network', 'open-sales')}
        <article class="merchant-metric">
          <p class="merchant-metric-label">Revenue</p>
          <p class="merchant-metric-value merchant-metric-lines">${revenue}</p>
          <p class="merchant-metric-hint">${
            lines.length > 1 ? 'Separated by currency' : 'From confirmed sales'
          }</p>
        </article>
        ${metric(
          'Active listings',
          String(home.active_listings),
          'Available to buy',
          'open-listings'
        )}
        ${pending}
      </section>
    `;
  }

  return `
    <div class="merchant-home">
      ${welcome}
      ${checklist}
      ${overview}
      ${activitySection(app, home, loading, failed)}
    </div>
  `;
}

module.exports = ({
  denied = false,
  showSuccess = false,
  app,
  shareUrl = '',
  home = null,
  loading = false,
  failed = false,
  progress = {}
} = {}) => {
  if (denied) {
    return `
      <section class="admin-denied" role="status">
        <p class="body">Please login with the appropriate account to manage this Store.</p>
      </section>
    `;
  }

  const success = showSuccess ? successBanner() : '';
  return `
    <div class="storefront-admin">
      ${success}
      ${dashboard({ app, shareUrl, home, loading, failed, progress })}
    </div>
  `;
};

module.exports.taskState = taskState;
