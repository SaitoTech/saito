module.exports = (summary_html) => {
  return `
    <div class="archive-home">
      <h1 class="archive-title">Archive</h1>
      <p class="archive-subtitle">Decentralized Storage for the Saito Network</p>
      <div class="archive-globe" aria-hidden="true">
        <svg viewBox="0 0 320 320" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="archive-globe-shade" cx="38%" cy="36%" r="68%">
              <stop offset="0%" stop-color="#243044"/>
              <stop offset="55%" stop-color="#121820"/>
              <stop offset="100%" stop-color="#07090d"/>
            </radialGradient>
          </defs>
          <circle cx="160" cy="160" r="118" fill="url(#archive-globe-shade)" stroke="#2c3a4e" stroke-width="1"/>
          <ellipse cx="160" cy="160" rx="118" ry="42" fill="none" stroke="#3d4f68" stroke-width="0.6"/>
          <ellipse cx="160" cy="160" rx="78" ry="118" fill="none" stroke="#3d4f68" stroke-width="0.6"/>
          <ellipse cx="160" cy="160" rx="118" ry="88" fill="none" stroke="#314158" stroke-width="0.5"/>
          <path d="M42 160 H278 M70 108 H250 M70 212 H250" fill="none" stroke="#314158" stroke-width="0.5"/>
          <line x1="96" y1="78" x2="214" y2="232" stroke="#5d7190" stroke-width="0.4"/>
          <line x1="78" y1="196" x2="248" y2="112" stroke="#5d7190" stroke-width="0.4"/>
          <line x1="120" y1="58" x2="188" y2="262" stroke="#5d7190" stroke-width="0.4"/>
          <circle cx="118" cy="104" r="2.2" fill="#d7e2f0"/>
          <circle cx="206" cy="128" r="2.2" fill="#d7e2f0"/>
          <circle cx="154" cy="168" r="2.6" fill="#f4f7fb"/>
          <circle cx="132" cy="214" r="2" fill="#d7e2f0"/>
          <circle cx="196" cy="198" r="2" fill="#d7e2f0"/>
        </svg>
      </div>
      <div class="archive-destinations">
        <a class="archive-destination" href="/archive#vault" data-archive-route="vault">
          <span class="archive-destination-title">Store a File</span>
          <span class="archive-destination-copy">Upload a file and keep it behind an access key.</span>
        </a>
        <a class="archive-destination" href="/archive#search" data-archive-route="search">
          <span class="archive-destination-title">Find a Transaction</span>
          <span class="archive-destination-copy">Look up a transaction by its signature.</span>
        </a>
        <a class="archive-destination" href="/archive#stats" data-archive-route="stats">
          <span class="archive-destination-title">Archive Stats</span>
          <span class="archive-destination-copy">See what this Archive node is storing.</span>
        </a>
      </div>
      <section class="archive-summary">
        <h2>This Archive node</h2>
        <p class="archive-summary-note">Uploaded files and transactions marked for preservation stay. Other stored transactions are temporary network data and are pruned.</p>
        ${summary_html}
      </section>
      <nav class="archive-more">
        <a href="/archive#records" data-archive-route="records">Records</a>
        <a href="/archive#settings" data-archive-route="settings">Settings</a>
      </nav>
    </div>
  `;
};
