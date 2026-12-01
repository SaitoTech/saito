const { sankey, sankeyLeft, sankeyLinkHorizontal } = require('d3-sankey');
const { hash } = require('blake3');
const Identicon = require('identicon.js');
const { escape: e } = require('./links');
const { decimalSaito } = require('../units');

function compact(text) {
  return text.length > 23 ? text.slice(0, 12) + '…' + text.slice(-8) : text;
}

module.exports = function sankeyView(graph, names = {}) {
  if (!graph?.nodes.length) return '<p class="empty">No indexed flow available.</p>';
  if (!graph.edges.length) return '<p class="empty">No indexed streams for this transaction.</p>';

  // D3 mutates its inputs. Keep the evidence and exact integer amounts intact.
  // Use the same public-key bytes and foreground palette as Keychain.returnIdenticon.
  const colors = new Map();
  function keyColor(key) {
    if (!key) return 'var(--sub)';
    if (!colors.has(key)) {
      const icon = new Identicon(hash(Buffer.from(key)).toString('hex'), {
        saturation: 0.6,
        brightness: 0.4
      });
      colors.set(key, 'rgb(' + icon.foreground.map(Math.round).join(',') + ')');
    }
    return colors.get(key);
  }
  const nodes = graph.nodes.map((node) => {
    const isBlock = node.kind === 'transaction';
    const caption = /^Block [0-9]+$/.test(node.label) ? node.label : compact(node.label);
    return {
      ...node,
      caption,
      barWidth: isBlock ? Math.max(90, caption.length * 8 + 20) : 10,
      color: keyColor(isBlock ? node.sender : node.address)
    };
  });
  const hasValue = graph.edges.some((edge) => Number(edge.amount) > 0);
  const links = graph.edges.map((edge) => ({
    ...edge,
    source: edge.from,
    target: edge.to,
    value: hasValue ? Number(edge.amount) : 1
  }));
  const layout = sankey()
    .nodeId((node) => node.id)
    .nodeAlign(sankeyLeft)
    .nodeWidth(10);
  // Measure the actual layers first, including merges across expanded hops.
  layout.iterations(0)({ nodes, links });
  const counts = [];
  for (const node of nodes) counts[node.layer] = (counts[node.layer] || 0) + 1;
  const busiest = Math.max(...counts);
  const margin = Math.max(...nodes.map((node) => node.barWidth)) / 2 + 15;
  const width = Math.max(600, (counts.length - 1) * 300 + 2 * margin);
  const height = 80 + (busiest - 1) * 46 + (hasValue ? 92 : busiest * 4);
  layout
    .nodePadding(46)
    .extent([
      [margin, 40],
      [width - margin, height - 40]
    ])
    .iterations(6)({ nodes, links });

  // D3 uses a uniform width during layout. Attach each ribbon to its visible bar.
  for (const node of nodes) {
    const middle = (node.x0 + node.x1) / 2;
    node.x0 = middle - node.barWidth / 2;
    node.x1 = middle + node.barWidth / 2;
  }
  const gradients = [];
  const path = sankeyLinkHorizontal();
  const ribbons = [],
    labels = [];
  for (const link of links) {
    const incoming = link.target.kind === 'transaction';
    const slip = incoming ? link.source : link.target;
    const sender =
      (names && Object.hasOwn(names, link.sender) && names[link.sender]) ||
      link.sender ||
      'No indexed sender';
    const amount = decimalSaito(link.amount).replace(/\.?0+$/, '') || '0';
    const title = e(
      [sender, link.sender !== sender && link.sender, amount + ' SAITO', slip.detail]
        .filter(Boolean)
        .join(' · ')
    );
    const classes = ['stream', link.nonfinancial && 'nonfinancial', link.dashed && 'atr']
      .filter(Boolean)
      .join(' ');
    const thickness = link.nonfinancial ? 4 : hasValue && link.value ? link.width : 1;
    let stroke = link.source.color;
    if (!link.nonfinancial && stroke !== link.target.color) {
      const id = 'scan-stream-' + link.index;
      gradients.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${link.source.x1}" x2="${link.target.x0}" y1="0" y2="0">
        <stop offset="0" stop-color="${stroke}"/><stop offset="1" stop-color="${link.target.color}"/>
      </linearGradient>`);
      stroke = `url(#${id})`;
    }
    ribbons.push(
      `<path class="${classes}" d="${path(link)}" stroke="${stroke}" stroke-width="${thickness}"><title>${title}</title></path>`
    );

    const x = incoming ? slip.x1 + 7 : slip.x0 - 7;
    const y = incoming ? link.y0 : link.y1;
    const anchor = incoming ? 'start' : 'end';
    labels.push(
      `<a href="${e(slip.href)}"><title>${title}</title><text x="${x}" y="${y - 4}" text-anchor="${anchor}">${e(compact(sender))}<tspan class="amount" x="${x}" dy="16">${amount} SAITO</tspan></text></a>`
    );
  }
  const bars = nodes.map((node) => {
    const block = node.kind === 'transaction';
    const centerX = (node.x0 + node.x1) / 2;
    const centerY = (node.y0 + node.y1) / 2;
    const barHeight = Math.max(block ? 30 : 4, node.y1 - node.y0);
    const label =
      block || node.kind === 'empty'
        ? `<text class="node-label" x="${centerX}" y="${block ? centerY : node.y0 - 13}" text-anchor="middle" dominant-baseline="middle">${e(node.caption)}</text>`
        : '';
    return `<a class="${block ? 'block-bar' : 'slip-bar'}" href="${e(node.href)}"><title>${e(node.label + ' · ' + node.detail)}</title>
      <rect x="${node.x0}" y="${centerY - barHeight / 2}" width="${node.barWidth}" height="${barHeight}" rx="${block ? 5 : 1}" fill="${node.color}"/>${label}</a>`;
  });
  const omitted = graph.omitted_slips
    ? ` ${e(graph.omitted_slips)} additional slips are paginated.`
    : '';
  const notice = graph.truncated
    ? `<p class="notice">Showing ${nodes.length} graph nodes.${omitted} Open the transaction for all slips.</p>`
    : '';
  return `<div class="sankey-scroll" tabindex="0" aria-label="Transaction flow diagram">
    <svg class="sankey" role="group" aria-label="Inputs to transaction to outputs" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>${gradients.join('')}</defs>${ribbons.join('')}${bars.join('')}${labels.join('')}
    </svg></div>${notice}`;
};
