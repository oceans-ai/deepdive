/**
 * <dd-model-viewer>: deepdive's 3D viewer as a web component.
 *
 * Loads OGC 3D Tiles (1.0 b3dm/pnts/i3dm and 1.1 glTF content) with level-of-detail streaming, or a single
 * glTF/GLB for small models. Only tiles in view, at the detail the zoom needs, are downloaded; a memory budget
 * caps what is kept, and hidden tiles are freed. Built separately from the app (current three.js) and embedded.
 *
 * Attributes / properties
 *   src        URL of a tileset.json, a .glb/.gltf, or a tile server path
 *   format     'auto' (default: from the URL), '3dtiles' or 'glb'
 *   token      bearer token sent with every request (tile servers that check access)
 *   quality    'low' | 'medium' (default) | 'high'  (screen-space error target)
 *   budget-mb  memory budget for tiles in MB (default 512)
 *   up         the model's up axis when it isn't georeferenced: '+y', '-y', '+z', '-z', '+x' or '-x' (3D Tiles are +z)
 *   level      'x,y,z': which way is truly up, in the tileset's own frame (a photogrammetry model without GPS, levelled from
 *              the turbine fitted to it): turned so that way is up, the ground level, overriding `up`; its Up control off
 *   view       where the first view looks from: a direction 'x,y,z' in the model's own coordinates (e.g. towards the
 *              cameras that photographed a structure, so it opens facing it); a little above it. Default: a corner.
 *   editable   show the Up control so someone can fix a model's orientation (emits up-change)
 *   placing    'point' | 'area' | '' (place a tag: click the surface; for an area click corners, double-click to finish)
 *   markers    property: [{ id, name, position: [x,y,z], colour?, polygon?: [[x,y,z], ...] }]
 *
 * Events (CustomEvent detail)
 *   model-loaded   { format, bounds: { center, radius } }
 *   model-error    { message }
 *   model-place    { point: [x,y,z], normal: [x,y,z] }                  (placing = 'point')
 *   model-area     { points: [[x,y,z], ...], centroid: [x,y,z] }        (placing = 'area')
 *   marker-select  { id }
 *   up-change      { up }                                                (the Up control was changed; save it)
 *
 * Methods: fit(), home(), flyTo(markerId), screenshot(), getStats(),
 *          setGhost({ positions: Float32Array, indices: Uint32Array, colour? } | null): another model drawn see-through
 *          over this one, in its frame (a turbine model fitted to a photogrammetry model); setGhostVisible(on)
 *
 * Positions are in the model's own frame (the tileset or glTF root), so they stay valid across reloads.
 */
import {
  ACESFilmicToneMapping, AmbientLight, Box3, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute,
  EdgesGeometry, Euler, Group, HemisphereLight, Line, LineBasicMaterial, LineLoop, LineSegments, Mesh, MeshBasicMaterial, PerspectiveCamera, Plane, Raycaster,
  Quaternion, Scene, Sphere, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { TilesRenderer } from '3d-tiles-renderer';
import { GLTFExtensionsPlugin, ReorientationPlugin, UnloadTilesPlugin } from '3d-tiles-renderer/plugins';

const QUALITY = { low: 24, medium: 12, high: 4 };
const ICONS = {
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  home: '<path d="M3 11l9-7 9 7M5 10v10h14V10"/>',
  measure: '<path d="M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2"/>',
  section: '<path d="M3 12h18M6 8l6-5 6 5M6 16l6 5 6-5"/>',
  xray: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16"/>',
  wire: '<path d="M4 4l16 16M4 20L20 4M4 12h16M12 4v16"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  shot: '<path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="4"/>',
};

// On the page's tokens (CSS variables reach into the shadow root), with the light look as fallback when used elsewhere.
const css = `
  :host { display: block; position: relative; min-height: 320px; background: var(--dd-viewer, #D7D8DE); overflow: hidden;
    font-family: var(--dd-font, system-ui, sans-serif); --c-panel: var(--dd-surface, #FAFAFB); --c-line: var(--dd-line, #CFCFD6);
    --c-ink: var(--dd-ink, #18181D); --c-ink-2: var(--dd-ink-2, #55555F); --c-hover: var(--dd-raised, #E2E2E6);
    --c-primary: var(--dd-primary, #4F20F9); --c-on-primary: var(--dd-on-primary, #FFFFFF); --c-r: var(--dd-radius, 4px); }
  canvas { display: block; width: 100%; height: 100%; outline: none; }
  .toolbar { position: absolute; top: 10px; left: 10px; display: flex; gap: 2px; background: var(--c-panel);
    border: 1px solid var(--c-line); border-radius: var(--c-r); padding: 3px; box-shadow: var(--dd-shadow, 0 1px 4px rgba(0,0,0,0.08)); z-index: 3; flex-wrap: wrap; max-width: calc(100% - 20px); }
  .toolbar button { width: 34px; height: 34px; border: 0; border-radius: var(--dd-radius-sm, 3px); background: none; cursor: pointer; display: flex; align-items: center; justify-content: center; color: var(--c-ink-2); }
  .toolbar button:hover { background: var(--c-hover); color: var(--c-ink); }
  .toolbar button.on { background: var(--c-primary); color: var(--c-on-primary); }
  .toolbar button:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 1px; }
  .toolbar svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .toolbar select { border: 0; background: none; font: inherit; font-size: 12px; color: var(--c-ink); padding: 0 4px; cursor: pointer; }
  .toolbar select option { background: var(--c-panel); color: var(--c-ink); }
  .sep { width: 1px; background: var(--c-line); margin: 4px 2px; }
  .panel { position: absolute; left: 10px; bottom: 10px; background: var(--c-panel); border: 1px solid var(--c-line); border-radius: var(--c-r);
    padding: 8px 10px; font-size: 12px; color: var(--c-ink); z-index: 3; min-width: 200px; }
  .panel b { font-family: var(--dd-font-mono, ui-monospace, monospace); font-weight: 500; font-variant-numeric: tabular-nums; }
  .panel div { display: flex; justify-content: space-between; gap: 16px; }
  .section { position: absolute; right: 10px; top: 60px; bottom: 60px; display: flex; flex-direction: column; align-items: center; gap: 6px; color: var(--c-ink);
    background: var(--c-panel); border: 1px solid var(--c-line); border-radius: var(--c-r); padding: 8px 4px; z-index: 3; font-size: 11px; }
  .section input { writing-mode: vertical-lr; direction: rtl; flex: 1; accent-color: var(--c-primary); }
  .hint { position: absolute; top: 58px; left: 50%; transform: translateX(-50%); background: #2A2B37; color: #E8E8EC; padding: 6px 12px; border-radius: var(--c-r);
    font-size: 12px; z-index: 3; pointer-events: none; white-space: nowrap; }
  .labels { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
  .marker { position: absolute; transform: translate(-7px, -7px); display: flex; align-items: center; gap: 6px; pointer-events: auto; cursor: pointer; }
  .marker i { width: 14px; height: 14px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,0.35); }
  .marker span { background: var(--c-panel); padding: 1px 6px; border-radius: 3px; font-size: 11px; font-weight: 600; color: var(--c-ink); white-space: nowrap; }
  .marker span:empty { display: none; }
  .marker.selected i { box-shadow: 0 0 0 3px var(--c-primary); }
  .measure-label { position: absolute; transform: translate(-50%, -130%); background: #2A2B37; color: #E8E8EC; padding: 2px 8px; border-radius: 3px; font-size: 12px;
    font-family: var(--dd-font-mono, ui-monospace, monospace); }
  .progress { position: absolute; top: 0; left: 0; height: 3px; background: var(--c-primary); z-index: 4; transition: width 0.2s, opacity 0.4s; }
  .message { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--c-ink-2); font-size: 14px; z-index: 1; }
`;

class DDModelViewer extends HTMLElement {
  static get observedAttributes() { return ['src', 'format', 'token', 'quality', 'budget-mb', 'placing', 'up', 'editable', 'view', 'level']; }

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>${css}</style>
      <div class="progress" style="width:0"></div>
      <div class="message">Choose a model to view</div>
      <div class="toolbar" role="toolbar" aria-label="3D view">
        ${this.btn('fit', 'Fit to view')}${this.btn('home', 'Home view')}<span class="sep"></span>
        ${this.btn('measure', 'Measure distance')}${this.btn('section', 'Section plane')}${this.btn('xray', 'X-ray')}${this.btn('wire', 'Wireframe')}
        <span class="sep"></span>
        <select aria-label="Detail" data-role="quality"><option value="low">Fast</option><option value="medium" selected>Balanced</option><option value="high">Detailed</option></select>
        <select aria-label="Up axis" data-role="up" title="Which way is up" hidden>
          <option value="+z">Up: Z</option><option value="+y">Up: Y</option><option value="-z">Up: −Z</option><option value="-y">Up: −Y</option><option value="+x">Up: X</option><option value="-x">Up: −X</option></select>
        <span class="sep"></span>${this.btn('stats', 'Loading statistics')}${this.btn('shot', 'Screenshot')}
      </div>
      <div class="labels"></div>`;
    this.$ = sel => this.root.querySelector(sel);
    this.markers = [];
    this.selectedId = null;
    this.state = { measure: false, section: false, xray: false, wire: false, stats: false };
    this.measurePoints = [];
    this.areaPoints = [];
    this.bytesDownloaded = 0;
    this.needsRender = true;
  }

  btn(key, label) { return `<button type="button" data-k="${key}" title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24">${ICONS[key]}</svg></button>`; }

  /** The page's viewer background (the --dd-viewer token, which follows light and dark), or the light one. */
  backdrop() { return getComputedStyle(this).getPropertyValue('--dd-viewer').trim() || '#D7D8DE'; }

  connectedCallback() {
    this.init();
    if (this.getAttribute('src')) { this.load(); }
  }

  disconnectedCallback() {
    window.removeEventListener('dd-theme', this.onTheme);
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.unload();
    this.renderer?.dispose();
  }

  attributeChangedCallback(name, before, after) {
    if (!this.renderer || before === after) { return; }
    if (name === 'editable' || name === 'level') { this.showUpControl(); }
    if (name === 'level' && this.tiles?.root) {
      if (after) { this.applyLevel(); this.fit(true); } else { this.load(); }
    }
    if (name === 'up') { this.$('select[data-role=up]').value = after || '+z'; }
    if (name === 'src' || name === 'format' || name === 'up') { this.load(); }
    if (name === 'token' && this.tiles) {      // a refreshed sign-in token: keep streaming without reloading
      this.tiles.fetchOptions = { ...this.tiles.fetchOptions, headers: after ? { Authorization: `Bearer ${after}` } : {} };
    } else if (name === 'token' && after && !before && !this.model && this.getAttribute('src')) {
      this.load();                             // a single model asked for before the token was there
    }
    if (name === 'quality') { this.applyQuality(); }
    if (name === 'budget-mb') { this.applyBudget(); }
    if (name === 'placing') { this.areaPoints = []; this.updateDraft(); this.updateHint(); }
    if (name === 'view' && this.content) { this.fit(true); }
  }

  /** Another model drawn see-through over this one, in its frame: kept across reloads, never picked or restyled. */
  setGhost(g) {
    if (this.ghost) {
      this.ghost.parent?.remove(this.ghost);
      this.ghost.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
      this.ghost = null;
    }
    if (g?.positions?.length && g?.indices?.length) {
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute(g.positions, 3));
      geo.setIndex([...g.indices]);
      const colour = g.colour || '#4F20F9';
      const fill = new Mesh(geo, new MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.22, depthWrite: false, side: DoubleSide }));
      // its outline over everything: seen even where the built model is a blob around it
      const edges = new LineSegments(new EdgesGeometry(geo, 30), new LineBasicMaterial({ color: colour, transparent: true, opacity: 0.85, depthTest: false }));
      fill.renderOrder = 7; edges.renderOrder = 8;
      const group = new Group();
      group.add(fill, edges);
      group.traverse(o => { o.userData.ghost = true; o.raycast = () => {}; });
      group.visible = g.visible !== false;
      this.ghost = group;
      this.content?.add(group);
    }
    this.needsRender = true;
  }

  /** The Up control: for those who may change it, unless the model is levelled (level). */
  showUpControl() { const u = this.$('select[data-role=up]'); if (u) { u.hidden = !this.hasAttribute('editable') || !!this.levelUp(); } }

  /** The level attribute: the true up direction in the tileset's frame, or null. */
  levelUp() {
    const v = (this.getAttribute('level') || '').split(',').map(Number);
    return v.length === 3 && v.every(Number.isFinite) && v.some(Boolean) ? new Vector3(...v).normalize() : null;
  }

  /** A levelled model: its tiles' group turned so the true up is the scene's up (+Y), centred as the
   *  ReorientationPlugin centres it (it ran first, from the up axis). */
  applyLevel() {
    const u = this.levelUp();
    if (!u || !this.tiles?.root) { return; }
    const group = this.tiles.group, sphere = new Sphere();
    group.quaternion.copy(new Quaternion().setFromUnitVectors(u, new Vector3(0, 1, 0)));
    if (this.tiles.getBoundingSphere(sphere)) { group.position.copy(sphere.center).applyQuaternion(group.quaternion).multiplyScalar(-1); }
    group.updateMatrixWorld(true);
    this.needsRender = true;
  }

  /** The tiles' group passes its transform on to its children only when it changes (3d-tiles-renderer TilesGroup):
   *  the ghost, added whenever its data arrives (often after the tileset was turned upright and centred), would keep
   *  the frame it was added in. Its placement taken from the group before each frame. */
  placeGhost() { if (this.ghost?.parent) { this.ghost.updateMatrixWorld(true); } }

  setGhostVisible(on) { if (this.ghost) { this.ghost.visible = !!on; this.needsRender = true; } }

  /** Tag markers in model coordinates. */
  setMarkers(markers, selectedId = null) {
    this.markers = markers || [];
    this.selectedId = selectedId;
    this.buildMarkers();
    this.needsRender = true;
  }

  init() {
    const canvasHost = this.root;
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.localClippingEnabled = true;
    canvasHost.appendChild(this.renderer.domElement);
    this.renderer.domElement.tabIndex = 0;

    this.scene = new Scene();
    this.scene.background = new Color(this.backdrop());
    this.onTheme = () => { this.scene.background = new Color(this.backdrop()); this.needsRender = true; };
    window.addEventListener('dd-theme', this.onTheme);
    this.scene.add(new HemisphereLight(0xffffff, 0x8899aa, 1.6), new AmbientLight(0xffffff, 0.4));
    const sun = new DirectionalLight(0xffffff, 1.4); sun.position.set(1, 2, 1.5); this.scene.add(sun);
    this.camera = new PerspectiveCamera(50, 1, 0.1, 1e7);
    this.camera.position.set(30, 20, 30);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.zoomToCursor = true;          // zoom toward what you point at
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => { this.needsRender = true; this.viewMoved = true; });
    this.overlay = new Group(); this.scene.add(this.overlay);
    this.raycaster = new Raycaster();
    this.raycaster.firstHitOnly = true;
    this.sectionPlane = new Plane(new Vector3(0, -1, 0), 0);

    const resize = () => {
      const w = this.clientWidth || 600, h = this.clientHeight || 400;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
      this.tiles?.setResolutionFromRenderer(this.camera, this.renderer);
      this.needsRender = true;
    };
    this.resizeObserver = new ResizeObserver(resize); this.resizeObserver.observe(this); resize();

    this.root.querySelector('.toolbar').addEventListener('click', e => {
      const k = e.target.closest('button')?.dataset.k;
      if (!k) { return; }
      if (k === 'fit') { this.fit(); } else if (k === 'home') { this.home(); } else if (k === 'shot') { this.downloadScreenshot(); }
      else { this.toggle(k); }
    });
    this.$('select[data-role=quality]').addEventListener('change', e => this.setAttribute('quality', e.target.value));
    const upSelect = this.$('select[data-role=up]');
    this.showUpControl();
    upSelect.value = this.getAttribute('up') || '+z';
    upSelect.addEventListener('change', e => { this.setAttribute('up', e.target.value); this.emit('up-change', { up: e.target.value }); });

    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { return; }   // a drag, not a click
      this.onClick(e);
    });
    el.addEventListener('dblclick', e => this.onDoubleClick(e));
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { this.areaPoints = []; this.measurePoints = []; this.updateDraft(); this.clearMeasure(); }
      if (e.key === 'Enter' && this.placing === 'area') { this.finishArea(); }
    });

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      if (this.tiles && !this.fitPending) {   // not before the first fit, or it queues tiles for the default camera
        this.camera.updateMatrixWorld();
        this.tiles.update();
      }
      if (this.viewMoved) { this.viewMoved = false; this.announceView(); }
      if (this.needsRender) {
        this.needsRender = false;
        this.placeGhost();
        this.renderer.render(this.scene, this.camera);
        this.positionLabels();
        if (this.state.stats) { this.showStats(); }
      }
    };
    loop();
  }

  get placing() { return this.getAttribute('placing') || ''; }

  // ---------- loading ----------

  unload() {
    this.ghost?.parent?.remove(this.ghost);            // kept for the next model's load
    if (this.tiles) { this.scene.remove(this.tiles.group); this.tiles.dispose(); this.tiles = null; }
    if (this.model) {
      this.scene.remove(this.model);
      this.model.traverse(o => { o.geometry?.dispose(); [].concat(o.material || []).forEach(m => { Object.values(m).forEach(v => v?.isTexture && v.dispose()); m.dispose(); }); });
      this.model = null;
    }
    this.content = null;
  }

  formatOf(src) {
    const f = this.getAttribute('format');
    if (f && f !== 'auto') { return f; }
    return /\.(glb|gltf)(\?|$)/i.test(src) ? 'glb' : '3dtiles';
  }

  gltfExtras() {
    const base = new URL('./decoders/', import.meta.url).href;
    if (!this.draco) {
      this.draco = new DRACOLoader().setDecoderPath(`${base}draco/`);
      this.ktx2 = new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(this.renderer);
    }
    return { dracoLoader: this.draco, ktxLoader: this.ktx2, meshoptDecoder: MeshoptDecoder };
  }

  load() {
    const src = this.getAttribute('src');
    this.unload();
    this.bytesDownloaded = 0;
    this.loadStarted = performance.now();
    this.firstRenderMs = null;
    this.setMessage(src ? 'Loading…' : 'Choose a model to view');
    if (!src) { return; }
    const token = this.getAttribute('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const format = this.formatOf(src);
    this.format = format;
    if (format === 'glb') { this.loadGlb(src, headers); } else { this.loadTiles(src, headers); }
  }

  loadTiles(src, headers) {
    const tiles = new TilesRenderer(src);
    tiles.fetchOptions = { headers, mode: 'cors' };
    tiles.registerPlugin(new GLTFExtensionsPlugin({ ...this.gltfExtras(), rtc: true }));
    // georeferenced tilesets are brought to the origin with up = +Y; local ones are turned so their up axis is up
    tiles.registerPlugin(new ReorientationPlugin({ recenter: true, up: this.getAttribute('up') || '+z' }));
    tiles.registerPlugin(new UnloadTilesPlugin());                       // free GPU memory of tiles that leave the view
    // areas coming into view show their coarser parent tiles while the detail loads, rather than nothing,
    // and coarse tiles load before fine ones
    tiles.loadAncestors = true;
    tiles.setCamera(this.camera);
    tiles.setResolutionFromRenderer(this.camera, this.renderer);
    // count downloaded bytes (for the statistics panel and benchmarks)
    tiles.addEventListener('tile-download-start', () => { this.needsRender = true; });
    tiles.addEventListener('load-model', ({ scene }) => {
      scene.traverse(o => { if (o.material) { this.styleMaterial(o.material); } });
      if (this.firstRenderMs === null) { this.firstRenderMs = performance.now() - this.loadStarted; }
      this.needsRender = true;
    });
    tiles.addEventListener('tiles-load-end', () => { this.setProgress(1); this.needsRender = true; });
    tiles.addEventListener('needs-update', () => { this.needsRender = true; });
    tiles.addEventListener('load-error', e => this.emit('model-error', { message: String(e.error?.message || e.error) }));
    let fitted = false;
    tiles.addEventListener('load-root-tileset', () => {
      this.setMessage('');
      if (!fitted) { this.fitPending = true; }
      this.applyLevel();
      requestAnimationFrame(() => {
        if (!fitted) { fitted = true; this.fit(true); this.fitPending = false; }
        this.emit('model-loaded', { format: '3dtiles', bounds: this.boundsInfo() });
      });
    });
    this.tiles = tiles;
    this.content = tiles.group;
    if (this.ghost) { this.content.add(this.ghost); }
    this.applyQuality();
    this.applyBudget();
    this.scene.add(tiles.group);
    this.watchBytes();
  }

  loadGlb(src, headers) {
    const loader = new GLTFLoader().setRequestHeader(headers);
    const ex = this.gltfExtras();
    loader.setDRACOLoader(ex.dracoLoader).setKTX2Loader(ex.ktxLoader).setMeshoptDecoder(ex.meshoptDecoder);
    this.watchBytes();
    loader.load(src, gltf => {
      this.model = gltf.scene;
      // glTF is Y-up; turn the model when it was exported with another axis up
      const turn = { '+z': [-Math.PI / 2, 0, 0], '-z': [Math.PI / 2, 0, 0], '-y': [Math.PI, 0, 0], '+x': [0, 0, Math.PI / 2], '-x': [0, 0, -Math.PI / 2] }[this.getAttribute('up')];
      if (turn) { this.model.rotation.set(...turn); }
      this.model.traverse(o => { if (o.material) { this.styleMaterial(o.material); } });
      this.scene.add(this.model);
      this.content = this.model;
      if (this.ghost) { this.content.add(this.ghost); }
      this.firstRenderMs = performance.now() - this.loadStarted;
      this.setMessage(''); this.setProgress(1);
      this.fit(true);
      this.emit('model-loaded', { format: 'glb', bounds: this.boundsInfo() });
    }, p => { if (p.total) { this.setProgress(p.loaded / p.total); } },
    err => { this.setMessage('This model could not be loaded'); this.emit('model-error', { message: String(err?.message || err) }); });
  }

  /** Bytes downloaded, from the browser's resource timing (works for tiles and GLB). */
  watchBytes() {
    if (this.perfObserver) { this.perfObserver.disconnect(); }
    this.perfObserver = new PerformanceObserver(list => {
      list.getEntries().forEach(e => { this.bytesDownloaded += e.transferSize || e.encodedBodySize || 0; });
    });
    try { this.perfObserver.observe({ type: 'resource', buffered: false }); } catch (e) { /* unsupported */ }
  }

  applyQuality() {
    if (this.tiles) { this.tiles.errorTarget = QUALITY[this.getAttribute('quality') || 'medium'] || 12; this.needsRender = true; }
  }

  applyBudget() {
    if (!this.tiles) { return; }
    const mb = Number(this.getAttribute('budget-mb')) || 512;
    this.tiles.lruCache.maxBytesSize = mb * 1024 * 1024;
    this.tiles.lruCache.minBytesSize = mb * 0.6 * 1024 * 1024;
  }

  styleMaterial(m) {
    [].concat(m).forEach(mat => {
      mat.side = DoubleSide;
      mat.clippingPlanes = this.state.section ? [this.sectionPlane] : [];
      mat.wireframe = this.state.wire;
      mat.transparent = this.state.xray; mat.opacity = this.state.xray ? 0.35 : 1; mat.depthWrite = !this.state.xray;
      mat.needsUpdate = true;
    });
  }

  restyle() {
    this.content?.traverse(o => { if (o.material && !o.userData.ghost) { this.styleMaterial(o.material); } });
    this.needsRender = true;
  }

  // ---------- view ----------

  bounds() {
    const sphere = new Sphere();
    if (this.tiles) {
      if (!this.tiles.getBoundingSphere(sphere)) { return null; }
      sphere.applyMatrix4(this.tiles.group.matrixWorld);
    } else if (this.model) {
      new Box3().setFromObject(this.model).getBoundingSphere(sphere);
    } else { return null; }
    return sphere;
  }

  boundsInfo() {
    const s = this.bounds();
    return s ? { center: s.center.toArray(), radius: s.radius } : null;
  }

  fit(saveAsHome = false) {
    const s = this.bounds();
    if (!s) { return; }
    const dist = s.radius / Math.sin((this.camera.fov * Math.PI / 180) / 2) * 1.1;
    const dir = this.viewDirection() || new Vector3(1, 0.6, 1).normalize();
    this.camera.position.copy(s.center).addScaledVector(dir, dist);
    this.camera.near = Math.max(dist / 10000, 0.01); this.camera.far = dist * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(s.center);
    this.controls.update();
    this.sectionRange = { min: s.center.y - s.radius, max: s.center.y + s.radius };
    if (saveAsHome) { this.homeView = { pos: this.camera.position.clone(), target: s.center.clone() }; }
    this.needsRender = true;
  }

  /** The 'view' attribute (a direction in the tileset's frame) as a direction in the scene: turned as the level, or
   *  else the up axis, turns the tiles; only its heading kept (the photos are mostly taken from above a structure's
   *  middle, which would open it from overhead), seen a little from above as the default view; null without one or
   *  when the photos surround it (no heading). */
  viewDirection() {
    const v = (this.getAttribute('view') || '').split(',').map(Number);
    if (v.length !== 3 || v.some(n => !Number.isFinite(n)) || !v.some(Boolean)) { return null; }
    const d = new Vector3(...v).normalize();
    const u = this.levelUp();
    if (u) { d.applyQuaternion(new Quaternion().setFromUnitVectors(u, new Vector3(0, 1, 0))); }
    else {
      const turn = { '+z': [-Math.PI / 2, 0, 0], '-z': [Math.PI / 2, 0, 0], '-y': [Math.PI, 0, 0], '+x': [0, 0, Math.PI / 2], '-x': [0, 0, -Math.PI / 2] }[this.getAttribute('up') || '+z'];
      if (turn) { d.applyEuler(new Euler(...turn)); }
    }
    d.y = 0;
    if (d.length() < 0.15) { return null; }
    d.normalize();
    d.y = 0.6 / Math.SQRT2;            // the default view's elevation (1, 0.6, 1)
    return d.normalize();
  }

  home() {
    if (!this.homeView) { this.fit(true); return; }
    this.animateTo(this.homeView.pos, this.homeView.target);
  }

  animateTo(pos, target, ms = 600) {
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone(), start = performance.now();
    const step = now => {
      const k = Math.min(1, (now - start) / ms), e = k * k * (3 - 2 * k);
      this.camera.position.lerpVectors(p0, pos, e);
      this.controls.target.lerpVectors(t0, target, e);
      this.controls.update(); this.needsRender = true;
      if (k < 1) { requestAnimationFrame(step); }
    };
    requestAnimationFrame(step);
  }

  /** Where the camera is and looks, in the model's own frame (to show two models of the same place the same way). */
  getView() {
    if (!this.content) { return null; }
    const own = v => (this.content.worldToLocal(v.clone())).toArray();
    return { position: own(this.camera.position), target: own(this.controls.target) };
  }

  /** Look from and at the given points of the model's frame (from another viewer's getView); not announced back. */
  setView(v) {
    if (!v || !this.content) { return; }
    this.camera.position.copy(this.toScene(v.position));
    this.controls.target.copy(this.toScene(v.target));
    this.applied = this.getView();
    this.controls.update();
    this.viewMoved = false;
    this.needsRender = true;
  }

  /** 'view-change' after the person moves the camera (once a frame), not when following another viewer. */
  announceView() {
    const v = this.getView();
    if (!v) { return; }
    const near = (a, b) => a && b && a.every((n, i) => Math.abs(n - b[i]) <= 1e-6 * Math.max(1, Math.abs(n)));
    if (this.applied && near(v.position, this.applied.position) && near(v.target, this.applied.target)) { return; }
    this.applied = null;
    this.emit('view-change', v);
  }

  /** Model frame <-> scene: positions are stored in the model's own frame. */
  toModel(v) { return (this.content ? this.content.worldToLocal(v.clone()) : v.clone()).toArray().map(n => Math.round(n * 1000) / 1000); }
  toScene(a) { const v = new Vector3().fromArray(a); return this.content ? this.content.localToWorld(v) : v; }

  flyTo(id) {
    const m = this.markers.find(x => x.id === id);
    if (!m || !this.content) { return; }
    const p = this.toScene(m.position);
    const s = this.bounds();
    const offset = this.camera.position.clone().sub(this.controls.target).normalize().multiplyScalar((s?.radius || 10) * 0.25);
    this.selectedId = id; this.buildMarkers();
    this.animateTo(p.clone().add(offset), p);
  }

  pick(e) {
    if (!this.content) { return null; }
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.content, true)
      .filter(h => !this.state.section || this.sectionPlane.distanceToPoint(h.point) >= 0);
    return hits[0] || null;
  }

  onDoubleClick(e) {
    if (this.placing === 'area') { this.finishArea(); return; }
    const hit = this.pick(e);
    if (!hit) { return; }
    const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(0.5);
    this.animateTo(hit.point.clone().add(offset), hit.point.clone());
  }

  onClick(e) {
    const hit = this.pick(e);
    if (!hit) { return; }
    if (this.placing === 'point') {
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new Vector3(0, 1, 0);
      this.emit('model-place', { point: this.toModel(hit.point), normal: n.toArray() });
      return;
    }
    if (this.placing === 'area') {
      this.areaPoints.push(hit.point.clone());
      this.updateDraft();
      return;
    }
    if (this.state.measure) {
      this.measurePoints.push(hit.point.clone());
      if (this.measurePoints.length > 2) { this.measurePoints = [hit.point.clone()]; }
      this.drawMeasure();
    }
  }

  finishArea() {
    if (this.areaPoints.length < 3) { return; }
    const c = this.areaPoints.reduce((a, p) => a.add(p), new Vector3()).divideScalar(this.areaPoints.length);
    this.emit('model-area', { points: this.areaPoints.map(p => this.toModel(p)), centroid: this.toModel(c) });
    this.areaPoints = [];
    this.updateDraft();
  }

  updateDraft() {
    if (this.draftLine) { this.overlay.remove(this.draftLine); this.draftLine.geometry.dispose(); this.draftLine = null; }
    if (this.areaPoints.length > 1) {
      const g = new BufferGeometry().setFromPoints(this.areaPoints);
      this.draftLine = new Line(g, new LineBasicMaterial({ color: 0x8C5FF6, depthTest: false }));
      this.draftLine.renderOrder = 10;
      this.overlay.add(this.draftLine);
    }
    this.needsRender = true;
  }

  drawMeasure() {
    this.clearMeasure(false);
    if (this.measurePoints.length === 2) {
      const [a, b] = this.measurePoints;
      const g = new BufferGeometry().setFromPoints([a, b]);
      this.measureLine = new Line(g, new LineBasicMaterial({ color: 0x222222, depthTest: false }));
      this.measureLine.renderOrder = 10;
      this.overlay.add(this.measureLine);
      this.measureLabel = document.createElement('div');
      this.measureLabel.className = 'measure-label';
      // model units are metres in the formats we accept (glTF and 3D Tiles both specify metres)
      this.measureLabel.textContent = `${a.distanceTo(b).toFixed(2)} m`;
      this.measureMid = a.clone().add(b).multiplyScalar(0.5);
      this.$('.labels').appendChild(this.measureLabel);
    }
    this.needsRender = true;
  }

  clearMeasure(all = true) {
    if (this.measureLine) { this.overlay.remove(this.measureLine); this.measureLine.geometry.dispose(); this.measureLine = null; }
    this.measureLabel?.remove(); this.measureLabel = null;
    if (all) { this.measurePoints = []; }
    this.needsRender = true;
  }

  toggle(k) {
    this.state[k] = !this.state[k];
    this.$(`button[data-k="${k}"]`).classList.toggle('on', this.state[k]);
    if (k === 'measure' && !this.state.measure) { this.clearMeasure(); }
    if (k === 'section') { this.showSection(); this.restyle(); }
    if (k === 'xray' || k === 'wire') { this.restyle(); }
    if (k === 'stats') { this.$('.panel')?.remove(); if (this.state.stats) { this.showStats(); } }
    this.updateHint();
  }

  showSection() {
    this.$('.section')?.remove();
    if (!this.state.section) { return; }
    const r = this.sectionRange || { min: -10, max: 10 };
    const div = document.createElement('div');
    div.className = 'section';
    div.innerHTML = `<span>Top</span><input type="range" min="0" max="1000" value="700" aria-label="Section height"><span>Bottom</span>`;
    const input = div.querySelector('input');
    const apply = () => { this.sectionPlane.constant = r.min + (r.max - r.min) * (input.value / 1000); this.needsRender = true; };
    input.addEventListener('input', apply);
    apply();
    this.root.appendChild(div);
  }

  updateHint() {
    this.$('.hint')?.remove();
    const text = this.placing === 'point' ? 'Click the surface where the tag is'
      : this.placing === 'area' ? 'Click the corners of the area, then double-click (or press Enter) to finish'
      : this.state.measure ? 'Click two points to measure' : '';
    if (!text) { return; }
    const h = document.createElement('div'); h.className = 'hint'; h.textContent = text;
    this.root.appendChild(h);
  }

  // ---------- markers ----------

  buildMarkers() {
    const host = this.$('.labels');
    host.querySelectorAll('.marker').forEach(n => n.remove());
    this.overlay.children.filter(c => c.userData.markerArea).forEach(c => { this.overlay.remove(c); c.geometry.dispose(); });
    this.markerEls = this.markers.map(m => {
      const el = document.createElement('div');
      el.className = 'marker' + (m.id === this.selectedId ? ' selected' : '');
      el.innerHTML = `<i style="background:${m.colour || '#4F20F9'}"></i><span></span>`;
      el.querySelector('span').textContent = m.name;
      el.title = m.title || m.name;
      el.addEventListener('click', () => { this.selectedId = m.id; this.buildMarkers(); this.emit('marker-select', { id: m.id }); });
      host.appendChild(el);
      if (m.polygon?.length >= 3 && this.content) {
        const pts = m.polygon.map(p => this.toScene(p));
        const loop = new LineLoop(new BufferGeometry().setFromPoints(pts), new LineBasicMaterial({ color: m.colour || '#4F20F9', depthTest: false }));
        loop.renderOrder = 9; loop.userData.markerArea = true;
        this.overlay.add(loop);
        // a light fill: a fan from the centroid
        const c = pts.reduce((a, p) => a.add(p), new Vector3()).divideScalar(pts.length);
        const pos = [];
        pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; pos.push(c.x, c.y, c.z, p.x, p.y, p.z, q.x, q.y, q.z); });
        const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(pos, 3));
        const fill = new Mesh(g, new MeshBasicMaterial({ color: m.colour || '#4F20F9', transparent: true, opacity: 0.18, side: DoubleSide, depthTest: false }));
        fill.renderOrder = 8; fill.userData.markerArea = true;
        this.overlay.add(fill);
        el.areaParts = [loop, fill];
      }
      return el;
    });
    this.occluded = new Set();
    this.lastOcclusion = 0;
    this.needsRender = true;
  }

  /** Which markers the model hides from the camera (a ray from the camera hits the model well before the marker). */
  updateOcclusion() {
    this.lastOcclusion = performance.now();
    const hidden = new Set();
    if (this.content && !this.state.xray) {
      const cam = this.camera.getWorldPosition(new Vector3());
      const radius = this.bounds()?.radius || 1;
      const blocked = position => {
        const p = this.toScene(position);
        const dir = p.clone().sub(cam);
        const dist = dir.length();
        if (!dist) { return false; }
        this.raycaster.set(cam, dir.divideScalar(dist));
        this.raycaster.far = dist;
        const hit = this.raycaster.intersectObject(this.content, true)
          .find(h => !this.state.section || this.sectionPlane.distanceToPoint(h.point) >= 0);
        // allowance: the marker sits on the surface, and coarse tiles stray a little from it
        return !!hit && hit.distance < dist - Math.max(dist * 0.01, radius * 0.005);
      };
      this.markers.forEach(m => {
        // an area shows while its centre or any of its corners can be seen (on a curved surface the centre can lie
        // inside the model; the corners were clicked on the surface)
        const points = [m.position, ...(m.polygon?.length >= 3 ? m.polygon : [])];
        if (points.every(blocked)) { hidden.add(m.id); }
      });
      this.raycaster.far = Infinity;
    }
    const changed = hidden.size !== this.occluded.size || [...hidden].some(id => !this.occluded.has(id));
    this.occluded = hidden;
    return changed;
  }

  positionLabels() {
    const w = this.renderer.domElement.clientWidth, h = this.renderer.domElement.clientHeight;
    const project = v => { const p = v.clone().project(this.camera); return { x: (p.x + 1) / 2 * w, y: (1 - p.y) / 2 * h, visible: p.z < 1 && p.z > -1 }; };
    // hiding markers behind the model: checked at most every 120 ms while the view moves, and once it stops
    if (this.markers.length) {
      clearTimeout(this.occlusionTimer);
      if (performance.now() - this.lastOcclusion > 120) { this.updateOcclusion(); }
      this.occlusionTimer = setTimeout(() => { if (this.updateOcclusion()) { this.needsRender = true; } }, 150);
    }
    (this.markerEls || []).forEach((el, i) => {
      if (!this.content) { el.style.display = 'none'; return; }
      const m = this.markers[i];
      const p = project(this.toScene(m.position));
      const shown = p.visible && !this.occluded?.has(m.id);
      el.style.display = shown ? 'flex' : 'none';
      el.style.left = `${p.x}px`; el.style.top = `${p.y}px`;
      if (el.areaParts && el.areaParts[0].visible !== shown) {
        el.areaParts.forEach(o => { o.visible = shown; });
        this.needsRender = true;
      }
    });
    if (this.measureLabel && this.measureMid) {
      const p = project(this.measureMid);
      this.measureLabel.style.left = `${p.x}px`; this.measureLabel.style.top = `${p.y}px`;
    }
  }

  // ---------- stats & output ----------

  getStats() {
    const info = this.renderer.info;
    let visible = 0, loaded = 0, downloading = 0;
    if (this.tiles) {
      visible = this.tiles.visibleTiles.size; loaded = this.tiles.lruCache.itemSet?.size ?? 0;   // tiles drawn / tiles kept in memory
      downloading = this.tiles.stats?.downloading ?? 0;
    }
    return {
      format: this.format, visibleTiles: visible, cachedTiles: loaded, downloading,
      triangles: info.render.triangles, drawCalls: info.render.calls,
      geometries: info.memory.geometries, textures: info.memory.textures,
      cacheMB: this.tiles ? Math.round((this.tiles.lruCache.cachedBytes || 0) / 1048576) : null,
      downloadedMB: Math.round(this.bytesDownloaded / 104857.6) / 10,
      firstRenderMs: this.firstRenderMs !== null ? Math.round(this.firstRenderMs) : null,
      loadProgress: this.tiles ? this.tiles.loadProgress : (this.model ? 1 : 0),
      jsHeapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
    };
  }

  showStats() {
    let panel = this.$('.panel');
    if (!panel) { panel = document.createElement('div'); panel.className = 'panel'; this.root.appendChild(panel); }
    const s = this.getStats();
    const row = (k, v) => `<div><span>${k}</span><b>${v ?? '—'}</b></div>`;
    panel.innerHTML = row('Format', s.format === 'glb' ? 'Single model' : '3D Tiles')
      + (s.format !== 'glb' ? row('Tiles shown / kept', `${s.visibleTiles} / ${s.cachedTiles}`) + row('Tile memory', `${s.cacheMB} MB`) : '')
      + row('Triangles drawn', s.triangles.toLocaleString()) + row('Downloaded', `${s.downloadedMB} MB`)
      + row('First view', s.firstRenderMs !== null ? `${(s.firstRenderMs / 1000).toFixed(1)} s` : '—');
  }

  screenshot() { this.placeGhost(); this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }

  downloadScreenshot() {
    const a = document.createElement('a'); a.href = this.screenshot(); a.download = 'model-view.png'; a.click();
  }

  setMessage(text) { const m = this.$('.message'); m.textContent = text; m.style.display = text ? 'flex' : 'none'; }

  setProgress(k) {
    const bar = this.$('.progress');
    bar.style.width = `${Math.round(k * 100)}%`; bar.style.opacity = k >= 1 ? '0' : '1';
  }

  emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true })); }
}

if (!customElements.get('dd-model-viewer')) { customElements.define('dd-model-viewer', DDModelViewer); }
export { DDModelViewer };
