// Interactive 3D velvet casino table for the host screen (Three.js, zero external requests).
// Supports 4 to 16 dynamic leather chairs, face-down 3D card fans, ambient lobby passing,
// live pass arcs, drag-to-orbit rotation, and smooth 3D View <-> Top View switching.
import * as THREE from '/three.module.js';

function makeVelvetTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(256, 256, 12, 256, 256, 256);
  rad.addColorStop(0, '#7c1d28');
  rad.addColorStop(0.45, '#59111a');
  rad.addColorStop(0.85, '#3b0910');
  rad.addColorStop(1, '#260509');
  g.fillStyle = rad;
  g.fillRect(0, 0, 512, 512);
  // Subtle woven velvet nap
  const img = g.getImageData(0, 0, 512, 512);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 0.4));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.5));
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFloorTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#140c0a';
  g.fillRect(0, 0, 512, 512);
  // Dark mahogany wood planks
  for (let row = 0; row < 12; row++) {
    const y = (row / 12) * 512;
    const h = 512 / 12;
    g.fillStyle = row % 2 ? '#1a100d' : '#150c0a';
    g.fillRect(0, y, 512, h - 1.5);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(0, y + h - 1.5, 512, 1.5);
    // Plank joint
    const jx = ((row * 173 + 80) % 440) + 36;
    g.fillRect(jx, y, 1.5, h);
    // Subtle wood grain streaks
    for (let s = 0; s < 5; s++) {
      g.fillStyle = 'rgba(255,210,170,0.018)';
      g.fillRect(0, y + ((s * 9 + row * 3) % (h - 3)), 512, 1.5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function makeCardBackTexture() {
  const c = document.createElement('canvas');
  c.width = 160; c.height = 224;
  const g = c.getContext('2d');
  // Ivory card border
  g.fillStyle = '#f8f0df';
  g.fillRect(0, 0, 160, 224);
  // Deep plum-burgundy face-down back
  const grad = g.createLinearGradient(0, 0, 160, 224);
  grad.addColorStop(0, '#5a3577');
  grad.addColorStop(1, '#31174a');
  g.fillStyle = grad;
  g.fillRect(10, 10, 140, 204);
  // Antique gold filigree frame & diamond
  g.strokeStyle = 'rgba(246, 213, 122, 0.78)';
  g.lineWidth = 2.5;
  g.strokeRect(18, 18, 124, 188);
  g.beginPath();
  g.moveTo(80, 56); g.lineTo(118, 112); g.lineTo(80, 168); g.lineTo(42, 112); g.closePath();
  g.stroke();
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(80, 72); g.lineTo(104, 112); g.lineTo(80, 152); g.lineTo(56, 112); g.closePath();
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildEnv(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#0c0706');
  // Warm overhead softbox + two brass-catching side cards
  const addCard = (w, h, color, pos, rot) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.rotation.set(...rot);
    envScene.add(m);
  };
  addCard(10, 10, '#fff0d2', [0, 8, 0], [Math.PI / 2, 0, 0]);
  addCard(12, 3, '#c88c4a', [0, 3, -9], [0, 0, 0]);
  addCard(10, 2.5, '#944a38', [9, 2.5, 2], [0, -Math.PI / 2, 0]);
  addCard(10, 2.5, '#8c5a3c', [-9, 2.5, 2], [0, Math.PI / 2, 0]);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

function createChairBuilder() {
  const leather = new THREE.MeshPhysicalMaterial({
    color: '#46261b', roughness: 0.38, metalness: 0.05, clearcoat: 0.22, clearcoatRoughness: 0.38, side: THREE.DoubleSide,
  });
  const leatherOpen = new THREE.MeshPhysicalMaterial({
    color: '#2e1912', roughness: 0.58, metalness: 0.02, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
  });
  const wood = new THREE.MeshStandardMaterial({ color: '#24130d', roughness: 0.5, metalness: 0.06 });
  const brass = new THREE.MeshStandardMaterial({ color: '#e6c270', roughness: 0.22, metalness: 0.92 });

  const seatGeo = new THREE.BoxGeometry(0.94, 0.2, 0.88);
  // Solid thick curved backrest using an extruded arc shape
  const arcShape = new THREE.Shape();
  const rOut = 0.56, rIn = 0.44, a0 = -Math.PI * 0.42, a1 = Math.PI * 0.42;
  arcShape.absarc(0, 0, rOut, a0, a1, false);
  arcShape.absarc(0, 0, rIn, a1, a0, true);
  arcShape.closePath();
  const backGeo = new THREE.ExtrudeGeometry(arcShape, { depth: 0.78, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 3 });
  backGeo.rotateX(-Math.PI / 2); // extrude upward along +Y
  backGeo.rotateY(Math.PI / 2); // curve sits on -Z (back of chair), opening faces +Z (table)

  const armGeo = new THREE.BoxGeometry(0.13, 0.11, 0.74);
  const postGeo = new THREE.CylinderGeometry(0.038, 0.042, 0.34, 8);
  const legGeo = new THREE.CylinderGeometry(0.042, 0.03, 0.62, 8);
  const studGeo = new THREE.SphereGeometry(0.018, 6, 6);

  return function makeChair() {
    const root = new THREE.Group();
    const parts = [];
    const add = (geo, mat, pos, rot) => {
      const m = new THREE.Mesh(geo, mat);
      if (pos) m.position.set(...pos);
      if (rot) m.rotation.set(...rot);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
      return m;
    };
    // Seat cushion (faces +Z toward table center when placed at -Z)
    parts.push(add(seatGeo, leather, [0, 0.62, 0.04]));
    // Solid curved upholstered backrest rising from seat to y = 1.44
    parts.push(add(backGeo, leather, [0, 0.64, 0.06]));

    // Antique brass nailhead studs seated directly along the top rim of the curved backrest
    for (let i = 0; i < 11; i++) {
      const a = a0 + ((a1 - a0) * i) / 10;
      const rMid = (rOut + rIn) / 2;
      const sx = Math.sin(a) * rMid;
      const sz = 0.06 - Math.cos(a) * rMid;
      add(studGeo, brass, [sx, 1.45, sz]);
    }

    // Armrests + posts + legs
    for (const side of [-1, 1]) {
      parts.push(add(armGeo, leather, [side * 0.46, 0.94, 0.06]));
      add(postGeo, wood, [side * 0.46, 0.76, 0.35]);
      add(legGeo, wood, [side * 0.38, 0.31, 0.36]);
      add(legGeo, wood, [side * 0.38, 0.31, -0.34]);
    }

    // Turn spotlight halo on floor beneath chair
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.86, 28),
      new THREE.MeshBasicMaterial({ color: '#f6d57a', transparent: true, opacity: 0, side: THREE.DoubleSide })
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.03;
    root.add(halo);

    root.userData = {
      parts, halo, leather, leatherOpen,
      setVisual(occupied, away, isTurn) {
        const mat = !occupied || away ? leatherOpen : leather;
        for (const p of parts) p.material = mat;
        halo.material.opacity = isTurn ? 0.55 : 0;
      },
    };
    return root;
  };
}

export function createTable3D(stageEl) {
  const canvas = document.createElement('canvas');
  canvas.className = 'gl3d';
  stageEl.prepend(canvas);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    canvas.remove();
    return null; // graceful fallback to 2D
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0605');
  scene.fog = new THREE.FogExp2('#0c0605', 0.036);
  scene.environment = buildEnv(renderer);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 60);

  // Lighting
  scene.add(new THREE.HemisphereLight('#ffdcb0', '#1a0c0a', 0.65));
  const spot = new THREE.SpotLight('#ffdfb0', 58, 24, Math.PI * 0.34, 0.78, 1.4);
  spot.position.set(0, 8.8, 0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0005;
  scene.add(spot);
  scene.add(spot.target);

  const rimLight = new THREE.PointLight('#d9934c', 8, 16, 1.5);
  rimLight.position.set(5, 3.5, 5);
  scene.add(rimLight);

  // Dark hardwood lounge floor
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(18, 48),
    new THREE.MeshStandardMaterial({ map: makeFloorTexture(), roughness: 0.72, metalness: 0.05 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Round velvet card table (top at y = 1.0)
  const TABLE_R = 2.85;
  const TABLE_Y = 1.0;

  const felt = new THREE.Mesh(
    new THREE.CylinderGeometry(TABLE_R, TABLE_R, 0.14, 64),
    new THREE.MeshPhysicalMaterial({
      map: makeVelvetTexture(), roughness: 0.88, metalness: 0.02,
      sheen: 0.85, sheenRoughness: 0.55, sheenColor: new THREE.Color('#d24c5c'),
    })
  );
  felt.position.y = TABLE_Y - 0.07;
  felt.receiveShadow = true;
  scene.add(felt);

  // Brushed antique brass beveled rim
  const brassMat = new THREE.MeshPhysicalMaterial({
    color: '#d8b464', metalness: 0.92, roughness: 0.24, clearcoat: 0.25, clearcoatRoughness: 0.2,
  });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R + 0.04, 0.095, 20, 72), brassMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = TABLE_Y;
  rim.castShadow = true;
  rim.receiveShadow = true;
  scene.add(rim);

  // Mahogany apron & pedestal
  const woodMat = new THREE.MeshStandardMaterial({ color: '#21100c', roughness: 0.52, metalness: 0.08 });
  const apron = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R + 0.02, TABLE_R - 0.14, 0.26, 48), woodMat);
  apron.position.y = TABLE_Y - 0.2;
  apron.castShadow = true;
  scene.add(apron);

  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.95, TABLE_Y - 0.24, 24), woodMat);
  ped.position.y = (TABLE_Y - 0.24) / 2;
  ped.castShadow = true;
  scene.add(ped);

  // Subtle brass pendant lamp rim hanging high above (only enters view at lower angles)
  const lampGroup = new THREE.Group();
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.85, 0.5, 28, 1, true),
    new THREE.MeshStandardMaterial({ color: '#1b1412', roughness: 0.35, metalness: 0.65, side: THREE.DoubleSide })
  );
  shade.position.y = 5.4;
  lampGroup.add(shade);
  const lampGlow = new THREE.Mesh(
    new THREE.CircleGeometry(0.78, 24),
    new THREE.MeshBasicMaterial({ color: '#ffe5b4' })
  );
  lampGlow.rotation.x = Math.PI / 2;
  lampGlow.position.y = 5.16;
  lampGroup.add(lampGlow);
  scene.add(lampGroup);

  // Card mesh factory (face-down 3D cards)
  const cardBackTex = makeCardBackTexture();
  const cardSideMat = new THREE.MeshStandardMaterial({ color: '#f5ecda', roughness: 0.6 });
  const cardTopMat = new THREE.MeshStandardMaterial({ map: cardBackTex, roughness: 0.45, metalness: 0.05 });
  const cardMats = [cardSideMat, cardSideMat, cardTopMat, cardSideMat, cardSideMat, cardSideMat];
  const cardGeo = new THREE.BoxGeometry(0.42, 0.014, 0.60);

  function makeCardMesh() {
    const m = new THREE.Mesh(cardGeo, cardMats);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  // Dynamic seat state
  const makeChair = createChairBuilder();
  const chairsGroup = new THREE.Group();
  const handsGroup = new THREE.Group();
  const flyingGroup = new THREE.Group();
  scene.add(chairsGroup, handsGroup, flyingGroup);

  let seatData = []; // [{ seat, id, occupied, away, isTurn, tell, cards }]
  let chairMeshes = [];
  let handGroups = [];
  let isLobby = true;
  const activeFlights = []; // { mesh, fromSeat, toSeat, t, dur }

  // Camera orbit state (spherical coords around table center)
  const target = new THREE.Vector3(0, TABLE_Y - 0.15, 0);
  let mode = '3d'; // '3d' | 'top'
  let autoSpin = false;
  let yaw = 0.24, targetYaw = 0.24;
  let pitch = 0.86, targetPitch = 0.86; // radians from vertical (0.04 = top view, 0.86 = lush 3D view)
  let dist = 11.4, targetDist = 11.4;
  let dragging = false, lastX = 0, lastY = 0;

  // Pointer drag-to-orbit on stage
  const onDown = (e) => {
    if (e.target.closest('button, select, input, a')) return;
    dragging = true;
    autoSpin = false;
    lastX = e.clientX; lastY = e.clientY;
    stageEl.classList.add('grabbing');
  };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    targetYaw -= dx * 0.0085;
    targetPitch = Math.max(0.08, Math.min(1.16, targetPitch - dy * 0.007));
    if (targetPitch > 0.25 && mode === 'top') mode = '3d';
  };
  const onUp = () => { dragging = false; stageEl.classList.remove('grabbing'); };
  stageEl.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);

  function seatAngle(seat, n) {
    // Seat 0 at back (-Z, top of screen when yaw = 0), then clockwise
    return (seat / n) * Math.PI * 2;
  }

  function seatWorldPos(seat, n, radius, y = 0) {
    const a = seatAngle(seat, n);
    return new THREE.Vector3(Math.sin(a) * radius, y, -Math.cos(a) * radius);
  }

  function chairScale(n) {
    return n <= 6 ? 1.0 : n <= 8 ? 0.88 : n <= 12 ? 0.72 : 0.58;
  }

  function handScale(n) {
    return n <= 8 ? 1.0 : n <= 12 ? 0.78 : 0.62;
  }

  function setHandFan(hg, seat, n, count) {
    if (hg.children.length !== count) {
      while (hg.children.length) hg.remove(hg.children[0]);
      for (let k = 0; k < count; k++) hg.add(makeCardMesh());
    }
    const a = seatAngle(seat, n);
    const hp = seatWorldPos(seat, n, TABLE_R - 0.62, TABLE_Y + 0.015);
    hg.position.copy(hp);
    hg.rotation.y = -a;
    hg.scale.setScalar(handScale(n));
    const spread = count > 1 ? Math.min(0.46, (count - 1) * 0.13) : 0;
    hg.children.forEach((card, k) => {
      const frac = count > 1 ? k / (count - 1) - 0.5 : 0;
      card.position.set(frac * 0.56, k * 0.003, Math.abs(frac) * 0.06);
      card.rotation.y = -frac * spread;
    });
  }

  function clearFlights() {
    while (activeFlights.length) {
      const f = activeFlights.pop();
      flyingGroup.remove(f.mesh);
    }
  }

  function rebuildSeats(list, lobbyFlag) {
    const wasLobby = isLobby;
    isLobby = lobbyFlag;
    const n = list.length;
    const prevN = seatData.length;
    seatData = list;
    if (wasLobby !== isLobby || prevN !== n) {
      clearFlights();
      lobbyHolder = 0;
      lobbyTimer = 0;
    }

    if (prevN !== n) {
      while (chairsGroup.children.length) chairsGroup.remove(chairsGroup.children[0]);
      while (handsGroup.children.length) handsGroup.remove(handsGroup.children[0]);
      chairMeshes = [];
      handGroups = [];
      for (let i = 0; i < n; i++) {
        const ch = makeChair();
        chairsGroup.add(ch);
        chairMeshes.push(ch);
        const hg = new THREE.Group();
        handsGroup.add(hg);
        handGroups.push(hg);
      }
    }

    const cs = chairScale(n);
    for (let i = 0; i < n; i++) {
      const s = list[i];
      const ch = chairMeshes[i];
      const a = seatAngle(s.seat, n);
      const r = s.occupied && !s.away ? TABLE_R + 0.78 * cs : TABLE_R + 1.18 * cs;
      ch.userData.targetPos = seatWorldPos(s.seat, n, r, 0);
      if (prevN !== n) ch.position.copy(ch.userData.targetPos);
      ch.rotation.y = -a; // chair faces +Z at rot 0 -> at -Z (a=0) faces table center!
      ch.scale.setScalar(cs);
      ch.userData.setVisual(s.occupied, s.away, s.isTurn);

      // In the lobby, mirror real gameplay: one seat holds 5 cards at a time, all others hold 4.
      const count = isLobby ? (activeFlights.length === 0 && i === lobbyHolder % n ? 5 : 4) : (s.cards || 0);
      setHandFan(handGroups[i], s.seat, n, count);
    }
  }

  function launchPass(fromSeat, toSeat, dur = 0.62) {
    const n = seatData.length;
    if (!n) return;
    // Only one card moves at a time.
    clearFlights();
    const mesh = makeCardMesh();
    mesh.scale.setScalar(handScale(n));
    flyingGroup.add(mesh);
    activeFlights.push({ mesh, fromSeat, toSeat, t: 0, dur });
  }

  // Ambient lobby card-passing state: follows real gameplay (one seat holds 5, passes 1 clockwise to the next).
  let lobbyHolder = 0;
  let lobbyTimer = 0;

  // Project 3D seat anchors onto 2D HTML labels
  const proj = new THREE.Vector3();
  function syncOverlays() {
    const n = seatData.length;
    if (!n) return;
    const w = stageEl.clientWidth, h = stageEl.clientHeight;
    if (!w || !h) return;
    const cs = chairScale(n);
    const labelR = TABLE_R + (mode === 'top' ? 1.48 : 1.38) * Math.max(cs, 0.72);
    const labelY = mode === 'top' ? 1.2 : 1.75 * cs;
    const seatEls = stageEl.querySelectorAll('.seat[data-seat]');
    seatEls.forEach((el) => {
      const idx = Number(el.dataset.seat);
      const a = seatAngle(idx, n);
      proj.set(Math.sin(a) * labelR, labelY, -Math.cos(a) * labelR).project(camera);
      const x = (proj.x * 0.5 + 0.5) * 100;
      const y = (-proj.y * 0.5 + 0.5) * 100;
      el.style.left = `${Math.max(8, Math.min(92, x))}%`;
      el.style.top = `${Math.max(7, Math.min(93, y))}%`;
      // Subtle depth scale in 3D view
      const depthScale = mode === 'top' ? 1 : Math.max(0.82, Math.min(1.08, 1.04 - (proj.z - 0.85) * 1.4));
      el.style.transform = `translate(-50%, -50%) scale(${depthScale.toFixed(3)})`;
    });
  }

  // Resize observer
  function resize() {
    const w = stageEl.clientWidth || 640, h = stageEl.clientHeight || 640;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stageEl);
  resize();

  let raf = 0, lastTs = performance.now();
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function tick(ts) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    // Gentle turntable rotation when Spin is enabled in 3D view
    if (autoSpin && mode === '3d' && !reduced) {
      targetYaw += dt * 0.22;
    }

    // Smooth camera damping
    yaw += (targetYaw - yaw) * Math.min(1, dt * 8);
    pitch += (targetPitch - pitch) * Math.min(1, dt * 8);
    dist += (targetDist - dist) * Math.min(1, dt * 8);

    const sinP = Math.sin(pitch), cosP = Math.cos(pitch);
    camera.position.set(
      target.x + dist * sinP * Math.sin(yaw),
      target.y + dist * cosP,
      target.z + dist * sinP * Math.cos(yaw)
    );
    camera.lookAt(target);
    lampGroup.visible = pitch > 0.42;

    // Animate chairs (smooth pull-in / away + tell wobble + turn pulse)
    const pulse = 0.45 + 0.25 * Math.sin(ts * 0.005);
    for (let i = 0; i < chairMeshes.length; i++) {
      const ch = chairMeshes[i], s = seatData[i];
      if (!s) continue;
      if (ch.userData.targetPos) ch.position.lerp(ch.userData.targetPos, Math.min(1, dt * 6));
      if (s.isTurn) ch.userData.halo.material.opacity = pulse;
      const baseRot = -seatAngle(s.seat, seatData.length);
      ch.rotation.y = s.tell && !reduced ? baseRot + Math.sin(ts * 0.018) * 0.16 : baseRot;
    }

    // Ambient lobby face-down card passing: one card moves at a time, following clockwise gameplay.
    if (isLobby && seatData.length >= 4 && activeFlights.length === 0 && !reduced) {
      lobbyTimer += dt;
      if (lobbyTimer >= 1.1) {
        lobbyTimer = 0;
        const n = seatData.length;
        const from = lobbyHolder % n;
        const to = (from + 1) % n;
        lobbyHolder = to;
        // Passer drops from 5 to 4 while the single card is in flight
        setHandFan(handGroups[from], seatData[from].seat, n, 4);
        launchPass(from, to, 0.72);
      }
    }

    // Animate the flying 3D card along a parabolic arc over the velvet felt
    const n = seatData.length;
    for (let i = activeFlights.length - 1; i >= 0; i--) {
      const f = activeFlights[i];
      f.t += dt / f.dur;
      if (f.t >= 1) {
        flyingGroup.remove(f.mesh);
        activeFlights.splice(i, 1);
        // In lobby, receiver now holds 5 cards until they pass it on
        if (isLobby && handGroups[f.toSeat] && seatData[f.toSeat]) {
          setHandFan(handGroups[f.toSeat], seatData[f.toSeat].seat, n, 5);
        }
        continue;
      }
      // Ease in-out cubic
      const u = f.t < 0.5 ? 4 * f.t * f.t * f.t : 1 - Math.pow(-2 * f.t + 2, 3) / 2;
      const a1 = seatAngle(f.fromSeat, n);
      let a2 = seatAngle(f.toSeat, n);
      if (a2 - a1 < -Math.PI) a2 += Math.PI * 2;
      if (a2 - a1 > Math.PI) a2 -= Math.PI * 2;
      const a = a1 + (a2 - a1) * u;
      // Sweep slightly inward across the felt while arcing up
      const arcR = (TABLE_R - 0.62) - Math.sin(u * Math.PI) * 0.45;
      const arcY = TABLE_Y + 0.05 + Math.sin(u * Math.PI) * 0.72;
      f.mesh.position.set(Math.sin(a) * arcR, arcY, -Math.cos(a) * arcR);
      f.mesh.rotation.set(Math.sin(u * Math.PI) * 0.25, -a + u * 0.45, Math.sin(u * Math.PI) * 0.12);
    }

    renderer.render(scene, camera);
    syncOverlays();
  }
  raf = requestAnimationFrame(tick);

  return {
    update(list, lobbyFlag) {
      rebuildSeats(list, lobbyFlag);
      syncOverlays();
    },
    fly(fromSeat, toSeat) {
      launchPass(fromSeat, toSeat, 0.55);
    },
    setView(nextMode) {
      mode = nextMode;
      if (mode === 'top') {
        autoSpin = false;
        targetPitch = 0.04;
        targetDist = 11.8;
        targetYaw = 0;
      } else {
        targetPitch = 0.86;
        targetDist = 11.4;
      }
    },
    getView() { return mode; },
    toggleSpin() { autoSpin = !autoSpin; return autoSpin; },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      stageEl.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      renderer.dispose();
    },
  };
}
