function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadMerchantHome(app, mod) {
  return new Promise((resolve, reject) => {
    const peerKey = mod.store_public_key;
    if (!peerKey || !app?.network?.sendRequestAsTransaction) {
      reject(new Error('Store peer unavailable'));
      return;
    }
    app.network.sendRequestAsTransaction(
      'load-merchant-home',
      { module: 'Store' },
      (response) => {
        if (!response || response.err) {
          reject(new Error(response?.err || 'Unable to load store home'));
          return;
        }
        resolve(normalizeHome(response));
      },
      peerKey
    );
  });
}

function normalizeHome(response = {}) {
  return {
    active_listings: Number(response.active_listings) || 0,
    published_listings: Number(response.published_listings) || 0,
    sales_count: Number(response.sales_count) || 0,
    pending_purchases: Number(response.pending_purchases) || 0,
    saito_nolan: String(response.saito_nolan || '0'),
    web3_revenue: Array.isArray(response.web3_revenue) ? response.web3_revenue : [],
    customized: response.customized === true,
    activity: Array.isArray(response.activity) ? response.activity : []
  };
}

function readProgress(app, publicKey = '') {
  const key = String(publicKey || '').trim();
  const row = app?.options?.store?.onboarding?.[key];
  return {
    previewed: row?.previewed === 1,
    shared: row?.shared === 1
  };
}

function markProgress(app, publicKey = '', field = '') {
  const key = String(publicKey || '').trim();
  if (!key || (field !== 'previewed' && field !== 'shared')) {
    return readProgress(app, key);
  }
  if (!app.options || typeof app.options !== 'object') {
    app.options = {};
  }
  if (!app.options.store || typeof app.options.store !== 'object') {
    app.options.store = {};
  }
  if (!app.options.store.onboarding || typeof app.options.store.onboarding !== 'object') {
    app.options.store.onboarding = {};
  }
  const current = app.options.store.onboarding[key];
  const row = current && typeof current === 'object' ? { ...current } : {};
  row[field] = 1;
  app.options.store.onboarding[key] = row;
  app.storage?.saveOptions?.();
  return readProgress(app, key);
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
  const saito = formatSaito(app, home.saito_nolan);
  if (saito) {
    lines.push(saito);
  }
  for (const entry of home.web3_revenue || []) {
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
  const verified = loaded && Number(home?.sales_count) > 0;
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
      body: 'Add categories and choose how the Featured section appears on your storefront.',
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
      body: 'Copy your public store address and send it to people you want to shop with you.',
      action: 'copy-url',
      label: 'Copy link',
      done: !!progress?.shared
    },
    {
      id: 'verify',
      title: 'Verify your purchasing experience',
      body: 'This is complete after a customer purchase is confirmed. Open the storefront and walk through a purchase.',
      action: 'preview-store',
      label: 'Open storefront',
      done: verified
    }
  ];
}

function merchantHomeTemplate({
  app,
  shareUrl = '',
  home = null,
  loading = false,
  failed = false,
  progress = {},
  setupOpen = false
} = {}) {
  const loaded = !!home && !loading && !failed;
  const tasks = taskState(home, progress, loaded);
  const doneCount = tasks.filter((task) => task.done).length;
  const complete = loaded && doneCount === tasks.length;
  const showTasks = !complete || setupOpen;
  const lines = loaded ? revenueLines(app, home) : [];
  const url = escapeHtml(shareUrl);

  const welcome = `
    <header class="merchant-welcome">
      <div class="merchant-welcome-copy">
        <h2 class="store-admin-page-title">Welcome to your store</h2>
        <p class="merchant-lead">Let's get your store ready for business.</p>
      </div>
      <div class="merchant-welcome-actions">
        ${
          shareUrl
            ? `<a class="saito-button-primary" data-action="preview-store" href="${url}">View storefront</a>`
            : ''
        }
        ${
          shareUrl
            ? `<div class="merchant-share">
                <span class="merchant-share-url" title="${url}">${url}</span>
                <button type="button" class="saito-button-secondary" data-action="copy-url">Copy link</button>
              </div>`
            : ''
        }
      </div>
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

  const checklist = `
    <section class="merchant-checklist${complete ? ' is-complete' : ''}${showTasks ? '' : ' is-collapsed'}" data-merchant-checklist>
      <div class="merchant-checklist-head">
        <div>
          <h3>${complete ? 'Your store is ready' : 'Things to do next'}</h3>
          <p>${
            complete && !showTasks
              ? 'Setup is finished. Your overview below follows confirmed listings and sales.'
              : escapeHtml(progressNote)
          }</p>
        </div>
        ${
          complete
            ? `<button type="button" class="saito-button-secondary" data-action="toggle-setup">${
                showTasks ? 'Hide setup' : 'Review setup'
              }</button>`
            : ''
        }
      </div>
      ${
        showTasks && !loading
          ? `<div class="merchant-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${tasks.length}" aria-valuenow="${doneCount}">
              <span style="width:${Math.round((doneCount / tasks.length) * 100)}%"></span>
            </div>
            ${
              failed
                ? '<p class="merchant-checklist-note">Product, storefront setup, and purchase checks stay open until the store records can be loaded.</p>'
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
  if (loading) {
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

  const activity = activitySection(app, home, loading, failed);

  return `
    <div class="merchant-home">
      ${welcome}
      ${checklist}
      ${overview}
      ${activity}
    </div>
  `;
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

module.exports = {
  loadMerchantHome,
  readProgress,
  markProgress,
  merchantHomeTemplate,
  taskState
};
