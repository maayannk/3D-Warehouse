import { Component, ElementRef, OnInit, ViewChild } from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';

@Component({
  selector: 'app-warehouse',
  templateUrl: './warehouse.component.html',
  styleUrls: ['./warehouse.component.css']
})
export class WarehouseComponent implements OnInit {
  @ViewChild('canvasContainer', { static: true }) canvasContainer!: ElementRef;
  @ViewChild('infoPanel', { static: true }) infoPanel!: ElementRef;

  ngOnInit() {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf0f0f0);

    const camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    camera.position.set(15, 10, 25);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    this.canvasContainer.nativeElement.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;

    let autoRotate = true;
    controls.addEventListener('start', () => autoRotate = false);
    controls.addEventListener('end', () => autoRotate = true);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.7);
    scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.5);
    directionalLight.position.set(10, 20, 10);
    scene.add(directionalLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(50, 50),
      new THREE.MeshStandardMaterial({ color: 0xcccccc })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    const pallets: THREE.Mesh[] = [];

    // Create rack with multiple columns
    function createRack(x: number, z: number, levels: number = 3, columns: number = 3) {
      const rackGroup = new THREE.Group();
      const postHeight = levels;
      const postThickness = 0.1;
      const rackWidth = columns * 1.2;
      const rackDepth = 1;

      const postGeometry = new THREE.BoxGeometry(postThickness, postHeight, postThickness);
      const beamGeometry = new THREE.BoxGeometry(rackWidth, 0.05, rackDepth);
      const rackMaterial = new THREE.MeshStandardMaterial({ color: 0x8B4513 });

      // Vertical posts
      const postPositions = [
        [-rackWidth / 2, postHeight / 2, -rackDepth / 2],
        [ rackWidth / 2, postHeight / 2, -rackDepth / 2],
        [-rackWidth / 2, postHeight / 2,  rackDepth / 2],
        [ rackWidth / 2, postHeight / 2,  rackDepth / 2]
      ];
      postPositions.forEach(pos => {
        const post = new THREE.Mesh(postGeometry, rackMaterial);
        post.position.set(pos[0] + x, pos[1], pos[2] + z);
        rackGroup.add(post);
      });

      const palletGeometry = new THREE.BoxGeometry(1, 0.5, 0.8);
      const palletColors = [0xff5733, 0x33ff57, 0x3357ff, 0xffff33];

      for (let i = 1; i <= levels; i++) {
        // Beam
        const beam = new THREE.Mesh(beamGeometry, rackMaterial);
        beam.position.set(x, i - 0.5, z);
        rackGroup.add(beam);

        // Multiple columns
        for (let c = 0; c < columns; c++) {
          const palletMaterial = new THREE.MeshStandardMaterial({
            color: palletColors[Math.floor(Math.random() * palletColors.length)]
          });
          const pallet = new THREE.Mesh(palletGeometry, palletMaterial);
          pallet.position.set(x - rackWidth / 2 + 0.6 + c * 1.2, i - 0.25, z);

          // Metadata
          (pallet as any).data = {
            name: `Pallet L${i}C${c+1}`,
            quantity: Math.floor(Math.random() * 100) + 1
          };

          pallets.push(pallet);
          rackGroup.add(pallet);
        }
      }

      return rackGroup;
    }

    // Create racks in grid
    const rows = 3;
    const cols = 3;
    const spacingX = 5;
    const spacingZ = 3;

    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const rack = createRack(i * spacingX, j * spacingZ, 3, 3); // 3 levels, 3 columns
        scene.add(rack);
      }
    }

    // Click handler for info panel
    window.addEventListener('click', (event) => {
      mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
      mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObjects(pallets);
      const panel = this.infoPanel.nativeElement as HTMLDivElement;

      if (intersects.length > 0) {
        const selected = intersects[0].object as any;
        panel.style.display = 'block';
        panel.style.left = `${event.clientX + 10}px`;
        panel.style.top = `${event.clientY + 10}px`;
        panel.querySelector('#palletName')!.textContent = `Pallet: ${selected.data.name}`;
        panel.querySelector('#palletQty')!.textContent = `Quantity: ${selected.data.quantity}`;
      } else {
        panel.style.display = 'none';
      }
    });

    const animate = () => {
      requestAnimationFrame(animate);
      if (autoRotate) scene.rotation.y += 0.001;
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }
}
