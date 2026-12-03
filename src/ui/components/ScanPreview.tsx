// 3D-превью исходного скана с рамкой границ модели комнаты. Модуль подгружается лениво вместе с three.js.
// Сохранённый скан (020) приходит сеткой треугольников без исходного файла — сетка строится здесь.
import { useEffect, useMemo, useRef } from 'preact/hooks';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface Props {
  /** Сцена из файла; если нет — сетка из triangles (координаты файла, по 9 чисел на треугольник). */
  object?: THREE.Object3D | null;
  triangles?: Float32Array;
  transform: number[] | null;
  /** Границы модели комнаты в координатах распознавания. */
  box: { x0: number; y0: number; depth: number; width: number; height: number } | null;
}

function meshOf(triangles: Float32Array): THREE.Object3D {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(triangles, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb8b0a2, roughness: 0.9, flatShading: true, side: THREE.DoubleSide }));
}

/** Освободить ресурсы видеокарты: при повторном показе three.js загрузит их снова из данных объекта. */
function release(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const mats = !mesh.material ? [] : Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      for (const v of Object.values(m)) if ((v as THREE.Texture | null)?.isTexture) (v as THREE.Texture).dispose();
      m.dispose();
    }
  });
}

export default function ScanPreview({ object: given, triangles, transform, box }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const object = useMemo(() => given ?? (triangles ? meshOf(triangles) : new THREE.Group()), [given, triangles]);
  // рамка — по значениям, чтобы новый объект с теми же числами не пересоздавал сцену
  const frame = useMemo(() => box, [box?.x0, box?.y0, box?.depth, box?.width, box?.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const frameNow = useRef(frame);
  frameNow.current = frame;
  /** Сцена объекта: рамка меняется в ней же, без нового рендерера. */
  const ctx = useRef<{ setFrame: (f: Props['box']) => void } | null>(null);

  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let w = host.clientWidth || 320;
    let h = Math.round(w * 0.75);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.localClippingEnabled = true;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(3, 8, 5);
    scene.add(sun);

    // Скан в координатах комнаты (z — вверх), затем поворот в Y-up сцены three.js
    const holder = new THREE.Group();
    holder.rotation.x = -Math.PI / 2;
    scene.add(holder);
    const wrapper = new THREE.Group();
    wrapper.add(object);
    if (transform) {
      wrapper.matrixAutoUpdate = false;
      wrapper.matrix.fromArray(transform);
    }
    holder.add(wrapper);

    // Разрез по 80 % высоты, чтобы было видно комнату изнутри
    const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
    if (frameNow.current && transform) {
      object.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => { m.clippingPlanes = [cut]; m.side = THREE.DoubleSide; });
      });
    }

    const helper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0x3d52e0));
    (helper.material as THREE.LineBasicMaterial).linewidth = 2;
    const setFrame = (f: Props['box']) => {
      if (!f) { holder.remove(helper); return; }
      helper.box.set(new THREE.Vector3(f.x0, f.y0, 0), new THREE.Vector3(f.x0 + f.depth, f.y0 + f.width, f.height));
      cut.constant = f.height * 0.8;
      holder.add(helper);
    };
    setFrame(frameNow.current);

    holder.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(holder);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3()).length() || 5;

    const camera = new THREE.PerspectiveCamera(45, w / h, size / 100, size * 10);
    camera.position.copy(center).add(new THREE.Vector3(size * 0.55, size * 0.75, size * 0.7));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    controls.enableDamping = true;

    // кадр — только когда что-то изменилось (вращение и его затухание, рамка, размер): скрытое превью не рисуется
    let raf = 0;
    const draw = () => {
      raf = 0;
      controls.update();
      renderer.render(scene, camera);
    };
    const request = () => { if (!raf) raf = requestAnimationFrame(draw); };
    controls.addEventListener('change', request);
    ctx.current = { setFrame: (f) => { setFrame(f); request(); } };
    request();
    const ro = new ResizeObserver(() => {
      const ww = host.clientWidth;
      if (!ww || ww === w) return;
      w = ww;
      h = Math.round(w * 0.75);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      request();
    });
    ro.observe(host);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      ctx.current = null;
      controls.dispose();
      wrapper.remove(object);
      helper.dispose();
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [object, transform]);

  // 065: сетка и материалы прежнего файла освобождаются при его смене и при уходе с превью, а не при сборке мусора.
  useEffect(() => () => release(object), [object]);
  useEffect(() => { ctx.current?.setFrame(frame); }, [frame]);

  return <div class="scan-preview" ref={ref} aria-label="Исходный скан в 3D с рамкой границ модели комнаты, можно вращать пальцем" />;
}
