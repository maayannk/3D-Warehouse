import {
  Component,
  ElementRef,
  OnDestroy,
  AfterViewInit,
  ViewChild,
  HostListener
} from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer';

// ---------------- Types ----------------
type ItemType = 'pallet' | 'box';

type ItemUserData = {
  type: ItemType;
  name: string;                 // e.g., Z1L1C1
  quantity: number;
  zoneId?: string;
  rackName?: string;
  shelfLevel?: number;
  columnIndex?: number;
  baseColor?: THREE.Color;
};

type ItemMesh = THREE.Mesh<
  THREE.BufferGeometry,
  THREE.MeshStandardMaterial,
  THREE.Object3DEventMap
> & { userData: ItemUserData };

type ZoneSpec = {
  id: string;
  name: string;
  position: { x: number; z: number };
  size: { width: number; depth: number };
  racksGrid: { rows: number; cols: number };
  spacing: { x: number; z: number };
  levelsPerRack: number;
  columnsPerRack: number;
  color?: number;
  emptyRacks?: { row: number; col: number }[];
};

type CellItemResolver = (args: {
  zoneId: string;
  rackRow: number;
  rackCol: number;
  level: number;
  column: number;
}) => ItemType;

type FilterType = 'all' | 'pallet' | 'box';

type RackMeta = {
  id: string;              // e.g., "Z3-R2C1"
  zoneId: string;
  row: number;             // 0-based
  col: number;             // 0-based
  group: THREE.Group;      // rack group
  center: THREE.Vector3;   // world-space center
};

@Component({
  selector: 'app-warehouse',
  templateUrl: './warehouse.component.html',
  styleUrls: ['./warehouse.component.css']
})
export class WarehouseComponent implements AfterViewInit, OnDestroy {
  @ViewChild('canvasContainer', { static: true }) canvasContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('infoPanel', { static: true }) infoPanel!: ElementRef<HTMLDivElement>;

  // --------- Three.js core ----------
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private renderer!: THREE.WebGLRenderer;
  private labelRenderer!: CSS2DRenderer;
  private controls!: InstanceType<typeof OrbitControls>;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();

  // --------- Data / scene groupings ----------
  private zonesGroup!: THREE.Group;
  private zoneGroups = new Map<string, THREE.Group>();
  private zonePads = new Map<string, THREE.Mesh>();
  private zoneColors: number[] = [0xe3f2fd, 0xf3e5f5, 0xe8f5e9, 0xfff8e1, 0xffebee]; // 5 colors

  private items: ItemMesh[] = [];      // both pallets and boxes
  private hovered: ItemMesh | null = null;
  private selected: ItemMesh | null = null;

  // Rack registry (id -> meta)
  private rackRegistry = new Map<string, RackMeta>();
  private makeRackId(zoneId: string, row: number, col: number) {
    return `${zoneId}-R${row + 1}C${col + 1}`;
  }

  // Label registries
  private rackLabels: CSS2DObject[] = [];
  private zoneLabels: CSS2DObject[] = [];

  // --------- UI state ----------
  public filter: FilterType = 'all';
  public showLegend = true;
  public counts = { pallet: 0, box: 0, total: 0, visible: 0 };

  // consistent colors per type
  private typeColors: Record<ItemType, number> = {
    pallet: 0x4caf50, // green
    box: 0x2196f3     // blue
  };

  private animationId: number | null = null;
  private autoRotate = true;
  private resizeObserver!: ResizeObserver;

  // ---------------- Lifecycle ----------------
  ngAfterViewInit(): void {
    this.initThree();
    this.buildScene();
    this.addWarehouseWalls();

    const zones: ZoneSpec[] = [
      {
        id: 'Z1',
        name: 'ZONE-1',
        position: { x: -20, z: 0 },
        size: { width: 18, depth: 12 },
        racksGrid: { rows: 2, cols: 3 },
        spacing: { x: 5, z: 3 },
        levelsPerRack: 3,
        columnsPerRack: 3,
        color: this.zoneColors[0],
        emptyRacks: [{ row: 0, col: 1 }, { row: 1, col: 2 }]
      },
      {
        id: 'Z2',
        name: 'ZONE-2',
        position: { x: 20, z: 0 },
        size: { width: 18, depth: 12 },
        racksGrid: { rows: 2, cols: 2 },
        spacing: { x: 5, z: 3 },
        levelsPerRack: 4,
        columnsPerRack: 4,
        color: this.zoneColors[1]
      },
      {
        id: 'Z3',
        name: 'ZONE-3',
        position: { x: 0, z: -20 },
        size: { width: 20, depth: 14 },
        racksGrid: { rows: 3, cols: 2 },
        spacing: { x: 2, z: 4 }, // ensure clear gaps even with 5 columns
        levelsPerRack: 4,
        columnsPerRack: 5,
        color: this.zoneColors[2],
        emptyRacks: [{ row: 2, col: 1 }]
      },
      {
        id: 'Z4',
        name: 'ZONE-4',
        position: { x: -20, z: 20 },
        size: { width: 16, depth: 10 },
        racksGrid: { rows: 2, cols: 4 },
        spacing: { x: 4, z: 3 },
        levelsPerRack: 5,
        columnsPerRack: 2,
        color: this.zoneColors[3]
      },
      {
        id: 'Z5',
        name: 'ZONE-5',
        position: { x: 20, z: 20 },
        size: { width: 20, depth: 16 },
        racksGrid: { rows: 3, cols: 3 },
        spacing: { x: 2, z: 2 },
        levelsPerRack: 4,
        columnsPerRack: 3,
        color: this.zoneColors[4],
        emptyRacks: [{ row: 1, col: 1 }, { row: 2, col: 0 }]
      }
    ];

    this.zonesGroup = new THREE.Group();
    this.scene.add(this.zonesGroup);
    this.addZonesFromData(zones);

    // counts + initial filter
    this.recomputeCounts();
    this.applyFilter();

    this.addEventListeners();
    this.start();
  }

  ngOnDestroy(): void {
    this.stop();
    this.dispose();
  }

  // ---------------- Init & Scene ----------------
  private initThree(): void {
    const container = this.canvasContainer.nativeElement;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xf0f0f0);

    const { clientWidth: w, clientHeight: h } = container;
    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 2000); // farther 'far' plane
    this.camera.position.set(15, 10, 25);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    this.labelRenderer.domElement.style.position = 'absolute';
    this.labelRenderer.domElement.style.top = '0';
    this.labelRenderer.domElement.style.pointerEvents = 'none';
    container.appendChild(this.labelRenderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.enablePan = true;
    this.controls.enableZoom = true;     // explicit
    this.controls.minDistance = 3;
    this.controls.maxDistance = 400;     // allow zooming way out
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.controls.addEventListener('start', () => (this.autoRotate = false));
    this.controls.addEventListener('end', () => (this.autoRotate = true));

    this.renderer.domElement.addEventListener('dblclick', () => {
      if (!this.hovered) return;
      const target = this.hovered.position.clone();
      this.controls.target.lerp(target, 0.35);
    });

    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(container);
  }

  private buildScene(): void {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
    hemi.position.set(0, 50, 0);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(10, 20, 10);
    dir.castShadow = true;
    dir.shadow.mapSize.set(2048, 2048);
    this.scene.add(dir);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 120),
      new THREE.MeshStandardMaterial({ color: 0xdddddd })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(120, 120, 0x666666, 0xcccccc);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.45;
    this.scene.add(grid);

    const axes = new THREE.AxesHelper(2.5);
    this.scene.add(axes);
  }

  // ---------------- Zones & Racks ----------------
  private addZonesFromData(zones: ZoneSpec[]): void {
    zones.forEach((z, idx) => {
      const grp = this.buildZoneGroup(z, idx);
      grp.position.set(z.position.x, 0, z.position.z);
      this.zonesGroup.add(grp);
      this.zoneGroups.set(z.id, grp);
    });
  }

  private buildZoneGroup(zone: ZoneSpec, colorIndex: number): THREE.Group {
    const g = new THREE.Group();
    g.name = `zone:${zone.id}`;

    // Zone pad
    const padGeo = new THREE.PlaneGeometry(zone.size.width, zone.size.depth);
    const padMat = new THREE.MeshStandardMaterial({
      color: zone.color ?? this.zoneColors[colorIndex % this.zoneColors.length],
      transparent: true,
      opacity: 0.45
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.001;
    (pad as any).userData = { type: 'zone-pad', zoneId: zone.id, name: zone.name };
    g.add(pad);
    this.zonePads.set(zone.id, pad);

    // Outline
    const edge = new THREE.EdgesGeometry(new THREE.PlaneGeometry(zone.size.width, zone.size.depth));
    const line = new THREE.LineSegments(
      edge,
      new THREE.LineBasicMaterial({ color: 0x666666, transparent: true, opacity: 0.6 })
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.002;
    g.add(line);

    // Zone label
    const lbl = document.createElement('div');
    lbl.textContent = zone.name;
    lbl.style.padding = '4px 8px';
    lbl.style.borderRadius = '8px';
    lbl.style.background = 'rgba(34,34,34,.75)';
    lbl.style.color = '#fff';
    lbl.style.fontWeight = '600';
    lbl.style.fontSize = '12px';
    const lblObj = new CSS2DObject(lbl);
    lblObj.position.set(0, 0.05, -(zone.size.depth / 2) + 0.6);
    g.add(lblObj);
    this.zoneLabels.push(lblObj); // track zone label

    // ---- Gap-aware rack placement ----
    const rackWidth  = zone.columnsPerRack * 1.2; // must match createRackWithMeta()
    const rackDepth  = 1.2;
    const gapX       = (zone.spacing?.x ?? 1.5);
    const gapZ       = (zone.spacing?.z ?? 1.5);

    const dx = rackWidth + gapX; // center-to-center step on X
    const dz = rackDepth + gapZ; // center-to-center step on Z

    const startX = -((zone.racksGrid.rows - 1) * dx) / 2;
    const startZ = -((zone.racksGrid.cols - 1) * dz) / 2;

    // Example resolver: alternate types by level
    const resolver: CellItemResolver = ({ level }) => (level % 2 === 0 ? 'pallet' : 'box');

    for (let r = 0; r < zone.racksGrid.rows; r++) {
      for (let c = 0; c < zone.racksGrid.cols; c++) {
        const localX = startX + r * dx;
        const localZ = startZ + c * dz;

        const isEmpty = zone.emptyRacks?.some(er => er.row === r && er.col === c) ?? false;

        const rack = this.createRackWithMeta(
          localX,
          localZ,
          zone.levelsPerRack,
          zone.columnsPerRack,
          zone.id,
          r,
          c,
          resolver,
          isEmpty
        );

        // Give the rack a stable id and basic metadata
        const rackId = this.makeRackId(zone.id, r, c);
        rack.name = rackId;
        (rack as any).userData = {
          ...(rack as any).userData,
          type: 'rack',
          zoneId: zone.id,
          row: r,
          col: c,
          rackId
        };

        // Compute a center point for camera fitting/labeling
        const bbox = new THREE.Box3().setFromObject(rack);
        const center = bbox.getCenter(new THREE.Vector3());

        // Save in registry
        this.rackRegistry.set(rackId, {
          id: rackId,
          zoneId: zone.id,
          row: r,
          col: c,
          group: rack,
          center
        });

        // Add a small label on top of the rack ("R1C3", 1-based)
        const rackLblDiv = document.createElement('div');
        rackLblDiv.textContent = `R${r + 1}C${c + 1}`;
        rackLblDiv.style.padding = '2px 6px';
        rackLblDiv.style.borderRadius = '6px';
        rackLblDiv.style.background = 'rgba(0,0,0,.55)';
        rackLblDiv.style.color = '#fff';
        rackLblDiv.style.fontSize = '11px';
        const rackLbl = new CSS2DObject(rackLblDiv);
        rackLbl.position.set(center.x - g.position.x, bbox.max.y + 0.2, center.z - g.position.z);
        rack.add(rackLbl);
        this.rackLabels.push(rackLbl); // track rack label

        g.add(rack);
      }
    }
    return g;
  }

  // ---------------- Item creation helpers ----------------
  private createItemMesh(
    type: ItemType,
    color: number,
    name: string,
    pos: THREE.Vector3,
    meta: Omit<ItemUserData, 'type' | 'name' | 'quantity' | 'baseColor'> & { quantity: number }
  ): ItemMesh {
    const geometry =
      type === 'pallet'
        ? new THREE.BoxGeometry(1, 0.45, 0.9)
        : new THREE.BoxGeometry(0.6, 0.6, 0.6);

    const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.05, roughness: 0.7 });

    const base = new THREE.Mesh(geometry, mat);
    base.castShadow = true;
    base.receiveShadow = true;
    base.position.copy(pos);

    const { quantity, ...metaRest } = meta;

    (base as any).userData = {
      type,
      name,
      quantity,
      ...metaRest
    } as ItemUserData;

    const mesh = base as unknown as ItemMesh;
    mesh.userData.baseColor = mat.color.clone();
    return mesh;
  }

  private createRackWithMeta(
    x: number,
    z: number,
    levels: number,
    columns: number,
    zoneId: string,
    rackRow: number,
    rackCol: number,
    resolver: CellItemResolver,
    isEmpty = false
  ): THREE.Group {
    const rackGroup = new THREE.Group();
    const rackWidth = columns * 1.2;
    const rackDepth = 1.2;

    const postGeometry = new THREE.BoxGeometry(0.1, levels, 0.1);
    const beamGeometry = new THREE.BoxGeometry(rackWidth, 0.05, rackDepth);
    const rackMaterial = new THREE.MeshStandardMaterial({ color: 0x8b4513 });

    const postPositions = [
      [-rackWidth / 2, levels / 2, -rackDepth / 2],
      [ rackWidth / 2, levels / 2, -rackDepth / 2],
      [-rackWidth / 2, levels / 2,  rackDepth / 2],
      [ rackWidth / 2, levels / 2,  rackDepth / 2]
    ];
    postPositions.forEach(pos => {
      const post = new THREE.Mesh(postGeometry, rackMaterial);
      post.position.set(pos[0] + x, pos[1], pos[2] + z);
      rackGroup.add(post);
    });

    for (let level = 1; level <= levels; level++) {
      const beam = new THREE.Mesh(beamGeometry, rackMaterial);
      beam.position.set(x, level - 0.5, z);
      rackGroup.add(beam);

      if (isEmpty) continue;

      for (let c = 0; c < columns; c++) {
        const type = resolver({ zoneId, rackRow, rackCol, level, column: c });

        const pos = new THREE.Vector3(
          x - rackWidth / 2 + 0.6 + c * 1.2,
          type === 'pallet' ? (level - 0.3) : (level - 0.18),
          z
        );

        const name = `${zoneId}L${level}C${c + 1}`;
        const color = this.typeColors[type];

        const item = this.createItemMesh(type, color, name, pos, {
          zoneId,
          rackName: `R@${x}_${z}`,
          shelfLevel: level,
          columnIndex: c,
          quantity: Math.floor(Math.random() * 100) + 1
        });

        this.items.push(item);
        rackGroup.add(item);
      }
    }

    // Invisible hitbox for picking the rack footprint
    const hitbox = new THREE.Mesh(
      new THREE.BoxGeometry(rackWidth, 0.2, rackDepth),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitbox.position.set(x, levels / 2, z);
    (hitbox as any).userData = { type: 'rack-hitbox' };
    rackGroup.add(hitbox);

    return rackGroup;
  }

  // ---------------- Interaction ----------------
  private addEventListeners(): void {
    const canvas = this.renderer.domElement;

    canvas.addEventListener('pointermove', (e) => {
      this.updatePointer(e);
      this.pickHover();
    });

    canvas.addEventListener('click', (e) => {
      this.updatePointer(e);
      this.pickSelect(e);
      this.checkZonePadClick(e);
    });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.hideInfoPanel();
      this.selected = null;
      this.undimAllZones();
    });
  }

  private updatePointer(event: MouseEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  private pickHover(): void {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.items.filter(i => i.visible), false);
    const hit = hits.length ? (hits[0].object as ItemMesh) : null;

    if (hit !== this.hovered) {
      if (this.hovered) {
        const mat = this.hovered.material as THREE.MeshStandardMaterial;
        if (this.hovered.userData.baseColor) mat.color.copy(this.hovered.userData.baseColor);
      }
      this.hovered = hit;
      if (this.hovered) {
        const mat = this.hovered.material as THREE.MeshStandardMaterial;
        mat.color.offsetHSL(0, 0, 0.2);
      }
    }
  }

  private pickSelect(event: MouseEvent): void {
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // 1) Try items first
    let hits = this.raycaster.intersectObjects(this.items.filter(i => i.visible), false);
    const panel = this.infoPanel.nativeElement;

    if (hits.length > 0) {
      const target = hits[0].object as ItemMesh;
      this.selected = target;
      panel.style.display = 'block';
      panel.style.left = `${event.clientX + 12}px`;
      panel.style.top = `${event.clientY + 12}px`;
      const nameEl = panel.querySelector('#palletName');
      const qtyEl = panel.querySelector('#palletQty');
      if (nameEl) nameEl.textContent = `${target.userData.type.toUpperCase()}: ${target.userData.name}`;
      if (qtyEl) qtyEl.textContent = `Quantity: ${target.userData.quantity}`;
      return;
    }

    // 2) Try racks (their hitboxes) if no item selected
    const allHitboxes: THREE.Object3D[] = [];
    this.rackRegistry.forEach(meta => {
      meta.group.traverse(o => {
        if ((o as any).userData?.type === 'rack-hitbox') allHitboxes.push(o);
      });
    });

    hits = this.raycaster.intersectObjects(allHitboxes, false);
    if (hits.length) {
      const hitBox = hits[0].object;
      // climb up to the rack group
      let rackGroup: THREE.Object3D | null = hitBox;
      while (rackGroup && rackGroup.parent && !(rackGroup as any).userData?.rackId) {
        rackGroup = rackGroup.parent;
      }
      const rackId = (rackGroup as any)?.userData?.rackId as string | undefined;
      if (rackId && this.rackRegistry.has(rackId)) {
        this.focusRackById(rackId);
      }
      return;
    }

    // 3) Otherwise clear selection
    this.selected = null;
    this.hideInfoPanel();
  }

  private hideInfoPanel(): void {
    this.infoPanel.nativeElement.style.display = 'none';
  }

  // Zone pad click -> focus that zone (and dim others)
  private checkZonePadClick(e: MouseEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const pads = Array.from(this.zonePads.values());
    const padHits = this.raycaster.intersectObjects(pads, false);

    if (!padHits.length) {
      // No zone pad: reset any dimming
      this.undimAllZones();
      return;
    }

    const pad = padHits[0].object as THREE.Mesh;
    const { zoneId } = (pad as any).userData || {};
    if (!zoneId || !this.zoneGroups.has(zoneId)) return;

    const zoneGroup = this.zoneGroups.get(zoneId)!;
    this.fitCameraToObject(zoneGroup, 1.25);

    // Dim others
    this.zoneGroups.forEach((zg, id) => {
      const dim = id !== zoneId;
      zg.traverse(o => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m) return;
        if (Array.isArray(m)) {
          m.forEach(mm => {
            (mm as any).transparent = true;
            (mm as any).opacity = dim ? 0.35 : 1;
          });
        } else {
          (m as any).transparent = true;
          (m as any).opacity = dim ? 0.35 : 1;
        }
      });
    });
  }

  private undimAllZones(): void {
    this.zoneGroups.forEach((zg) => {
      zg.traverse(o => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m) return;
        if (Array.isArray(m)) {
          m.forEach(mm => {
            (mm as any).transparent = true;
            (mm as any).opacity = 1;
          });
        } else {
          (m as any).transparent = true;
          (m as any).opacity = 1;
        }
      });
    });
  }

  // ---------------- Camera Fit ----------------
  private fitCameraToObject(obj: THREE.Object3D, offset = 1.4): void {
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = this.camera.fov * (Math.PI / 180);
    const cameraZ = Math.abs((maxDim / 2) / Math.tan(fov / 2)) * offset;

    this.controls.target.copy(center);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(center.clone().add(dir.multiplyScalar(cameraZ)));
    this.camera.updateProjectionMatrix();
  }

  // Fit the whole scene (walls + racks), hotkey 'F'
  private fitAll(offset = 1.3): void {
    const box = new THREE.Box3().setFromObject(this.scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = this.camera.fov * (Math.PI / 180);
    const dist = Math.abs((maxDim / 2) / Math.tan(fov / 2)) * offset;

    this.controls.target.copy(center);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
    this.camera.updateProjectionMatrix();
  }

  // ---------------- Label visibility by view angle ----------------
  private updateLabelVisibility(): void {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);

    // When looking from above, dir.y is strongly negative (camera looking downward).
    const lookingDown = dir.y < -0.75; // adjust threshold to taste

    // Hide rack labels in top view; zone labels stay visible
    for (const rl of this.rackLabels) rl.visible = !lookingDown;
    for (const zl of this.zoneLabels) zl.visible = true;
  }

  // ---------------- Render Loop ----------------
  private start(): void {
    const loop = () => {
      if (this.autoRotate) this.scene.rotation.y += 0.0012;
      this.controls.update();
      this.updateLabelVisibility(); // keep labels in sync with camera angle
      this.renderer.render(this.scene, this.camera);
      this.labelRenderer.render(this.scene, this.camera);
      this.animationId = requestAnimationFrame(loop);
    };
    loop();
  }

  private stop(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  // ---------------- Filter + Legend ----------------
  public setFilter(next: FilterType): void {
    if (this.filter === next) return;
    this.filter = next;
    this.applyFilter();
  }

  private applyFilter(): void {
    const filter = this.filter;
    let visibleCount = 0;

    for (const it of this.items) {
      const shouldShow = filter === 'all' ? true : it.userData.type === filter;
      it.visible = shouldShow;
      if (shouldShow) visibleCount++;
    }

    this.counts.visible = visibleCount;
    if (this.hovered && !this.hovered.visible) {
      const mat = this.hovered.material as THREE.MeshStandardMaterial;
      if (this.hovered.userData.baseColor) mat.color.copy(this.hovered.userData.baseColor);
      this.hovered = null;
    }
    if (this.selected && !this.selected.visible) {
      this.selected = null;
      this.hideInfoPanel();
    }
  }

  private recomputeCounts(): void {
    const pallet = this.items.filter(i => i.userData.type === 'pallet').length;
    const box = this.items.filter(i => i.userData.type === 'box').length;
    this.counts = { pallet, box, total: pallet + box, visible: 0 };
  }

  // ---------------- Public helpers for racks ----------------
  /** Return all racks inside a zone, sorted by row/col (0-based in meta). */
  public listRacksInZone(zoneId: string): RackMeta[] {
    return [...this.rackRegistry.values()]
      .filter(m => m.zoneId === zoneId)
      .sort((a, b) => (a.row - b.row) || (a.col - b.col));
  }

  /** Focus the camera on a rack by (zoneId, row, col). Row/col are 1-based here for convenience. */
  public focusRack(zoneId: string, row1: number, col1: number): boolean {
    const rackId = this.makeRackId(zoneId, row1 - 1, col1 - 1);
    const meta = this.rackRegistry.get(rackId);
    if (!meta) return false;
    this.fitCameraToObject(meta.group, 1.25);

    // Optional: also dim other zones like when clicking a zone pad
    this.zoneGroups.forEach((zg, id) => {
      const dim = id !== zoneId;
      zg.traverse(o => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m) return;
        if (Array.isArray(m)) {
          m.forEach(mm => { (mm as any).transparent = true; (mm as any).opacity = dim ? 0.35 : 1; });
        } else {
          (m as any).transparent = true; (m as any).opacity = dim ? 0.35 : 1;
        }
      });
    });

    return true;
  }

  /** Focus by full rackId like "Z3-R2C1". Handy for direct search. */
  public focusRackById(rackId: string): boolean {
    const meta = this.rackRegistry.get(rackId);
    if (!meta) return false;
    this.fitCameraToObject(meta.group, 1.25);
    return true;
  }

  // ---------------- Perimeter brick walls + ONE gate (south) + ONE gate (east) ----------------
private addWarehouseWalls(): void {
  // ===== Floor reference =====
  const FLOOR_WIDTH  = 120; // X span
  const FLOOR_DEPTH  = 120; // Z span

  // ===== Bigger walls =====
  const EXTRA_LENGTH = 20;  // extends each wall beyond the floor
  const WALL_HEIGHT  = 9;   // taller walls
  const WALL_DEPTH   = 0.35;

  // ===== One gate on SOUTH, one on EAST =====
  const DOOR_WIDTH   = 7;
  const DOOR_HEIGHT  = 4;

  const halfW = FLOOR_WIDTH / 2;
  const halfD = FLOOR_DEPTH / 2;

  const southZ =  halfD + EXTRA_LENGTH / 2; // SOUTH wall world Z
  const eastX  =  halfW + EXTRA_LENGTH / 2; // EAST wall world X

  // ===== Brick unit (instanced) =====
  const BRICK_W  = 0.5;
  const BRICK_H  = 0.25;
  const BRICK_D  = 0.25;
  const MORTAR_H = 0.02;
  const MORTAR_V = 0.02;
  const BACKER_THICKNESS = 0.01;

  const brickMat = new THREE.MeshStandardMaterial({ color: 0xa55243, roughness: 0.95, metalness: 0 });
  const mortarMat = new THREE.MeshStandardMaterial({ color: 0xd7d7d7, roughness: 1.0,  metalness: 0 });
  const frameMat  = new THREE.MeshStandardMaterial({ color: 0x90a4ae, roughness: 0.9,  metalness: 0 });

  const frameThickness = 0.08;
  const frameDepth     = WALL_DEPTH + 0.02;
  const mkFrame = (w: number, h: number): THREE.Mesh => {
    const g = new THREE.BoxGeometry(w, h, frameDepth);
    const mesh = new THREE.Mesh(g, frameMat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    return mesh;
  };

  // ---- builder: brick instanced segment ----
  const buildBrickSegment = (segmentLength: number, segmentHeight: number) => {
    const effCourseH = BRICK_H + MORTAR_H;
    const courses = Math.max(1, Math.floor((segmentHeight + MORTAR_H) / effCourseH));
    const effBrickW = BRICK_W + MORTAR_V;
    const bricksPerRow = Math.max(1, Math.floor((segmentLength - MORTAR_V) / effBrickW));
    const usedLen = bricksPerRow * effBrickW - MORTAR_V;
    const sideMargin = (segmentLength - usedLen) / 2;

    const geom = new THREE.BoxGeometry(BRICK_W, BRICK_H, BRICK_D);
    const total = courses * bricksPerRow;
    const inst = new THREE.InstancedMesh(geom, brickMat, total);
    inst.castShadow = true; inst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let r = 0; r < courses; r++) {
      const y = (BRICK_H / 2) + r * effCourseH;
      const stagger = (r % 2 === 1) ? BRICK_W / 2 : 0;
      for (let c = 0; c < bricksPerRow; c++) {
        const x = -segmentLength / 2 + sideMargin + stagger + (BRICK_W / 2) + c * effBrickW;
        if (x + BRICK_W / 2 > segmentLength / 2) continue;
        dummy.position.set(x, y, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    inst.count = idx;
    inst.instanceMatrix.needsUpdate = true;
    return inst;
  };

  // ---- builder: add straight segment at position with yaw ----
  const addWallSegment = (length: number, height: number, position: THREE.Vector3, yawRad: number) => {
    const group = new THREE.Group();
    const backer = new THREE.Mesh(new THREE.PlaneGeometry(length, height), mortarMat);
    backer.receiveShadow = true;
    backer.position.set(0, height / 2, -(BRICK_D / 2 + BACKER_THICKNESS / 2));
    const bricks = buildBrickSegment(length, height);
    bricks.position.set(0, 0, -BRICK_D / 2);
    group.position.copy(position);
    group.rotation.y = yawRad;
    group.add(backer); group.add(bricks);
    this.scene.add(group);
    return group;
  };

  // ---- helpers: openings along X (SOUTH) and along Z (EAST) ----
  const addWallWithOpeningsX = (
    totalLength: number,
    height: number,
    worldZ: number,
    openings: { centerX: number; width: number; }[]
  ) => {
    const half = totalLength / 2;
    const sorted = openings
      .map(o => ({ start: o.centerX - o.width / 2, end: o.centerX + o.width / 2 }))
      .sort((a, b) => a.start - b.start);

    const clamped: { start: number; end: number }[] = [];
    for (const o of sorted) {
      const s = Math.max(-half, o.start);
      const e = Math.min( half, o.end);
      if (e <= s) continue;
      if (!clamped.length || s > clamped[clamped.length - 1].end) clamped.push({ start: s, end: e });
      else clamped[clamped.length - 1].end = Math.max(clamped[clamped.length - 1].end, e);
    }

    let cursor = -half;
    for (const o of clamped) {
      if (o.start > cursor) {
        const len = o.start - cursor;
        addWallSegment(len, height, new THREE.Vector3(cursor + len / 2, 0, worldZ), 0);
      }
      const headerH = Math.max(0, height - DOOR_HEIGHT);
      if (headerH > 0) {
        addWallSegment(o.end - o.start, headerH, new THREE.Vector3((o.start + o.end) / 2, DOOR_HEIGHT, worldZ), 0);
      }
      cursor = o.end;
    }
    if (cursor < half) {
      const len = half - cursor;
      addWallSegment(len, height, new THREE.Vector3(cursor + len / 2, 0, worldZ), 0);
    }
  };

  const addWallWithOpeningsZ = (
    totalLength: number,
    height: number,
    worldX: number,
    openings: { centerZ: number; width: number; }[]
  ) => {
    const half = totalLength / 2;
    const sorted = openings
      .map(o => ({ start: o.centerZ - o.width / 2, end: o.centerZ + o.width / 2 }))
      .sort((a, b) => a.start - b.start);

    const clamped: { start: number; end: number }[] = [];
    for (const o of sorted) {
      const s = Math.max(-half, o.start);
      const e = Math.min( half, o.end);
      if (e <= s) continue;
      if (!clamped.length || s > clamped[clamped.length - 1].end) clamped.push({ start: s, end: e });
      else clamped[clamped.length - 1].end = Math.max(clamped[clamped.length - 1].end, e);
    }

    let cursor = -half;
    for (const o of clamped) {
      if (o.start > cursor) {
        const len = o.start - cursor;
        addWallSegment(len, height, new THREE.Vector3(worldX, 0, cursor + len / 2), Math.PI / 2);
      }
      const headerH = Math.max(0, height - DOOR_HEIGHT);
      if (headerH > 0) {
        addWallSegment(o.end - o.start, headerH, new THREE.Vector3(worldX, DOOR_HEIGHT, (o.start + o.end) / 2), Math.PI / 2);
      }
      cursor = o.end;
    }
    if (cursor < half) {
      const len = half - cursor;
      addWallSegment(len, height, new THREE.Vector3(worldX, 0, cursor + len / 2), Math.PI / 2);
    }
  };

  // ---------- BIGGER perimeter (N/W full) ----------
  const northLen = FLOOR_WIDTH + EXTRA_LENGTH;
  const eastLen  = FLOOR_DEPTH + EXTRA_LENGTH;
  const northZ   = -halfD - EXTRA_LENGTH / 2;
  const westX    = -halfW - EXTRA_LENGTH / 2;

  // NORTH full
  addWallSegment(northLen, WALL_HEIGHT, new THREE.Vector3(0, 0, northZ), 0);
  // WEST full (rotated)
  addWallSegment(eastLen, WALL_HEIGHT, new THREE.Vector3(westX, 0, 0), Math.PI / 2);

  // ---------- SOUTH wall with ONE centered gate (INWARD) ----------
  const southTotal = FLOOR_WIDTH + EXTRA_LENGTH;
  const southDoorCenterX = 0; // centered on south wall
  addWallWithOpeningsX(southTotal, WALL_HEIGHT, southZ, [
    { centerX: southDoorCenterX, width: DOOR_WIDTH }
  ]);

  // SOUTH frames + label (placed at world Z = southZ)
  const jambL_S = mkFrame(frameThickness, DOOR_HEIGHT);
  jambL_S.position.set(southDoorCenterX - DOOR_WIDTH / 2, DOOR_HEIGHT / 2, southZ);
  this.scene.add(jambL_S);
  const jambR_S = mkFrame(frameThickness, DOOR_HEIGHT);
  jambR_S.position.set(southDoorCenterX + DOOR_WIDTH / 2, DOOR_HEIGHT / 2, southZ);
  this.scene.add(jambR_S);
  const lintel_S = mkFrame(DOOR_WIDTH, frameThickness);
  lintel_S.position.set(southDoorCenterX, DOOR_HEIGHT, southZ);
  this.scene.add(lintel_S);
  const threshold_S = new THREE.Mesh(new THREE.BoxGeometry(DOOR_WIDTH, 0.05, frameDepth), frameMat);
  threshold_S.position.set(southDoorCenterX, 0.025, southZ);
  threshold_S.receiveShadow = true;
  this.scene.add(threshold_S);

  const makeLabel = (text: string) => {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.padding = '4px 8px';
    el.style.borderRadius = '8px';
    el.style.background = 'rgba(0,0,0,.65)';
    el.style.color = '#fff';
    el.style.fontWeight = '700';
    el.style.fontSize = '12px';
    return new CSS2DObject(el);
  };
  const lblIn = makeLabel('INWARD');
  lblIn.position.set(southDoorCenterX, DOOR_HEIGHT + 0.5, southZ);
  this.scene.add(lblIn);

  // ---------- EAST wall with ONE centered gate (OUTWARD) ----------
  const eastTotal = FLOOR_DEPTH + EXTRA_LENGTH;
  const eastDoorCenterZ = 0; // centered along Z on east wall
  addWallWithOpeningsZ(eastTotal, WALL_HEIGHT, eastX, [
    { centerZ: eastDoorCenterZ, width: DOOR_WIDTH }
  ]);

  // EAST frames + label (rotate frames 90° so depth faces X)
  const jambL_E = mkFrame(frameThickness, DOOR_HEIGHT);
  jambL_E.rotation.y = Math.PI / 2;
  jambL_E.position.set(eastX, DOOR_HEIGHT / 2, eastDoorCenterZ - DOOR_WIDTH / 2);
  this.scene.add(jambL_E);

  const jambR_E = mkFrame(frameThickness, DOOR_HEIGHT);
  jambR_E.rotation.y = Math.PI / 2;
  jambR_E.position.set(eastX, DOOR_HEIGHT / 2, eastDoorCenterZ + DOOR_WIDTH / 2);
  this.scene.add(jambR_E);

  const lintel_E = mkFrame(DOOR_WIDTH, frameThickness);
  lintel_E.rotation.y = Math.PI / 2;
  lintel_E.position.set(eastX, DOOR_HEIGHT, eastDoorCenterZ);
  this.scene.add(lintel_E);

  // threshold for east: runs along Z, so use (frameDepth, height, DOOR_WIDTH)
  const threshold_E = new THREE.Mesh(new THREE.BoxGeometry(frameDepth, 0.05, DOOR_WIDTH), frameMat);
  threshold_E.position.set(eastX, 0.025, eastDoorCenterZ);
  threshold_E.receiveShadow = true;
  this.scene.add(threshold_E);

  const lblOut = makeLabel('OUTWARD');
  lblOut.position.set(eastX, DOOR_HEIGHT + 0.5, eastDoorCenterZ);
  this.scene.add(lblOut);

  // ------------------------------------------------------------------
  // -------------------- Better-looking container truck --------------
  // ------------------------------------------------------------------

  // helper: draw a black grid of lines to fake container panels (no textures)
  const makePanelGrid = (w: number, h: number, cols: number, rows: number): THREE.LineSegments => {
    const g = new THREE.BufferGeometry();
    const verts: number[] = [];
    const x0 = -w / 2, x1 =  w / 2;
    const y0 =  0,     y1 =  h;

    // Outer rectangle
    verts.push(x0, y0, 0,  x1, y0, 0);
    verts.push(x1, y0, 0,  x1, y1, 0);
    verts.push(x1, y1, 0,  x0, y1, 0);
    verts.push(x0, y1, 0,  x0, y0, 0);

    // Vertical divisions
    for (let i = 1; i < cols; i++) {
      const x = x0 + (w * i) / cols;
      verts.push(x, y0, 0,  x, y1, 0);
    }
    // Horizontal divisions
    for (let j = 1; j < rows; j++) {
      const y = y0 + (h * j) / rows;
      verts.push(x0, y, 0,  x1, y, 0);
    }

    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const m = new THREE.LineBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.85 });
    return new THREE.LineSegments(g, m);
  };

  // Nicer container truck (low-poly, clean)
  // const makeTruck = (trailerColor = 0xffffff, cabColor = 0xff7043) => {
  //   const group = new THREE.Group();

  //   // === Trailer (container) ===
  //   const TRAIL_LEN = 8, TRAIL_H = 3, TRAIL_W = 3;
  //   const trailer = new THREE.Mesh(
  //     new THREE.BoxGeometry(TRAIL_LEN, TRAIL_H, TRAIL_W),
  //     new THREE.MeshStandardMaterial({ color: trailerColor, roughness: 0.6, metalness: 0.2 })
  //   );
  //   trailer.position.set(2, TRAIL_H / 2, 0);
  //   trailer.castShadow = true; trailer.receiveShadow = true;
  //   group.add(trailer);

  //   // Container panel lines (both sides + rear doors) — slight offsets to avoid z-fighting
  //   const sideCols = 8, sideRows = 4;
  //   const rearCols = 2, rearRows = 3;

  //   const gridLeft = makePanelGrid(TRAIL_LEN - 0.1, TRAIL_H - 0.2, sideCols, sideRows);
  //   gridLeft.position.set(trailer.position.x, trailer.position.y - TRAIL_H / 2, -TRAIL_W / 2 - 0.01);
  //   group.add(gridLeft);

  //   const gridRight = makePanelGrid(TRAIL_LEN - 0.1, TRAIL_H - 0.2, sideCols, sideRows);
  //   gridRight.position.set(trailer.position.x, trailer.position.y - TRAIL_H / 2,  TRAIL_W / 2 + 0.01);
  //   gridRight.rotation.y = Math.PI;
  //   group.add(gridRight);

  //   const gridRear = makePanelGrid(TRAIL_W - 0.2, TRAIL_H - 0.2, rearCols, rearRows);
  //   gridRear.rotation.y = -Math.PI / 2;
  //   gridRear.position.set(2 + TRAIL_LEN / 2 + 0.01, trailer.position.y - TRAIL_H / 2, 0);
  //   group.add(gridRear);

  //   // Rear door seam & handles
  //   const seam = new THREE.Mesh(new THREE.BoxGeometry(0.02, TRAIL_H - 0.3, 0.01), new THREE.MeshStandardMaterial({ color: 0x222222 }));
  //   seam.position.set(2 + TRAIL_LEN / 2 + 0.015, trailer.position.y, 0);
  //   group.add(seam);

  //   const handleMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.9, roughness: 0.3 });
  //   const handle1 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 12), handleMat);
  //   handle1.rotation.z = Math.PI / 2;
  //   handle1.position.set(2 + TRAIL_LEN / 2 + 0.02, trailer.position.y + 0.2, 0.5);
  //   const handle2 = handle1.clone(); handle2.position.z = -0.5;
  //   group.add(handle1, handle2);

  //   // Rear bumper + tail lights
  //   const bumper = new THREE.Mesh(
  //     new THREE.BoxGeometry(1.6, 0.15, 2.6),
  //     new THREE.MeshStandardMaterial({ color: 0x555555, metalness: 0.6, roughness: 0.6 })
  //   );
  //   bumper.position.set(2 + TRAIL_LEN / 2 + 0.4, 0.4, 0);
  //   group.add(bumper);

  //   const tailMat = new THREE.MeshStandardMaterial({ emissive: 0xff3333, emissiveIntensity: 2, color: 0x330000 });
  //   const tail1 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), tailMat);
  //   tail1.position.set(2 + TRAIL_LEN / 2 + 0.2, 0.9, 1.0);
  //   const tail2 = tail1.clone(); tail2.position.z = -1.0;
  //   group.add(tail1, tail2);

  //   // === Cab ===
  //   const CAB_LEN = 3.2, CAB_H = 3.1, CAB_W = 2.9;
  //   const cab = new THREE.Mesh(
  //     new THREE.BoxGeometry(CAB_LEN, CAB_H, CAB_W),
  //     new THREE.MeshStandardMaterial({ color: cabColor, roughness: 0.4, metalness: 0.3 })
  //   );
  //   cab.position.set(-4.4, CAB_H / 2, 0);
  //   cab.castShadow = true; cab.receiveShadow = true;
  //   group.add(cab);

  //   // Windshield (slanted)
  //   const windshield = new THREE.Mesh(
  //     new THREE.PlaneGeometry(2.4, 1.2),
  //     new THREE.MeshStandardMaterial({ color: 0xbfe9ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
  //   );
  //   windshield.position.set(cab.position.x - CAB_LEN / 2 + 0.01, cab.position.y + 0.2, 0);
  //   windshield.rotation.y = Math.PI / 2;
  //   windshield.rotation.z = -Math.PI * 0.06;
  //   group.add(windshield);

  //   // Side windows
  //   const sideWinMat = new THREE.MeshStandardMaterial({ color: 0x99d9f7, transparent: true, opacity: 0.75 });
  //   const sideWinL = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.9), sideWinMat);
  //   sideWinL.position.set(cab.position.x, cab.position.y + 0.3, -CAB_W / 2 - 0.01);
  //   const sideWinR = sideWinL.clone();
  //   sideWinR.position.z =  CAB_W / 2 + 0.01;
  //   sideWinR.rotation.y = Math.PI;
  //   group.add(sideWinL, sideWinR);

  //   // Grille + headlights
  //   const grille = new THREE.Mesh(
  //     new THREE.BoxGeometry(0.1, 1.0, 1.8),
  //     new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8, roughness: 0.4 })
  //   );
  //   grille.position.set(cab.position.x - CAB_LEN / 2 - 0.05, cab.position.y + 0.2, 0);
  //   group.add(grille);

  //   const hlMat = new THREE.MeshStandardMaterial({ emissive: 0xffffcc, emissiveIntensity: 2, color: 0x222222 });
  //   const headL = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 16), hlMat);
  //   headL.position.set(cab.position.x - CAB_LEN / 2 - 0.05, 1.0,  0.8);
  //   const headR = headL.clone(); headR.position.z = -0.8;
  //   group.add(headL, headR);

  //   // Wheels (6) with rims
  //   const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1f1f1f, metalness: 0.4, roughness: 0.8 });
  //   const rimMat   = new THREE.MeshStandardMaterial({ color: 0xc9c9c9, metalness: 1, roughness: 0.3 });
  //   const wheelGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.5, 22);
  //   wheelGeo.rotateZ(Math.PI / 2);

  //   const addWheel = (x: number, z: number) => {
  //     const wheel = new THREE.Mesh(wheelGeo, wheelMat);
  //     wheel.position.set(x, 0.65, z);
  //     wheel.castShadow = true; group.add(wheel);
  //     const rim = new THREE.Mesh(new THREE.CircleGeometry(0.33, 18), rimMat);
  //     rim.rotation.y = Math.PI / 2;
  //     rim.position.set(x, 0.65, z);
  //     group.add(rim);
  //   };

  //   // Cab axle
  //   addWheel(cab.position.x - 0.8,  1.4);
  //   addWheel(cab.position.x - 0.8, -1.4);

  //   // Trailer axles (two)
  //   addWheel(trailer.position.x - 0.5,  1.4);
  //   addWheel(trailer.position.x - 0.5, -1.4);
  //   addWheel(trailer.position.x + 3.0,  1.4);
  //   addWheel(trailer.position.x + 3.0, -1.4);

  //   return group;
  // };

  // // Truck at SOUTH (INWARD) gate — outside, facing into the warehouse
  // const truckSouth = makeTruck(0xffffff, 0xff7043);
  // truckSouth.position.set(0, 0, southZ + 10);
  // truckSouth.rotation.y = Math.PI;
  // this.scene.add(truckSouth);

  // // Truck at EAST (OUTWARD) gate — outside, facing west into the warehouse
  // const truckEast = makeTruck(0xffffff, 0xffcc80);
  // truckEast.position.set(eastX + 10, 0, 0);
  // truckEast.rotation.y = -Math.PI / 2;
  // this.scene.add(truckEast);
}


  // ---------------- Keyboard shortcuts ----------------
  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (e.key === '0') this.setFilter('all');
    if (e.key === '1') this.setFilter('pallet');
    if (e.key === '2') this.setFilter('box');

    if (e.key.toLowerCase() === 'f') this.fitAll();       // Fit whole scene
    if (e.key.toLowerCase() === 'r') this.controls.reset(); // Reset camera
  }

  // ---------------- Resize & Cleanup ----------------
  private onResize(): void {
    const container = this.canvasContainer.nativeElement;
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
  }

  private dispose(): void {
    this.resizeObserver?.disconnect();
    this.controls?.dispose();
    this.renderer?.dispose();

    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose?.();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => (m as any)?.dispose?.());
        } else {
          (mesh.material as any)?.dispose?.();
        }
      }
    });

    const container = this.canvasContainer.nativeElement;
    if (this.renderer?.domElement?.parentElement === container) {
      container.removeChild(this.renderer.domElement);
    }
    if (this.labelRenderer?.domElement?.parentElement === container) {
      container.removeChild(this.labelRenderer.domElement);
    }
  }
}
