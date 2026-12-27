import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFShadowMap,
  PMREMGenerator,
  type Scene,
  type Vector3,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export function lighting(scene: Scene, renderer: WebGLRenderer) {
  scene.background = new Color("#384b60");
  const fog = new Fog(0x90a4b6, 78, 295);
  scene.fog = fog;
  const ambient = new HemisphereLight(0xf3fbff, 0xaabfda, 1.37);
  const key = new DirectionalLight(0xfff7ed, 1.98);
  const edge = new DirectionalLight(0xc9e4ff, 0.76);
  edge.position.set(-4, 3, -7);
  scene.add(ambient, key, key.target, edge);
  const room = new RoomEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, 0.035);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.22;
  room.dispose();
  pmrem.dispose();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  key.castShadow = true;
  key.shadow.mapSize.setScalar(1024);
  key.shadow.radius = 4;
  key.shadow.intensity = 0.69;
  key.shadow.bias = -0.00018;
  key.shadow.normalBias = 0.009;
  Object.assign(key.shadow.camera, {
    left: -7,
    right: 7,
    top: 7,
    bottom: -7,
    near: 1,
    far: 66,
  });
  key.shadow.camera.updateProjectionMatrix();
  return {
    center(at: Vector3, wide: boolean) {
      scene.fog = wide ? null : fog;
      key.target.position.copy(at);
      key.position.set(at.x + 9, at.y + 24, at.z + 12);
      key.castShadow = !wide;
    },
    dispose() {
      scene.remove(ambient, key, key.target, edge);
      scene.environment = null;
      env.dispose();
      key.shadow.dispose();
    },
  };
}
