// scene, camera, renderer and controls are ready to use.
// The scene is drawn for you after each loop.

const count = 28;
const shape = new THREE.BoxGeometry(0.16, 1, 0.16);
const material = new THREE.MeshStandardMaterial({ roughness: 0.35 });
const bars = new THREE.InstancedMesh(shape, material, count * count);
bars.castShadow = bars.receiveShadow = true;
scene.add(bars);

const light = new THREE.DirectionalLight('#fff2c0', 4);
light.position.set(4, 6, 2);
light.castShadow = true;
scene.add(light, new THREE.HemisphereLight('#5577ff', '#221100', 1.2));

camera.position.set(4.5, 4, 4.5);
controls.autoRotate = true;

const bar = new THREE.Object3D();
const color = new THREE.Color();

loop((t) => {
  for (let i = 0; i < count * count; i++) {
    const x = (i % count) - count / 2 + 0.5;
    const z = Math.floor(i / count) - count / 2 + 0.5;
    const wave = Math.sin(Math.hypot(x, z) * 0.55 - t * 2.4);

    bar.position.set(x * 0.2, wave * 0.35, z * 0.2);
    bar.scale.y = 1 + wave * 0.6;
    bar.updateMatrix();
    bars.setMatrixAt(i, bar.matrix);
    bars.setColorAt(i, color.setHSL(0.14 - wave * 0.06, 0.95, 0.42 + wave * 0.14));
  }
  bars.instanceMatrix.needsUpdate = true;
  bars.instanceColor.needsUpdate = true;
});
