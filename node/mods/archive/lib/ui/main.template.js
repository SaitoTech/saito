module.exports = () => {
  return `
    <div class="archive-home">
      <div class="archive-hero">
        <div class="archive-hero-caption">
          <div>
            <h1>Saito Archive Node</h1>
            <p>Distributed storage for the Saito Network.</p>
          </div>
        </div>
      </div>
      <nav class="archive-destinations" aria-label="Archive">
        <a class="archive-destination" href="/archive#vault" data-archive-action="upload">
          <span class="archive-destination-mark" aria-hidden="true"><i class="fa-solid fa-arrow-up-from-bracket"></i></span>
          <span class="archive-destination-body">
            <span class="archive-destination-title">Upload</span>
            <span class="archive-destination-copy">Store data on the Saito network.</span>
          </span>
        </a>
        <a class="archive-destination" href="/archive#vault" data-archive-action="download">
          <span class="archive-destination-mark" aria-hidden="true"><i class="fa-solid fa-download"></i></span>
          <span class="archive-destination-body">
            <span class="archive-destination-title">Download</span>
            <span class="archive-destination-copy">Access files from this Archive node.</span>
          </span>
        </a>
        <a class="archive-destination" href="/archive#search" data-archive-route="search">
          <span class="archive-destination-mark" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></span>
          <span class="archive-destination-body">
            <span class="archive-destination-title">Search</span>
            <span class="archive-destination-copy">Find on-chain data or search by advanced criteria.</span>
          </span>
        </a>
      </nav>
      <p id="archive-home-summary" class="archive-home-notice"></p>
      <footer class="archive-close">
        <a class="archive-docs" href="https://wiki.saito.io/applications/archive" target="_blank" rel="noopener noreferrer">Learn more about file storage on Saito.</a>
        <svg class="archive-mesh" viewBox="0 0 760 420" aria-hidden="true">
          <g class="archive-mesh-lines" fill="none">
            <line x1="210" y1="300" x2="310" y2="250" />
            <line x1="310" y1="250" x2="360" y2="330" />
            <line x1="310" y1="250" x2="420" y2="210" />
            <line x1="360" y1="330" x2="470" y2="290" />
            <line x1="360" y1="330" x2="450" y2="380" />
            <line x1="420" y1="210" x2="470" y2="290" />
            <line x1="420" y1="210" x2="520" y2="160" />
            <line x1="470" y1="290" x2="560" y2="240" />
            <line x1="470" y1="290" x2="580" y2="340" />
            <line x1="450" y1="380" x2="560" y2="400" />
            <line x1="450" y1="380" x2="580" y2="340" />
            <line x1="520" y1="160" x2="560" y2="240" />
            <line x1="520" y1="160" x2="640" y2="120" />
            <line x1="560" y1="240" x2="660" y2="190" />
            <line x1="560" y1="240" x2="640" y2="300" />
            <line x1="580" y1="340" x2="680" y2="360" />
            <line x1="640" y1="120" x2="660" y2="190" />
            <line x1="640" y1="120" x2="740" y2="90" />
            <line x1="660" y1="190" x2="760" y2="150" />
            <line x1="660" y1="190" x2="740" y2="250" />
            <line x1="640" y1="300" x2="740" y2="250" />
            <line x1="680" y1="360" x2="780" y2="320" />
            <line x1="560" y1="400" x2="680" y2="360" />
            <line x1="280" y1="190" x2="420" y2="210" />
            <line x1="740" y1="90" x2="800" y2="150" />
          </g>
          <g class="archive-mesh-nodes">
            <circle cx="210" cy="300" r="2.4" />
            <circle cx="280" cy="190" r="2.2" />
            <circle cx="310" cy="250" r="3" />
            <circle cx="360" cy="330" r="3.2" />
            <circle cx="420" cy="210" r="2.8" />
            <circle cx="450" cy="380" r="2.6" />
            <circle cx="470" cy="290" r="3.8" class="is-bright" />
            <circle cx="520" cy="160" r="3" />
            <circle cx="560" cy="240" r="4.2" class="is-bright" />
            <circle cx="560" cy="400" r="2.4" />
            <circle cx="580" cy="340" r="3.4" class="is-bright" />
            <circle cx="640" cy="120" r="3" />
            <circle cx="640" cy="300" r="2.8" />
            <circle cx="660" cy="190" r="4" class="is-bright" />
            <circle cx="680" cy="360" r="3.2" />
            <circle cx="740" cy="90" r="2.6" />
            <circle cx="740" cy="250" r="3.4" class="is-bright" />
            <circle cx="760" cy="150" r="2.4" />
            <circle cx="780" cy="320" r="2.2" />
            <circle cx="800" cy="150" r="2" />
          </g>
        </svg>
      </footer>
    </div>
  `;
};
