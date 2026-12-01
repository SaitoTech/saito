// The HTML table remains usable during module loading and when WebGL is unavailable.
const region = document.querySelector('.visual');
const stage = region?.querySelector('.stage');
const tools = region?.querySelector('.graph-tools');
const caption = region?.querySelector('.selection');

async function mount() {
  const model = JSON.parse(document.getElementById('scan-graph').textContent);
  const THREE = await import('./three.module.min.js');
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 200);
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'low-power'
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  stage.hidden = false;
  tools.hidden = false;
  stage.append(renderer.domElement);
  const signal = new AbortController();
  const opts = { signal: signal.signal };
  const geometries = {
    block: new THREE.BoxGeometry(0.78, 0.78, 0.78),
    fork: new THREE.OctahedronGeometry(0.59),
    slip: new THREE.CylinderGeometry(0.42, 0.42, 0.3, 16),
    transaction: new THREE.OctahedronGeometry(0.65)
  };
  const colors = {
    'longest chain': 0x33ac99,
    fork: 0xedaa48,
    unknown: 0x919ba9,
    transaction: 0xe75d42,
    nft: 0x935acc,
    input: 0x5e9dd7,
    output: 0x34ae95
  };
  const materials = Object.fromEntries(
    Object.entries(colors).map(([k, color]) => [
      k,
      new THREE.MeshStandardMaterial({ color, roughness: 0.72 })
    ])
  );
  scene.add(new THREE.AmbientLight(0xffffff, 1.9));
  const light = new THREE.DirectionalLight(0xffffff, 2.4);
  light.position.set(-3, 8, 12);
  scene.add(light);
  const meshes = [],
    labels = [],
    positions = new Map();
  for (const node of model.nodes) {
    const shape =
      node.kind === 'transaction'
        ? geometries.transaction
        : node.kind === 'input' || node.kind === 'output' || node.kind === 'nft'
          ? geometries.slip
          : node.kind === 'fork'
            ? geometries.fork
            : geometries.block;
    const mesh = new THREE.Mesh(shape, materials[node.kind] || materials.unknown);
    mesh.rotation.set(0.4, 0.48, 0.05);
    mesh.position.set(node.column * 3.2, -node.lane * 1.65, 0);
    mesh.userData.node = node;
    scene.add(mesh);
    meshes.push(mesh);
    positions.set(node.id, mesh.position);
    const label = document.createElement('span');
    label.className = 'node-label';
    label.textContent = node.label;
    label.setAttribute('aria-hidden', 'true');
    stage.append(label);
    labels.push(label);
  }
  const edgeMaterials = [
    new THREE.LineBasicMaterial({ color: 0x7a899a }),
    new THREE.LineDashedMaterial({ color: 0xda8857, dashSize: 0.23, gapSize: 0.12 })
  ];
  const lines = [];
  for (const edge of model.edges) {
    const start = positions.get(edge.from),
      end = positions.get(edge.to);
    if (!start || !end) continue;
    const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
    const line = new THREE.Line(geometry, edgeMaterials[Number(!!edge.dashed)]);
    line.computeLineDistances();
    scene.add(line);
    lines.push(geometry);
  }

  const bounds = new THREE.Box3().setFromPoints([...positions.values()]);
  const center = bounds.getCenter(new THREE.Vector3()),
    size = bounds.getSize(new THREE.Vector3());
  const target = new THREE.Vector2(center.x, center.y);
  let span = 9,
    selected = null;
  function draw() {
    const width = Math.max(1, stage.clientWidth),
      height = Math.max(1, stage.clientHeight);
    renderer.setSize(width, height, false);
    camera.left = (-span * width) / height / 2;
    camera.right = -camera.left;
    camera.top = span / 2;
    camera.bottom = -camera.top;
    camera.position.set(target.x, target.y, 30);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const projected = new THREE.Vector3();
    let placed = 0;
    const occupied = new Set();
    meshes.forEach((mesh, i) => {
      projected.copy(mesh.position).project(camera);
      const x = ((projected.x + 1) * width) / 2,
        y = ((1 - projected.y) * height) / 2 + 10;
      const cell = Math.floor(x / 66) + ',' + Math.floor(y / 20);
      const visible =
        placed < 60 && !occupied.has(cell) && x > 25 && x < width - 25 && y > 0 && y < height - 20;
      labels[i].hidden = !visible;
      if (visible) {
        occupied.add(cell);
        placed++;
        labels[i].style.left = x + 'px';
        labels[i].style.top = y + 'px';
      }
    });
  }
  function fit() {
    target.set(center.x, center.y);
    span = Math.max(
      5,
      size.y + 2,
      ((size.x + 3) * stage.clientHeight) / Math.max(1, stage.clientWidth)
    );
    draw();
  }
  function zoom(factor) {
    span = Math.max(2, Math.min(2000, span * factor));
    draw();
  }
  function select(mesh) {
    if (selected) selected.scale.setScalar(1);
    selected = mesh;
    mesh.scale.setScalar(1.28);
    const node = mesh.userData.node;
    const focus = new URL(location.href);
    focus.hash = new URLSearchParams({ node: node.id }).toString();
    // Preserve the exact chain snapshot carried by the resource link.
    const pinned = new URL(node.href, location.href).searchParams.get('as_of_block_hash');
    if (pinned) focus.searchParams.set('as_of_block_hash', pinned);
    history.replaceState(history.state, '', focus);
    caption.replaceChildren(document.createTextNode(node.label + ' · ' + node.detail + ' '));
    for (const [href, title] of [
      [node.href, 'Inspect'],
      [node.expand, 'Follow flow'],
      [node.participant, 'Address history']
    ]) {
      if (!href) continue;
      const a = document.createElement('a');
      a.href = href;
      a.textContent = title;
      caption.append(a, document.createTextNode(' '));
    }
    for (const button of region.querySelectorAll('[data-pick]')) {
      button.setAttribute('aria-pressed', String(meshes[Number(button.dataset.pick)] === selected));
    }
    draw();
  }
  const ray = new THREE.Raycaster(),
    pointer = new THREE.Vector2();
  function hit(event) {
    const rect = stage.getBoundingClientRect();
    pointer.set(
      (2 * (event.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (event.clientY - rect.top)) / rect.height
    );
    ray.setFromCamera(pointer, camera);
    return ray.intersectObjects(meshes)[0]?.object;
  }
  let drag = null;
  stage.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      stage.setPointerCapture(event.pointerId);
      drag = { x: event.clientX, y: event.clientY, start: target.clone() };
    },
    opts
  );
  stage.addEventListener(
    'pointermove',
    (event) => {
      if (drag) {
        const scale = span / stage.clientHeight;
        target.set(
          drag.start.x - (event.clientX - drag.x) * scale,
          drag.start.y + (event.clientY - drag.y) * scale
        );
        draw();
      } else {
        const mesh = hit(event);
        stage.title = mesh ? mesh.userData.node.detail : '';
        stage.classList.toggle('pointing', Boolean(mesh));
      }
    },
    opts
  );
  stage.addEventListener(
    'pointerup',
    (event) => {
      if (drag && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) {
        const mesh = hit(event);
        if (mesh) select(mesh);
      }
      drag = null;
    },
    opts
  );
  stage.addEventListener(
    'pointercancel',
    () => {
      drag = null;
    },
    opts
  );
  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoom(Math.exp(Math.sign(event.deltaY) * 0.14));
    },
    { ...opts, passive: false }
  );
  stage.addEventListener(
    'keydown',
    (event) => {
      const delta = span / 9;
      switch (event.key) {
        case 'ArrowLeft':
          target.x -= delta;
          break;
        case 'ArrowRight':
          target.x += delta;
          break;
        case 'ArrowUp':
          target.y += delta;
          break;
        case 'ArrowDown':
          target.y -= delta;
          break;
        case '+':
        case '=':
          zoom(0.8);
          break;
        case '-':
          zoom(1.25);
          break;
        case 'Home':
          fit();
          break;
        default:
          return;
      }
      event.preventDefault();
      draw();
    },
    opts
  );
  region.addEventListener(
    'click',
    (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.dataset.pick != null) {
        const mesh = meshes[Number(btn.dataset.pick)];
        target.set(mesh.position.x, mesh.position.y);
        select(mesh);
      } else if (btn.dataset.view === 'fit') fit();
      else if (btn.dataset.view === 'in') zoom(0.8);
      else if (btn.dataset.view === 'out') zoom(1.25);
    },
    opts
  );
  const observer = new ResizeObserver(draw);
  observer.observe(stage);
  fit();
  caption.textContent = 'Select a node to inspect it. Drag to pan or use the arrow keys.';
  const focusId = new URLSearchParams(location.hash.slice(1)).get('node');
  const focusMesh = focusId && meshes.find((mesh) => mesh.userData.node.id === focusId);
  if (focusMesh) select(focusMesh);
  function dispose() {
    observer.disconnect();
    signal.abort();
    for (const resource of [
      ...Object.values(geometries),
      ...Object.values(materials),
      ...edgeMaterials,
      ...lines
    ])
      resource.dispose();
    renderer.dispose();
  }
  window.addEventListener(
    'pagehide',
    (event) => {
      if (!event.persisted) dispose();
    },
    opts
  );
  renderer.domElement.addEventListener(
    'webglcontextlost',
    () => {
      stage.hidden = true;
      tools.hidden = true;
      caption.textContent = 'Graphics unavailable. Use the node table below.';
      dispose();
    },
    opts
  );
}
if (stage)
  mount().catch(() => {
    stage.hidden = true;
    tools.hidden = true;
    caption.textContent = '3D view unavailable. Use the node table below.';
  });
