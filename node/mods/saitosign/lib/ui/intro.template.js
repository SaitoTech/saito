// What is said here must stay true of the app as it is today (checked against
// the code on 31 Dec). Before changing a line, check the thing it describes:
// deletion times in share-protocol.js and deadline.js, signing in auth.js.
// The right-hand column describes what large services publish about
// themselves; see SOURCES.
const ROWS = [
  ['Price', 'Free. No subscription.',
    'A paid plan to keep sending, often with a limit on how many documents.'],
  ['Getting started', 'No account and no password. Open the page and add your document.',
    'The sender opens an account and sets a password.'],
  ['Ads and tracking', 'No ads and no tracking cookies.',
    'Advertising and tracking cookies are common on their websites.'],
  ['How long documents are kept', 'Unfinished: deleted after 5 business days. Signed by everyone: deleted after about 30 days.',
    'Commonly kept until the account owner removes them.'],
  ['If hackers get in', 'There are no customer accounts, so there is no list of passwords to steal. Older documents are already gone.',
    'Customer accounts and years of documents sit in one place, which makes it a target.'],
  ['How a signature is made', "On the signer's own device, with a private key that stays there. It is the same kind of key that protects a Saito blockchain wallet.",
    "On the provider's servers, which seal the finished document with the provider's own certificate."],
  ['Who holds the proof', 'You do. Download the signed document, the certificate and the full signing record. Any Saito server that runs SaitoSign can check them.',
    "You get the document and a certificate. The full history stays in the provider's system."],
  ['If a court asks the company', 'Once a document is deleted from our server, there is nothing there to hand over. The people who signed can still be asked for their own copies.',
    'For as long as the provider holds the document, it can be ordered to produce it.']
];

const SOURCES = 'The right-hand column is based on information published by DocuSign and Dropbox Sign, read in December 2026. Services differ, so check the one you use.';

function rowHTML([label, ours, theirs]) {
  return `
    <tr>
      <th scope="row">${label}</th>
      <td class="ours"><span class="who">SaitoSign</span>${ours}</td>
      <td class="theirs"><span class="who">Typical signing service</span>${theirs}</td>
    </tr>
  `;
}

module.exports = function introTemplate() {
  return `
    <main class="intro-page">
      <section class="hero">
        <div class="pitch">
          <h1>Saito<span class="sign">Sign</span></h1>
          <p class="headline">Free signing that doesn't hold on to your documents.</p>
          <p class="summary">Add a document, click where each person signs, and send it. They sign from a link in their email, with nothing to install.</p>
          <div class="actions">
            <button type="button" class="saito-button-primary" data-intro-start>Start a document</button>
            <button type="button" class="saito-button-secondary" data-intro-dismiss>Don't show me this again</button>
          </div>
        </div>
        <div class="year" role="group" aria-labelledby="saitosign-year">
          <h2 id="saitosign-year">A year after you sign, what is still on the company's server?</h2>
          <div class="servers">
            <div class="server ours">
              <h3>SaitoSign</h3>
              <p class="nothing">Not your document</p>
              <p>Deleted about 30 days after everyone signed. You and the other signers keep your own copies.</p>
            </div>
            <div class="server">
              <h3>Typical signing service</h3>
              <ul>
                <li>Your signed document</li>
                <li>Its signing history</li>
                <li>Your account and password</li>
              </ul>
              <p>Unless someone removes them.</p>
            </div>
          </div>
        </div>
      </section>

      <section class="compare" aria-labelledby="saitosign-compare">
        <h2 id="saitosign-compare">Side by side</h2>
        <table>
          <thead>
            <tr>
              <td></td>
              <th scope="col" class="ours">SaitoSign</th>
              <th scope="col">Typical signing service</th>
            </tr>
          </thead>
          <tbody>${ROWS.map(rowHTML).join('')}</tbody>
        </table>
        <p class="sources">${SOURCES}</p>
      </section>

      <section class="next">
        <h2>Coming next: proof on the Saito blockchain</h2>
        <p>We plan to record a fingerprint of each finished document on a public blockchain that no single company controls. Anyone could then confirm that a document is unchanged without asking us. The document itself would never be published. This is not available yet.</p>
      </section>

      <div class="actions closing">
        <button type="button" class="saito-button-primary" data-intro-start>Start a document</button>
      </div>
    </main>
  `;
};
module.exports.ROWS = ROWS;
