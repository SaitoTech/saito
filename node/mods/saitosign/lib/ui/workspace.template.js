function escapeHTML(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function knownSignerList(people, id) {
  const list = Array.isArray(people) ? people : [];
  if (!list.length) {
    return '';
  }
  const options = list.map((person) => `<option value="${escapeHTML(person.name)}" label="${escapeHTML(person.email)}"></option>`).join('');
  return `<datalist id="${id}">${options}</datalist>`;
}

function pct(value) {
  return `${(Number(value) * 100).toFixed(2)}%`;
}

function signersHTML(view) {
  const people = view.signers
    .map((signer) => {
      const arrived = signer.arrived ? ' arrived' : '';
      return `
        <li class="row signer${arrived}">
          <button type="button" class="open" data-open-signer="${signer.index}">
            <i class="fa-solid fa-user${signer.complete ? ' signed' : ''}" aria-hidden="true"></i>
            <span class="label">${escapeHTML(signer.name)}</span>
          </button>
        </li>
      `;
    })
    .join('');

  const form = view.adding_signer
    ? `
      <form class="add-signer">
        <input data-signer-name type="text" placeholder="name or email" aria-label="Signer name" autocomplete="name" list="saitosign-known-signers-people" />
        ${knownSignerList(view.known_signers, 'saitosign-known-signers-people')}
        <button type="submit" class="primary">Add</button>
      </form>
    `
    : '';

  return `
    <ul class="people">${people}</ul>
    ${form}
  `;
}

function signerAction(view) {
  if (view.adding_signer || !view.can_edit) {
    return '';
  }
  return '<button type="button" class="plus" data-add-signer aria-label="Add signer">+</button>';
}

function fieldListHTML(view) {
  if (!view.field_list.length) {
    return '';
  }

  return `
    <ul class="field-list">
      ${view.field_list
        .map(
          (field) => `
            <li class="row${field.signed ? ' signed' : ''}${field.active ? ' active' : ''}${field.confirming ? ' confirming' : ''}${field.cue ? ' cue-target' : ''}">
              <button type="button" class="open" data-open-field="${field.id}"${field.active ? ' aria-current="true"' : ''}>
                <i class="swatch" style="background:${field.color}" aria-hidden="true"></i>
                <span class="label">${escapeHTML(field.label)}</span>
                ${field.cue ? '<span class="cue">SIGN</span>' : ''}
              </button>
            </li>
          `
        )
        .join('')}
    </ul>
  `;
}

function fieldsSectionHTML(view) {
  if (!view.field_list.length) {
    return '';
  }

  const hint = view.placing
    ? '<p class="hint">Highlight the area of the document where this field belongs.</p>'
    : '';

  return `
    <section class="fields-panel">
      <div class="section-head">
        <p class="title">Signatures</p>
        ${view.can_edit ? `<button type="button" class="plus" data-add-field aria-pressed="${view.placing ? 'true' : 'false'}" aria-label="Add field">+</button>` : ''}
      </div>
      ${hint}
      ${fieldListHTML(view)}
    </section>
  `;
}

function signersSectionHTML(view) {
  if (!view.signers.length) {
    return '';
  }

  return `
    <section class="signers-panel">
      <div class="section-head">
        <p class="title">Signers</p>
        ${signerAction(view)}
      </div>
      ${signersHTML(view)}
    </section>
  `;
}

function exportControl(view) {
  if (view.signatures_uploaded || view.sent) {
    return { show: true, verified: true, label: 'Check Status' };
  }
  if (view.finalized && view.signing_ready === false) {
    return { show: false, verified: false, label: '' };
  }
  if (view.finalized || view.field_list.length > 0) {
    return { show: true, verified: false, label: 'Continue' };
  }
  return { show: false, verified: false, label: '' };
}

function railHTML(view) {
  const notice = view.notice ? `<p class="notice">${escapeHTML(view.notice)}</p>` : '';
  if (view.awaiting_identity) {
    return `
      <div class="identity" data-awaiting-identity="1">
        <p class="name">SaitoSign</p>
        <p class="file">${escapeHTML(view.file_name)}</p>
      </div>
      ${view.invitee_name ? `<p class="invitee">For <strong>${escapeHTML(view.invitee_name)}</strong>${view.invitee_email ? `<br><span>${escapeHTML(view.invitee_email)}</span>` : ''}</p>` : ''}
      <p class="guide">${escapeHTML(view.guide)}</p>
      ${notice}
      <button type="button" class="export primary" data-verify-identity>${view.invitee_name ? `Start as ${escapeHTML(view.invitee_name)}` : 'Start'}</button>
      ${view.invitee_name ? `<button type="button" class="saito-text-link not-invitee" data-not-invitee>I'm not ${escapeHTML(view.invitee_name)}</button>` : ''}
    `;
  }
  const guide = view.guide;
  const control = exportControl(view);
  const next = control.show
    ? `<button type="button" class="export primary${control.verified ? ' verified' : ''}" data-export${view.uploading ? ' disabled' : ''}>${control.label}</button>`
    : '';

  return `
    <div class="identity${view.verified ? ' verified' : ''}">
      <p class="name">SaitoSign</p>
      <p class="file">${escapeHTML(view.file_name)}</p>
    </div>

    <p class="guide">${guide}</p>
    ${view.tools || ''}
    ${view.field_list.length > 0 ? fieldListHTML(view) : ''}
    ${notice}
    ${next}
  `;
}

function handlesHTML(editable) {
  if (!editable) {
    return '';
  }
  return ['nw', 'ne', 'sw', 'se']
    .map((edge) => `<span class="handle ${edge}" data-resize="${edge}"></span>`)
    .join('');
}

function fieldsHTML(page) {
  const placed = page.fields
    .map(
      (field) => `
        <button type="button" class="field${field.signed ? ' signed' : ''}${field.readonly ? ' readonly' : ''}${field.active ? ' active' : ''}${field.confirming ? ' confirming' : ''}" ${field.readonly ? 'tabindex="-1" aria-disabled="true"' : `data-field-id="${field.id}"`} data-box-type="${escapeHTML(field.type || '')}" style="left:${pct(field.x)};top:${pct(field.y)};width:${pct(field.width)};height:${pct(field.height)};--signer:${field.color}"${field.title ? ` title="${escapeHTML(field.title)}"` : ''}>
          <span class="text">${escapeHTML(field.label)}</span>
          ${handlesHTML(page.editable)}
        </button>
      `
    )
    .join('');

  const draft = page.draft
    ? `
      <div class="field draft active" style="left:${pct(page.draft.x)};top:${pct(page.draft.y)};width:${pct(page.draft.width)};height:${pct(page.draft.height)};${page.draft.color ? `--signer:${page.draft.color}` : ''}">
        <span class="text">${escapeHTML(page.draft.label || '')}</span>
      </div>
    `
    : '';

  // Signing boxes come last, so they stay on top of marks.
  return (page.marks || '') + placed + draft;
}

function pagesHTML(view) {
  const placing = view.placing ? ' placing' : '';
  const marking = view.can_edit ? ' marking' : '';
  return view.pages
    .map(
      (page) => `
        <article class="pdf-page" data-page="${page.page}">
          <canvas class="page"></canvas>
          <div class="fields${placing}${marking}">${fieldsHTML(page)}</div>
        </article>
      `
    )
    .join('');
}

function readerHTML(view) {
  const at_start = view.page <= 1 ? ' disabled' : '';
  const at_end = view.page >= view.page_count ? ' disabled' : '';
  const zoom_out = view.zoom <= (view.zoom_min || 1) + 0.01 ? ' disabled' : '';
  const zoom_in = view.zoom >= view.zoom_max ? ' disabled' : '';
  const expanded = view.reader_expanded === true;
  const menu_icon = expanded ? 'fa-ellipsis-vertical' : 'fa-ellipsis';
  const menu_label = expanded ? 'Hide tools' : 'More tools';
  const extras = expanded
    ? `
      <div class="tools">
        ${view.can_edit ? '<button type="button" class="tool" data-add-pdf>Add PDF</button>' : ''}
        <button type="button" class="tool" data-close-document>Close document</button>
      </div>
    `
    : '';
  return `
    <div class="pages">
      <button type="button" data-page="prev" aria-label="Previous page"${at_start}><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
      <label class="where">
        <input data-page-input type="number" min="1" max="${view.page_count}" value="${view.page}" aria-label="Page number" />
        <span>of ${view.page_count}</span>
      </label>
      <button type="button" data-page="next" aria-label="Next page"${at_end}><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>
    </div>
    <div class="zoom">
      <button type="button" data-zoom="out" aria-label="Zoom out"${zoom_out}><i class="fa-solid fa-magnifying-glass-minus" aria-hidden="true"></i></button>
      <button type="button" data-zoom="in" aria-label="Zoom in"${zoom_in}><i class="fa-solid fa-magnifying-glass-plus" aria-hidden="true"></i></button>
      <button type="button" data-reader-menu aria-label="${menu_label}" aria-expanded="${expanded ? 'true' : 'false'}"><i class="fa-solid ${menu_icon}" aria-hidden="true"></i></button>
    </div>
    ${extras}
  `;
}

function workspaceTemplate(view) {
  return `
    <main class="workspace">
      <aside class="rail">${railHTML(view)}</aside>
      <section class="stage">
        <div class="sheet-wrap">
          <div class="sheet-sizer">
            <div class="sheet">
              ${pagesHTML(view)}
            </div>
          </div>
        </div>
        <div class="reader">
          ${readerHTML(view)}
        </div>
      </section>
    </main>
  `;
}

module.exports = workspaceTemplate;
module.exports.rail = railHTML;
module.exports.exportControl = exportControl;
module.exports.fields = fieldsHTML;
module.exports.reader = readerHTML;
