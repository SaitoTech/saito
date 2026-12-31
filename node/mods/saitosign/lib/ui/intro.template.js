const { TERMS_LINK, PRIVACY_LINK } = require('../legal');

// What is said here must stay true of the app as it is today (checked against
// the code on 31 Dec). Before changing a line, check the thing it describes:
// deletion times in share-protocol.js and deadline.js, signing in auth.js, the
// blockchain record in chain-proof.js.
// The right-hand column describes what large services publish about
// themselves; see SOURCES.
const ROWS = [
  ['Proof of signing', 'Recorded on the public Saito blockchain, with a blockchain ID on every page of the signed PDF that anyone can click and check.',
    "An ID on the document that leads to a record in the provider's own system."],
  ['Spotting a changed PDF', 'Drop the PDF on our check page. It tells you at once whether it is the exact file made after everyone signed. The PDF stays on your device.',
    'A digital seal inside the PDF shows changes when it is opened in a program such as Adobe Reader.'],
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
  ['Who holds the proof', 'You do. The signing record you download shows who signed, when, and that nothing was changed. Any Saito server running SaitoSign can check it.',
    "You get the document and a certificate. The full history stays in the provider's system."],
  ['If a court asks the company', 'Once a document is deleted from our server, we no longer have it to hand over. The proof is not deleted: anyone with the signed PDF can still click its blockchain ID and see the record. The people who signed can still be asked for their own copies.',
    'For as long as the provider holds the document, it can be ordered to produce it.']
];

const SOURCES = 'The right-hand column is based on information published by DocuSign and Dropbox Sign, read in December 2026. Services differ, so check the one you use.';

function rowHTML([label, ours, theirs]) {
  return `
    <tr>
      <th scope="row">${label}</th>
      <td class="ours">${ours}</td>
      <td class="theirs">${theirs}</td>
    </tr>
  `;
}

module.exports = function introTemplate() {
  return `
    <main class="intro-page">
      <section class="top">
        <div class="pitch">
          <h1>Saito<span class="sign">Sign</span></h1>
          <p class="headline">Free signing that doesn't hold on to your documents.</p>
          <p class="summary">Add a document, click where each person signs, and send it. They sign from a link in their email, with nothing to install.</p>
          <div class="actions">
            <button type="button" class="saito-button-primary" data-intro-start>Start a document</button>
            <button type="button" class="saito-button-secondary" data-intro-dismiss>Don't show me this again</button>
          </div>
        </div>
      </section>

      <section class="chain">
        <h2>Proof on the Saito blockchain</h2>
        <p>When everyone has signed, a fingerprint of the document and its signatures is recorded on the public Saito blockchain. The blockchain ID is printed on every page of the signed PDF. Click it to see when the document was recorded, and to check that your PDF has not been changed. Your document, name and email never go on the blockchain.</p>
      </section>

      <section class="compare" aria-labelledby="saitosign-compare">
        <h2 id="saitosign-compare">SaitoSign and a typical signing service, side by side</h2>
        <table>
          <thead>
            <tr>
              <td class="corner"></td>
              <th scope="col" class="ours">SaitoSign</th>
              <th scope="col">Typical signing service</th>
            </tr>
          </thead>
          <tbody>${ROWS.map(rowHTML).join('')}</tbody>
        </table>
        <p class="sources">${SOURCES}</p>
      </section>

      <div class="actions closing">
        <button type="button" class="saito-button-primary" data-intro-start>Start a document</button>
      </div>
      <p class="legal">${TERMS_LINK} ${PRIVACY_LINK}</p>
    </main>
  `;
};
module.exports.ROWS = ROWS;
