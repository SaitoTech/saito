module.exports = (view = {}) => {
  const escape = (value) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const expanded = view.expanded === true;
  const enabled = view.enabled === true;
  const draft = String(view.draft_publickey || '');
  const authorized = String(view.treasury_publickey || '').trim();
  const pending = !enabled || draft.trim() !== authorized;
  const status = !expanded
    ? ''
    : enabled && !pending
      ? ''
      : enabled
        ? 'The replacement key is not authorized until you update it.'
        : 'Web3 payments will not be enabled until you confirm the server authorized to make purchases.';
  const formatDate = (value) => {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) {
      return '';
    }
    return new Date(time).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  };
  const statusLabel = (value) => {
    if (value === 'accepted') {
      return 'Accepted';
    }
    if (value === 'submitted') {
      return 'Queued for manual payment';
    }
    if (value === 'forward_failed') {
      return 'Forwarding failed';
    }
    if (value === 'completed') {
      return 'Completed';
    }
    if (value === 'rejected') {
      return 'Rejected';
    }
    return String(value || '');
  };
  const yesNo = (value) => (value ? 'Yes' : 'No');
  const outstanding = Array.isArray(view.outstanding) ? view.outstanding : [];
  const history = Array.isArray(view.history) ? view.history : [];
  const review = view.review && typeof view.review === 'object' ? view.review : null;
  const withdrawal = review?.withdrawal || null;
  const sales = Array.isArray(review?.sales) ? review.sales : [];
  const checks = review?.checks || {};

  const withdrawalRows = (rows, { history: isHistory = false } = {}) => {
    if (!rows.length) {
      return `<p class="admin-store-copy">${
        isHistory ? 'No completed or rejected withdrawals.' : 'No outstanding withdrawal requests.'
      }</p>`;
    }
    return `<div class="admin-payments-table-wrap"><table class="admin-payments-table">
      <thead>
        <tr>
          <th>ID</th>
          <th>Merchant</th>
          <th>Amount</th>
          <th>Destination</th>
          <th>Requested</th>
          <th>Status</th>
          ${isHistory ? '<th>Reference</th>' : ''}
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((row) => {
            const merchant = row.merchant_name
              ? `${escape(row.merchant_name)}<div class="admin-payments-key">${escape(
                  row.requester_publickey || ''
                )}</div>`
              : `<div class="admin-payments-key">${escape(row.requester_publickey || '')}</div>`;
            return `<tr>
              <td>${escape(row.id)}<div class="admin-payments-key">${escape(row.request_id || '')}</div></td>
              <td>${merchant}</td>
              <td>${escape(row.withdrawal_amount || '')} ${escape(row.ticker || '')}</td>
              <td><div class="admin-payments-key">${escape(row.withdrawal_address || '')}</div></td>
              <td>${escape(formatDate(row.created_at))}</td>
              <td>${escape(statusLabel(row.status))}</td>
              ${isHistory ? `<td>${escape(row.payment_reference || '')}</td>` : ''}
              <td><button type="button" class="admin-button" data-action="review-withdrawal" data-id="${escape(
                row.id
              )}">Review</button></td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table></div>`;
  };

  const reviewPanel = review
    ? `<section class="admin-store-withdrawals">
        <div class="admin-store-withdrawals-head">
          <h2>Withdrawal review</h2>
          <button type="button" class="admin-button" data-action="close-review">Back</button>
        </div>
        <p class="admin-store-copy">${escape(review.evidence_note || '')}</p>
        <dl class="admin-store-review">
          <div><dt>Merchant</dt><dd>${escape(withdrawal.merchant_name || review.merchant_name || 'Unavailable')}<div class="admin-payments-key">${escape(
            withdrawal.requester_publickey || ''
          )}</div></dd></div>
          <div><dt>Amount</dt><dd>${escape(withdrawal.withdrawal_amount || '')} ${escape(
            withdrawal.ticker || ''
          )}</dd></div>
          <div><dt>Destination</dt><dd class="admin-payments-key">${escape(
            withdrawal.withdrawal_address || ''
          )}</dd></div>
          <div><dt>Request</dt><dd>${escape(withdrawal.id)} / ${escape(withdrawal.request_id || '')}</dd></div>
          <div><dt>Saito transaction</dt><dd class="admin-payments-key">${escape(
            withdrawal.saito_tx_sig || ''
          )}</dd></div>
          <div><dt>Status</dt><dd>${escape(statusLabel(withdrawal.status))}</dd></div>
          <div><dt>Requested</dt><dd>${escape(formatDate(withdrawal.created_at))}</dd></div>
          ${
            withdrawal.status === 'completed' || withdrawal.status === 'rejected'
              ? `<div><dt>Resolved</dt><dd>${escape(formatDate(withdrawal.updated_at))}</dd></div>`
              : ''
          }
          ${
            withdrawal.payment_reference
              ? `<div><dt>Payment reference</dt><dd>${escape(withdrawal.payment_reference)}</dd></div>`
              : ''
          }
        </dl>
        <h3>Sanity checks</h3>
        <ul class="admin-store-checks">
          <li>Sales found: ${yesNo(checks.sales_found)}</li>
          <li>Merchant matches reserved sales: ${yesNo(checks.merchant_matches)}</li>
          <li>Quoted sales match reserved sales: ${yesNo(checks.quoted_sales_match)}</li>
          <li>Sales reserved to this request: ${yesNo(checks.reserved_to_this_request)}</li>
          <li>Proceeds not claimed by another withdrawal: ${yesNo(checks.not_claimed_elsewhere)}</li>
          <li>Purchase payment identifiers present: ${yesNo(checks.purchase_records_present)}</li>
          <li>Sales remain on the longest chain: ${yesNo(checks.longest_chain)}</li>
        </ul>
        <h3>Underlying sales</h3>
        ${
          sales.length
            ? `<div class="admin-payments-table-wrap"><table class="admin-payments-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Amount</th>
                    <th>Purchase</th>
                    <th>Mixin transfer</th>
                    <th>Inbound payment</th>
                    <th>Reserved</th>
                  </tr>
                </thead>
                <tbody>
                  ${sales
                    .map(
                      (sale) => `<tr>
                        <td>${escape(sale.title || 'Untitled')}<div class="admin-payments-key">${escape(
                          sale.nft_id || sale.listing_signature || ''
                        )}</div></td>
                        <td>${escape(sale.amount || sale.unit_amount || '')} ${escape(sale.ticker || '')}</td>
                        <td><div class="admin-payments-key">${escape(sale.order_tx_sig || 'Unavailable')}</div>
                          <div class="admin-payments-key">${escape(sale.payment_tx_sig || '')}</div>
                          <div>${escape(sale.order_status || '')}</div></td>
                        <td><div class="admin-payments-key">${escape(sale.transfer_uuid || 'Unavailable')}</div></td>
                        <td><div class="admin-payments-key">${escape(
                          sale.inbound_payment_uuid || 'Unavailable'
                        )}</div></td>
                        <td>${sale.reserved_to_request ? 'This request' : 'Not reserved to this request'}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table></div>`
            : `<p class="admin-store-copy">No reserved sales were found for this request.</p>`
        }
        ${
          ['accepted', 'submitted', 'forward_failed'].includes(withdrawal.status)
            ? `<div class="admin-store-resolve">
                <label>Optional payment reference
                  <input class="admin-input" type="text" data-action="payment-reference" value="${escape(
                    view.payment_reference || ''
                  )}" ${view.resolving ? 'disabled' : ''} />
                </label>
                <div class="admin-store-resolve-actions">
                  <button type="button" class="admin-button" data-action="complete-withdrawal" ${
                    view.resolving ? 'disabled' : ''
                  }>Mark as Paid</button>
                  <button type="button" class="admin-button" data-action="reject-withdrawal" ${
                    view.resolving ? 'disabled' : ''
                  }>Reject</button>
                </div>
              </div>`
            : ''
        }
      </section>`
    : `<section class="admin-store-withdrawals">
        <div class="admin-store-withdrawals-head">
          <h2>Withdrawals</h2>
          <button type="button" class="admin-button" data-action="refresh-withdrawals" ${
            view.loading ? 'disabled' : ''
          }>Refresh</button>
        </div>
        <h3>Outstanding requests</h3>
        ${withdrawalRows(outstanding)}
        <h3>Completed and rejected</h3>
        ${withdrawalRows(history, { history: true })}
      </section>`;

  return `
    <div class="admin-store">
      <h1>Store</h1>
      ${view.error ? `<p class="admin-store-error">${escape(view.error)}</p>` : ''}
      <label class="admin-store-toggle">
        <input type="checkbox" data-action="toggle-web3" ${expanded ? 'checked' : ''} ${view.loading ? 'disabled' : ''} />
        <span>Enable Web3 Payments</span>
      </label>
      ${
        expanded
          ? `<p class="admin-store-copy">Please confirm the public key of the server responsible for collecting inbound Web3 payments for your Store. Your Store will only sell Web3-listed assets when payment is received through this authorized server. In a default installation, this should be the Mixin treasury node that provides the corresponding Saito payouts.</p>
            <div class="admin-store-key">
              <input class="admin-input" type="text" data-action="web3-key" spellcheck="false" autocomplete="off" value="${escape(draft)}" ${view.loading ? 'disabled' : ''} />
              <button type="button" class="admin-button" data-action="confirm-web3" ${view.loading ? 'disabled' : ''}>${enabled ? 'Update' : 'Confirm'}</button>
            </div>
            ${status ? `<p class="admin-store-status" data-web3-status>${escape(status)}</p>` : '<p class="admin-store-status" data-web3-status></p>'}`
          : ''
      }
      <div class="admin-store-settings">
        <div class="admin-store-settings-head">
          <button type="button" class="store-settings-save" data-action="save-settings">Save</button>
        </div>
        <div data-store-settings></div>
      </div>
      ${reviewPanel}
    </div>
  `;
};
