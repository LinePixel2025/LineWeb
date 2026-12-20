
<script>
/* =======================================================================
   Lloyd's Building — explorable 3D model
   单文件应用：程序化建模 + 程序化材质 + 自研轨道相机 + 构件拆解
   ======================================================================= */
(function () {
  'use strict';
  var T = window.THREE;
  var stage = document.getElementById('stage');
  var dockEl = document.getElementById('dock');
  var labelsEl = document.getElementById('labels');
  var loadingEl = document.getElementById('loading');

  if (!T) { document.getElementById('fatal').style.display = 'flex'; return; }

  /* ---------------- 常量与工具 ---------------- */
  var FH = 4.2;                       // 层高
  var TILE = 4.2;                     // 贴图 / 接缝模数
  var clipPlane = new T.Plane(new T.Vector3(0, 0, -1), 1e5);
  var CLIP = [clipPlane];
  var DEG = Math.PI / 180;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoother(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function v3(a) { return new T.Vector3(a[0], a[1], a[2]); }

  /* ---------------- 渲染器 ---------------- */
  var renderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (e) {
    document.getElementById('fatal').style.display = 'flex'; return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;      // 阴影只算一次，避免逐帧抖动
  renderer.localClippingEnabled = true;
  stage.appendChild(renderer.domElement);
  var canvas = renderer.domElement;

  var scene = new T.Scene();
  var camera = new T.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.4, 1600);
  var clock = new T.Clock();

  /* ---------------- 程序化贴图 ---------------- */
  function canvasTex(size, draw, srgb) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    var t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    if (srgb !== false) t.colorSpace = T.SRGBColorSpace;
    return t;
  }

  // 不锈钢：拉丝 + 板缝 + 缝口积灰
  var steelTex = canvasTex(512, function (g, S) {
    g.fillStyle = '#dfe4e8'; g.fillRect(0, 0, S, S);
    for (var i = 0; i < 2800; i++) {
      var y = Math.random() * S, x = Math.random() * S, w = 20 + Math.random() * 180;
      g.strokeStyle = 'rgba(255,255,255,' + (Math.random() * 0.055).toFixed(3) + ')';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y + (Math.random() - 0.5) * 1.6); g.stroke();
    }
    for (var j = 0; j < 1100; j++) {
      var y2 = Math.random() * S;
      g.strokeStyle = 'rgba(0,0,0,' + (Math.random() * 0.035).toFixed(3) + ')';
      g.beginPath(); g.moveTo(Math.random() * S, y2); g.lineTo(Math.random() * S + 90, y2); g.stroke();
    }
    g.strokeStyle = 'rgba(38,40,42,.9)'; g.lineWidth = 3.5;
    g.strokeRect(1.75, 1.75, S - 3.5, S - 3.5);
    var gd = g.createLinearGradient(0, 0, 0, 110);
    gd.addColorStop(0, 'rgba(46,48,44,.55)'); gd.addColorStop(1, 'rgba(46,48,44,0)');
    g.fillStyle = gd; g.fillRect(0, 0, S, 110);
    var gd2 = g.createLinearGradient(0, 0, 110, 0);
    gd2.addColorStop(0, 'rgba(46,48,44,.5)'); gd2.addColorStop(1, 'rgba(46,48,44,0)');
    g.fillStyle = gd2; g.fillRect(0, 0, 110, S);
  });

  // 混凝土：噪点 + 模板痕
  var concTex = canvasTex(512, function (g, S) {
    g.fillStyle = '#b9b5ac'; g.fillRect(0, 0, S, S);
    for (var i = 0; i < 5200; i++) {
      var a = Math.random() * 0.12;
      g.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,' + a.toFixed(3) + ')' : 'rgba(60,56,50,' + (a * 1.4).toFixed(3) + ')';
      g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 3, 1 + Math.random() * 3);
    }
    for (var b = 0; b < 40; b++) {
      var x = Math.random() * S, y = Math.random() * S, r = 20 + Math.random() * 90;
      var rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(90,86,78,' + (Math.random() * 0.1).toFixed(3) + ')');
      rg.addColorStop(1, 'rgba(90,86,78,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    }
    g.strokeStyle = 'rgba(120,116,108,.35)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, S * 0.5); g.lineTo(S, S * 0.5); g.stroke();
  });

  // 竖向流挂积灰（用作 alphaMap）
  var streakTex = canvasTex(512, function (g, S) {
    g.clearRect(0, 0, S, S);
    for (var i = 0; i < 90; i++) {
      var x = Math.random() * S, w = 1 + Math.random() * 9;
      var a = 0.18 + Math.random() * 0.55;
      var gd = g.createLinearGradient(0, 0, 0, S);
      gd.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      gd.addColorStop(0.55, 'rgba(255,255,255,' + (a * 0.45).toFixed(3) + ')');
      gd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gd; g.fillRect(x, 0, w, S);
    }
  }, false);

  // 地面
  var groundTex = canvasTex(1024, function (g, S) {
    g.fillStyle = '#14181d'; g.fillRect(0, 0, S, S);
    var rg = g.createRadialGradient(S / 2, S / 2, S * 0.04, S / 2, S / 2, S * 0.5);
    rg.addColorStop(0, 'rgba(74,84,95,.55)'); rg.addColorStop(0.45, 'rgba(40,48,56,.28)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(120,134,148,.13)'; g.lineWidth = 2;
    for (var i = 0; i <= 16; i++) {
      var p = i * S / 16;
      g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.stroke();
      g.beginPath(); g.moveTo(0, p); g.lineTo(S, p); g.stroke();
    }
  });

  /* ---------------- 材质（按构件组复制，便于单独显隐/淡出） ---------------- */
  var ACCENTS = [0xd8453c, 0xe3b35f, 0x3f86d6, 0x46a877, 0x9aa3ab, 0x8a6fd0, 0xd9762f, 0x2f9fb0];
  var baseMats = {
    steel: new T.MeshStandardMaterial({ color: 0xb9c0c6, metalness: 0.94, roughness: 0.34, envMapIntensity: 1.25, map: steelTex, transparent: true, opacity: 1 }),
    steelDark: new T.MeshStandardMaterial({ color: 0x596169, metalness: 0.86, roughness: 0.48, envMapIntensity: 1.0, transparent: true, opacity: 1 }),
    concrete: new T.MeshStandardMaterial({ color: 0xafa99f, metalness: 0.02, roughness: 0.94, map: concTex, transparent: true, opacity: 1 }),
    concreteDark: new T.MeshStandardMaterial({ color: 0x767067, metalness: 0.02, roughness: 0.96, transparent: true, opacity: 1 }),
    glass: new T.MeshStandardMaterial({ color: 0xa8c6d6, metalness: 0.18, roughness: 0.05, envMapIntensity: 2.1, transparent: true, opacity: 0.26, depthWrite: false, side: T.DoubleSide }),
    grime: new T.MeshStandardMaterial({ color: 0x2b2c29, metalness: 0.0, roughness: 1.0, transparent: true, opacity: 0.82 }),
    streak: new T.MeshStandardMaterial({ color: 0x22231f, metalness: 0.0, roughness: 1.0, transparent: true, opacity: 0.5, alphaMap: streakTex, depthWrite: false }),
    brass: new T.MeshStandardMaterial({ color: 0xc59b56, metalness: 1.0, roughness: 0.28, envMapIntensity: 1.4, transparent: true, opacity: 1 }),
    stone: new T.MeshStandardMaterial({ color: 0xcdc6b6, metalness: 0.0, roughness: 0.85, transparent: true, opacity: 1 }),
    asphalt: new T.MeshStandardMaterial({ color: 0x1b1f24, metalness: 0.0, roughness: 0.96 }),
    context: new T.MeshStandardMaterial({ color: 0x1d232a, metalness: 0.05, roughness: 0.9 }),
    lamp: new T.MeshStandardMaterial({ color: 0xffe0ad, emissive: 0xffb765, emissiveIntensity: 1.6, roughness: 0.6 })
  };
  for (var i = 0; i < ACCENTS.length; i++) {
    baseMats['acc' + i] = new T.MeshStandardMaterial({
      color: ACCENTS[i], metalness: 0.45, roughness: 0.42, envMapIntensity: 1.1, transparent: true, opacity: 1
    });
  }
  var matCache = {};
  function M(kind, group) {
    var key = kind + '|' + group;
    if (matCache[key]) return matCache[key];
    var m = baseMats[kind].clone();
    m.userData.baseOpacity = m.opacity;
    m.userData.baseDepthWrite = m.depthWrite;
    m.clippingPlanes = CLIP;
    matCache[key] = m;
    return m;
  }

  /* ---------------- 几何合并工具 ---------------- */
  function scaleBoxUVs(g, w, h, d, tile) {
    var uv = g.attributes.uv; if (!uv) return;
    var arr = uv.array;
    var sc = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (var f = 0; f < 6; f++) {
      var su = sc[f][0] / tile, sv = sc[f][1] / tile;
      for (var k = 0; k < 6; k++) {
        var idx = (f * 6 + k) * 2;
        arr[idx] *= su; arr[idx + 1] *= sv;
      }
    }
    uv.needsUpdate = true;
  }
  function mergeGeoms(list) {
    var pos = [], nor = [], uv = [], n = 0;
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      var ng = g.index ? g.toNonIndexed() : g;
      var p = ng.attributes.position.array, nr = ng.attributes.normal.array;
      var t = ng.attributes.uv ? ng.attributes.uv.array : null;
      for (var a = 0; a < p.length; a++) pos.push(p[a]);
      for (var b = 0; b < nr.length; b++) nor.push(nr[b]);
      if (t) { for (var c = 0; c < t.length; c++) uv.push(t[c]); }
      else { for (var d = 0; d < p.length / 3 * 2; d++) uv.push(0); }
      n += p.length / 3;
      if (g !== ng) ng.dispose();
    }
    var geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    return geo;
  }
  function MB() { this.parts = []; }
  MB.prototype.box = function (w, h, d, x, y, z, ry, tile) {
    var g = new T.BoxGeometry(w, h, d);
    scaleBoxUVs(g, w, h, d, tile || TILE);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    this.parts.push(g);
    return this;
  };
  MB.prototype.cyl = function (r1, r2, h, seg, x, y, z, rot) {
    var g = new T.CylinderGeometry(r1, r2, h, seg || 14);
    if (rot === 'x') g.rotateZ(Math.PI / 2);
    if (rot === 'z') g.rotateX(Math.PI / 2);
    g.translate(x, y, z);
    this.parts.push(g);
    return this;
  };
  MB.prototype.geo = function (g) { this.parts.push(g); return this; };
  MB.prototype.build = function () { return mergeGeoms(this.parts); };

  /* ---------------- 场景容器 ---------------- */
  var modelRoot = new T.Group();
  scene.add(modelRoot);
  var groupMeshes = {};       // 组 -> [mesh]
  var grimeMeshes = [];
  var labels = [];
  var animated = [];

  function addMesh(mesh, group, opts) {
    opts = opts || {};
    mesh.userData.group = group;
    mesh.userData.baseOpacity = mesh.material.userData.baseOpacity;
    mesh.userData.baseDepthWrite = mesh.material.userData.baseDepthWrite;
    mesh.castShadow = opts.shadow !== false;
    mesh.receiveShadow = opts.shadow !== false;
    modelRoot.add(mesh);
    (groupMeshes[group] = groupMeshes[group] || []).push(mesh);
    if (opts.grime) grimeMeshes.push(mesh);
    return mesh;
  }
  function finish(mb, kind, group, opts) {
    if (!mb.parts.length) return null;
    var mesh = new T.Mesh(mb.build(), M(kind, group));
    return addMesh(mesh, group, opts);
  }

  /* ---------------- 体量参数 ---------------- */
  var BLK = {
    west:  { x0: -46, x1: -22, z0: -26, z1: 26, floors: 9,  glassFrom: 4 },
    north: { x0: -22, x1: 6,   z0: -26, z1: -16, floors: 3,  glassFrom: 1 },
    east:  { x0: 6,   x1: 38,  z0: -26, z1: 16, floors: 14, glassFrom: 4 },
    south: { x0: -22, x1: 38,  z0: 16,  z1: 34, floors: 6,  glassFrom: 3 }
  };
  var VOID = { x0: -22, x1: 6, z0: -16, z1: 16 };   // 中庭井
  var GALLERY_Y = [2 * FH, 3 * FH, 4 * FH];        // 前三层回廊
  var VAULT_SPRING = 30, VAULT_CROWN = 42, VAULT_R = 14, VAULT_CX = -8;

  /* ---------------- 建筑主体 ---------------- */
  function buildMassing() {
    var steel = MB(), conc = MB(), glass = MB(), grime = MB();
    Object.keys(BLK).forEach(function (key) {
      var b = BLK[key];
      var W = b.x1 - b.x0, D = b.z1 - b.z0, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, H = b.floors * FH;
      // 核心筒
      conc.box(W - 6, H, D - 6, cx, H / 2, cz);
      // 基座
      conc.box(W + 1.2, 1.0, D + 1.2, cx, 0.5, cz);
      for (var f = 0; f < b.floors; f++) {
        var y0 = f * FH, glazed = f >= b.glassFrom;
        // 楼板边梁
        conc.box(W, 0.7, 2.2, cx, y0 + 0.35, b.z0 + 1.1);
        conc.box(W, 0.7, 2.2, cx, y0 + 0.35, b.z1 - 1.1);
        conc.box(2.2, 0.7, D - 4.4, b.x0 + 1.1, y0 + 0.35, cz);
        conc.box(2.2, 0.7, D - 4.4, b.x1 - 1.1, y0 + 0.35, cz);
        if (glazed) {
          // 玻璃带（高层全玻璃化）
          glass.box(W - 1.0, FH - 1.5, 0.3, cx, y0 + 1.5 + (FH - 1.5) / 2, b.z0 + 0.15);
          glass.box(W - 1.0, FH - 1.5, 0.3, cx, y0 + 1.5 + (FH - 1.5) / 2, b.z1 - 0.15);
          glass.box(0.3, FH - 1.5, D - 1.0, b.x0 + 0.15, y0 + 1.5 + (FH - 1.5) / 2, cz);
          glass.box(0.3, FH - 1.5, D - 1.0, b.x1 - 0.15, y0 + 1.5 + (FH - 1.5) / 2, cz);
          // 竖向钢肋
          for (var x = b.x0 + 1; x <= b.x1 - 1; x += TILE) {
            steel.box(0.34, FH, 0.9, x, y0 + FH / 2, b.z0 + 0.45);
            steel.box(0.34, FH, 0.9, x, y0 + FH / 2, b.z1 - 0.45);
          }
          for (var z = b.z0 + 1; z <= b.z1 - 1; z += TILE) {
            steel.box(0.9, FH, 0.34, b.x0 + 0.45, y0 + FH / 2, z);
            steel.box(0.9, FH, 0.34, b.x1 - 0.45, y0 + FH / 2, z);
          }
        } else {
          // 不锈钢板 + 横向压条
          steel.box(W - 0.6, FH - 0.9, 0.35, cx, y0 + 0.9 + (FH - 0.9) / 2, b.z0 + 0.2);
          steel.box(W - 0.6, FH - 0.9, 0.35, cx, y0 + 0.9 + (FH - 0.9) / 2, b.z1 - 0.2);
          steel.box(0.35, FH - 0.9, D - 0.6, b.x0 + 0.2, y0 + 0.9 + (FH - 0.9) / 2, cz);
          steel.box(0.35, FH - 0.9, D - 0.6, b.x1 - 0.2, y0 + 0.9 + (FH - 0.9) / 2, cz);
          for (var fx = b.x0 + 2; fx <= b.x1 - 2; fx += TILE) {
            steel.box(0.3, FH - 0.9, 0.7, fx, y0 + 0.9 + (FH - 0.9) / 2, b.z0 + 0.5);
            steel.box(0.3, FH - 0.9, 0.7, fx, y0 + 0.9 + (FH - 0.9) / 2, b.z1 - 0.5);
          }
        }
        // 楼层接缝处的积灰带
        grime.box(W, 0.26, 0.5, cx, y0 + 1.05, b.z0 + 0.1);
        grime.box(W, 0.26, 0.5, cx, y0 + 1.05, b.z1 - 0.1);
        grime.box(0.5, 0.26, D, b.x0 + 0.1, y0 + 1.05, cz);
        grime.box(0.5, 0.26, D, b.x1 - 0.1, y0 + 1.05, cz);
      }
      // 顶部女儿墙
      steel.box(W, 1.4, 0.4, cx, H + 0.7, b.z0 + 0.2);
      steel.box(W, 1.4, 0.4, cx, H + 0.7, b.z1 - 0.2);
      steel.box(0.4, 1.4, D, b.x0 + 0.2, H + 0.7, cz);
      steel.box(0.4, 1.4, D, b.x1 - 0.2, H + 0.7, cz);
    });
    finish(steel, 'steel', 'massing');
    finish(conc, 'concrete', 'massing');
    finish(glass, 'glass', 'massing');
    finish(grime, 'grime', 'massing', { grime: true, shadow: false });
  }

  /* 1928 年保留的入口立面 */
  function buildHeritageFacade() {
    var st = MB(), gl = MB();
    var cx = -30, z = -26.4;
    st.box(17, 19, 1.2, cx, 9.5, z);
    st.box(18.4, 1.6, 2.0, cx, 19.4, z + 0.2);
    for (var i = 0; i < 6; i++) {
      var x = cx - 7.2 + i * 2.88;
      st.cyl(0.55, 0.62, 11, 12, x, 6.4, z + 1.1);
      st.box(1.5, 0.7, 1.5, x, 0.85, z + 1.1);
      st.box(1.5, 0.7, 1.5, x, 11.9, z + 1.1);
    }
    st.box(18.0, 1.1, 1.6, cx, 13.1, z + 1.1);
    // 三角形山花（用旋转盒近似）
    for (var k = 0; k < 7; k++) {
      var t = k / 7, ww = 16 * (1 - t);
      st.box(ww / 7 + 0.2, 1.0, 1.4, cx, 20.4 + t * 2.6, z + 0.2);
    }
    gl.box(5.2, 6.4, 0.3, cx, 4.2, z + 0.75);
    finish(st, 'stone', 'massing');
    finish(gl, 'glass', 'massing');
  }

  /* ---------------- 中庭 ---------------- */
  function buildAtrium() {
    var conc = MB(), steel = MB(), glass = MB(), brass = MB(), lamp = MB();
    var cx = (VOID.x0 + VOID.x1) / 2, cz = (VOID.z0 + VOID.z1) / 2;
    var W = VOID.x1 - VOID.x0, D = VOID.z1 - VOID.z0;

    // 承保大厅地面
    conc.box(W, 0.8, D, cx, -0.4, cz);
    conc.box(W - 3, 0.3, D - 3, cx, 0.1, cz);
    // 井壁（混凝土内衬）
    conc.box(0.8, 21, D, VOID.x0 - 0.4, 10.5, cz);
    conc.box(0.8, 21, D, VOID.x1 + 0.4, 10.5, cz);
    conc.box(W, 21, 0.8, cx, 10.5, VOID.z0 - 0.4);
    conc.box(W, 21, 0.8, cx, 10.5, VOID.z1 + 0.4);

    // 三层回廊（环绕中庭的楼板）
    GALLERY_Y.forEach(function (y) {
      var ring = 5.0;
      conc.box(W, 0.6, ring, cx, y - 0.3, VOID.z0 + ring / 2);
      conc.box(W, 0.6, ring, cx, y - 0.3, VOID.z1 - ring / 2);
      conc.box(ring, 0.6, D - ring * 2, VOID.x0 + ring / 2, y - 0.3, cz);
      conc.box(ring, 0.6, D - ring * 2, VOID.x1 - ring / 2, y - 0.3, cz);
      // 钢边框 + 玻璃栏板
      steel.box(W, 0.35, 0.3, cx, y + 0.05, VOID.z0 + ring);
      steel.box(W, 0.35, 0.3, cx, y + 0.05, VOID.z1 - ring);
      steel.box(0.3, 0.35, D - ring * 2, VOID.x0 + ring, y + 0.05, cz);
      steel.box(0.3, 0.35, D - ring * 2, VOID.x1 - ring, y + 0.05, cz);
      glass.box(W - 0.6, 1.1, 0.12, cx, y + 0.75, VOID.z0 + ring);
      glass.box(W - 0.6, 1.1, 0.12, cx, y + 0.75, VOID.z1 - ring);
      glass.box(0.12, 1.1, D - ring * 2, VOID.x0 + ring, y + 0.75, cz);
      glass.box(0.12, 1.1, D - ring * 2, VOID.x1 - ring, y + 0.75, cz);
      lamp.box(W - 2, 0.12, 0.3, cx, y + 2.6, VOID.z0 + 0.9);
      lamp.box(W - 2, 0.12, 0.3, cx, y + 2.6, VOID.z1 - 0.9);
    });

    // 中庭横桥（钢桥 + 玻璃）
    [GALLERY_Y[1], GALLERY_Y[2]].forEach(function (y) {
      steel.box(W - 4, 0.5, 3.0, cx, y + 0.1, 0);
      glass.box(W - 4, 1.1, 0.12, cx, y + 0.9, 1.5);
      glass.box(W - 4, 1.1, 0.12, cx, y + 0.9, -1.5);
    });

    // 上部玻璃幕墙（21m → 30m）
    var top = VAULT_SPRING;
    glass.box(W, top - 21, 0.18, cx, 21 + (top - 21) / 2, VOID.z0 + 0.1);
    glass.box(W, top - 21, 0.18, cx, 21 + (top - 21) / 2, VOID.z1 - 0.1);
    glass.box(0.18, top - 21, D, VOID.x0 + 0.1, 21 + (top - 21) / 2, cz);
    glass.box(0.18, top - 21, D, VOID.x1 - 0.1, 21 + (top - 21) / 2, cz);
    for (var x = VOID.x0 + 1; x <= VOID.x1 - 1; x += 3.5) {
      steel.box(0.3, top - 21, 0.7, x, 21 + (top - 21) / 2, VOID.z0 + 0.35);
      steel.box(0.3, top - 21, 0.7, x, 21 + (top - 21) / 2, VOID.z1 - 0.35);
    }
    for (var z = VOID.z0 + 1; z <= VOID.z1 - 1; z += 3.5) {
      steel.box(0.7, top - 21, 0.3, VOID.x0 + 0.35, 21 + (top - 21) / 2, z);
      steel.box(0.7, top - 21, 0.3, VOID.x1 - 0.35, 21 + (top - 21) / 2, z);
    }

    // 筒形玻璃穹顶
    var seg = 26, len = D, cx0 = VAULT_CX, R = VAULT_R;
    var pos = [], nor = [], uvs = [], idx = [];
    for (var i = 0; i <= seg; i++) {
      var a = Math.PI * (i / seg);
      var px = cx0 - Math.cos(a) * R, py = VAULT_SPRING + Math.sin(a) * (VAULT_CROWN - VAULT_SPRING);
      var nx = Math.cos(a), ny = Math.sin(a) * (VAULT_CROWN - VAULT_SPRING) / R, nz = 0;
      var nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
      pos.push(px, py, VOID.z0, px, py, VOID.z1);
      nor.push(nx, ny, 0, nx, ny, 0);
      uvs.push(i / seg, 0, i / seg, 1);
    }
    for (var j = 0; j < seg; j++) {
      var a0 = j * 2, b0 = j * 2 + 1, c0 = j * 2 + 2, d0 = j * 2 + 3;
      idx.push(a0, c0, b0, b0, c0, d0);
    }
    var vg = new T.BufferGeometry();
    vg.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    vg.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
    vg.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    vg.setIndex(idx);
    addMesh(new T.Mesh(vg, M('glass', 'atrium')), 'atrium', { shadow: false });

    // 穹顶钢肋
    var ribs = MB();
    for (var rz = VOID.z0 + 1; rz <= VOID.z1; rz += 4.2) {
      var pts = [];
      for (var k = 0; k <= 16; k++) {
        var ang = Math.PI * (k / 16);
        pts.push(new T.Vector3(cx0 - Math.cos(ang) * R, VAULT_SPRING + Math.sin(ang) * (VAULT_CROWN - VAULT_SPRING), rz));
      }
      var curve = new T.CatmullRomCurve3(pts);
      var tube = new T.TubeGeometry(curve, 16, 0.22, 6, false);
      ribs.geo(tube);
    }
    // 脊檩
    var ridgePts = [];
    for (var zz = VOID.z0; zz <= VOID.z1; zz += 2) ridgePts.push(new T.Vector3(cx0, VAULT_CROWN, zz));
    ribs.geo(new T.TubeGeometry(new T.CatmullRomCurve3(ridgePts), 24, 0.26, 6, false));
    finish(ribs, 'steelDark', 'atrium');

    // 承保大厅的演讲台（Rostrum）与拉蒂纳钟
    var rx = -8, rz2 = 0;
    conc.cyl(3.6, 3.8, 0.55, 12, rx, 0.55, rz2);
    conc.cyl(3.0, 3.2, 0.45, 12, rx, 1.0, rz2);
    brass.cyl(0.16, 0.16, 1.1, 10, rx, 1.8, rz2);
    brass.cyl(0.42, 0.55, 0.55, 14, rx, 2.5, rz2);
    brass.cyl(0.18, 0.3, 0.22, 12, rx, 2.85, rz2);

    // 大厅中的长桌（示意）
    for (var t = 0; t < 6; t++) {
      var tz = -9 + t * 3.4;
      conc.box(9.5, 0.22, 1.5, 6, 0.95, tz);
      conc.box(0.6, 0.9, 0.6, 1.8, 0.45, tz);
      conc.box(0.6, 0.9, 0.6, 10.2, 0.45, tz);
    }

    finish(conc, 'concrete', 'atrium');
    finish(steel, 'steel', 'atrium');
    finish(glass, 'glass', 'atrium', { shadow: false });
    finish(brass, 'brass', 'atrium');
    finish(lamp, 'lamp', 'atrium', { shadow: false });

    // 室内暖光
    var pl1 = new T.PointLight(0xffd9a6, 900, 70, 2);
    pl1.position.set(-8, 16, 0);
    scene.add(pl1);
    var pl2 = new T.PointLight(0xffcf98, 500, 55, 2);
    pl2.position.set(-8, 5, 4);
    scene.add(pl2);
  }

  /* 扶梯（中庭中部） */
  function buildEscalators() {
    var st = MB(), gl = MB(), gr = MB();
    function flight(x0, z0, x1, z1, y0, y1) {
      var dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      var ang = Math.atan2(dz, dx);
      var steps = Math.round(len / 0.9);
      for (var i = 0; i < steps; i++) {
        var t = (i + 0.5) / steps;
        var px = x0 + dx * t, pz = z0 + dz * t, py = y0 + (y1 - y0) * t;
        var g = new T.BoxGeometry(len / steps + 0.05, 0.35, 2.0);
        g.rotateY(-ang); g.translate(px, py, pz);
        st.parts.push(g);
      }
      // 梯段斜梁 + 玻璃栏板
      var mid = new T.Vector3((x0 + x1) / 2, (y0 + y1) / 2 - 0.5, (z0 + z1) / 2);
      var beam = new T.BoxGeometry(len, 0.7, 2.6);
      beam.rotateZ(Math.atan2(y1 - y0, len));
      beam.rotateY(-ang);
      beam.translate(mid.x, mid.y, mid.z);
      st.parts.push(beam);
      for (var s = -1; s <= 1; s += 2) {
        var bg = new T.BoxGeometry(len, 1.05, 0.1);
        bg.rotateZ(Math.atan2(y1 - y0, len));
        bg.rotateY(-ang);
        var off = new T.Vector3(0, 0, s * 1.25).applyAxisAngle(new T.Vector3(0, 1, 0), -ang);
        bg.translate(mid.x + off.x, mid.y + 0.8, mid.z + off.z);
        gl.parts.push(bg);
      }
    }
    flight(-16, -10, 2, -2, GALLERY_Y[0], GALLERY_Y[1]);
    flight(-16, -2, 2, 6, GALLERY_Y[1], GALLERY_Y[2]);
    // 扶梯末端楼板连接
    gr.box(4, 0.4, 4, 3, GALLERY_Y[1] - 0.2, -2);
    finish(st, 'steelDark', 'stairs');
    finish(gl, 'glass', 'stairs', { shadow: false });
    finish(gr, 'concreteDark', 'stairs');
  }

  /* ---------------- 外置服务塔 ---------------- */
  var TOWERS = [
    { x: -49.5, z: -16, h: 46, face: 'w', accent: 0 },
    { x: -49.5, z: 12, h: 40, face: 'w', accent: 2 },
    { x: -30, z: -29.5, h: 34, face: 'n', accent: 3 },
    { x: -2, z: -29.5, h: 30, face: 'n', accent: 1 },
    { x: 22, z: -29.5, h: 40, face: 'n', accent: 4 },
    { x: 41.5, z: -8, h: 58, face: 'e', accent: 5 },
    { x: 41.5, z: 26, h: 50, face: 'e', accent: 7 },
    { x: 6, z: 37.5, h: 36, face: 's', accent: 6 }
  ];

  function towerOuter(t) {
    if (t.face === 'w') return { nx: -1, nz: 0 };
    if (t.face === 'e') return { nx: 1, nz: 0 };
    if (t.face === 'n') return { nx: 0, nz: -1 };
    return { nx: 0, nz: 1 };
  }

  function buildTowers() {
    var steel = MB(), acc = MB(), dark = MB(), grime = MB();
    TOWERS.forEach(function (t, idx) {
      var w = 7, d = 7, h = t.h;
      var out = towerOuter(t);
      // 四面围护：外侧留出 3m 宽的观察缝，露出内部设备
      var slot = 3.0;
      if (out.nx === -1) {
        steel.box(0.4, h, d, t.x - w / 2, h / 2, t.z);
        steel.box(0.4, h, (d - slot) / 2, t.x + w / 2, h / 2, t.z - (d + slot) / 4);
        steel.box(0.4, h, (d - slot) / 2, t.x + w / 2, h / 2, t.z + (d + slot) / 4);
        steel.box(w, h, 0.4, t.x, h / 2, t.z - d / 2);
        steel.box(w, h, 0.4, t.x, h / 2, t.z + d / 2);
      } else if (out.nx === 1) {
        steel.box(0.4, h, d, t.x + w / 2, h / 2, t.z);
        steel.box(0.4, h, (d - slot) / 2, t.x - w / 2, h / 2, t.z - (d + slot) / 4);
        steel.box(0.4, h, (d - slot) / 2, t.x - w / 2, h / 2, t.z + (d + slot) / 4);
        steel.box(w, h, 0.4, t.x, h / 2, t.z - d / 2);
        steel.box(w, h, 0.4, t.x, h / 2, t.z + d / 2);
      } else if (out.nz === -1) {
        steel.box(w, h, 0.4, t.x, h / 2, t.z - d / 2);
        steel.box((w - slot) / 2, h, 0.4, t.x - (w + slot) / 4, h / 2, t.z + d / 2);
        steel.box((w - slot) / 2, h, 0.4, t.x + (w + slot) / 4, h / 2, t.z + d / 2);
        steel.box(0.4, h, d, t.x - w / 2, h / 2, t.z);
        steel.box(0.4, h, d, t.x + w / 2, h / 2, t.z);
      } else {
        steel.box(w, h, 0.4, t.x, h / 2, t.z + d / 2);
        steel.box((w - slot) / 2, h, 0.4, t.x - (w + slot) / 4, h / 2, t.z - d / 2);
        steel.box((w - slot) / 2, h, 0.4, t.x + (w + slot) / 4, h / 2, t.z - d / 2);
        steel.box(0.4, h, d, t.x - w / 2, h / 2, t.z);
        steel.box(0.4, h, d, t.x + w / 2, h / 2, t.z);
      }
      // 彩色设备模块（功能配色，示意）
      var a = TOWERS[idx].accent;
      for (var m = 0; m < 5; m++) {
        var my = 3 + m * (h - 6) / 5;
        var mx = t.x + (idx % 2 ? 1.6 : -1.6) * (1 + (m % 2));
        var mz = t.z + (out.nz !== 0 ? 0 : 1.6);
        var g = new T.BoxGeometry(out.nz !== 0 ? 2.6 : 0.35, 1.8, out.nz !== 0 ? 0.35 : 2.6);
        g.translate(mx, my, mz);
        acc.parts.push(g);
      }
      // 塔顶清洗吊车
      dark.cyl(0.28, 0.28, 6.5, 10, t.x, h + 3.2, t.z);
      var jib = new T.BoxGeometry(9.5, 0.45, 0.7);
      jib.translate(t.x, h + 6.2, t.z);
      dark.parts.push(jib);
      dark.box(1.8, 1.6, 1.8, t.x, h + 6.0, t.z);
      dark.cyl(0.08, 0.08, 3.4, 6, t.x + 4.2, h + 4.4, t.z);
      // 塔身接缝积灰
      for (var f = 1; f < Math.floor(h / FH); f++) {
        var yy = f * FH;
        if (out.nz !== 0) grime.box(7, 0.24, 0.6, t.x, yy, t.z + out.nz * 3.4);
        else grime.box(0.6, 0.24, 7, t.x + out.nx * 3.4, yy, t.z);
      }
      // 角部流挂积灰
      var streak = MB();
      streak.box(0.12, h * 0.92, 2.2, t.x + (out.nx !== 0 ? out.nx * 3.5 : 2.2), h * 0.46, t.z + (out.nz !== 0 ? out.nz * 3.5 : -2.2));
      var sm = finish(streak, 'streak', 'towers', { shadow: false, grime: true });
      if (sm) sm.material.alphaMap.repeat.set(1, Math.max(1, h / 20));
    });
    finish(steel, 'steel', 'towers');
    finish(acc, 'acc0', 'towers');
    // 彩色模块使用各自颜色 -> 分组构建
    // (acc0..acc7 各自独立材质：拆成多个 mesh)
    finish(dark, 'steelDark', 'towers');
    finish(grime, 'grime', 'towers', { grime: true, shadow: false });
  }

  /* 彩色模块需要逐色分材质，重新以每色一组构建 */
  function buildAccentModules() {
    var perColor = {};
    TOWERS.forEach(function (t, idx) {
      var out = towerOuter(t);
      var a = 'acc' + t.accent;
      perColor[a] = perColor[a] || MB();
      for (var m = 0; m < 5; m++) {
        var my = 3 + m * (t.h - 6) / 5;
        var mx = t.x + (idx % 2 ? 1.7 : -1.7);
        var mz = t.z + (out.nz !== 0 ? 0 : 1.7);
        var g = new T.BoxGeometry(out.nz !== 0 ? 2.8 : 0.4, 1.9, out.nz !== 0 ? 0.4 : 2.8);
        g.translate(mx, my, mz);
        perColor[a].parts.push(g);
      }
    });
    Object.keys(perColor).forEach(function (k) { finish(perColor[k], k, 'towers'); });
  }

  /* ---------------- 外置电梯（玻璃井道） ---------------- */
  var LIFTS = [
    { x: -47.6, z: -2, h: 44, w: 3.2, d: 3.2 },
    { x: -47.6, z: 24, h: 36, w: 3.2, d: 3.2 },
    { x: 39.6, z: 4, h: 52, w: 3.2, d: 3.2 },
    { x: 39.6, z: 34, h: 46, w: 3.2, d: 3.2 },
    { x: -14, z: 35.6, h: 30, w: 3.2, d: 3.2 },
    { x: 18, z: 35.6, h: 34, w: 3.2, d: 3.2 }
  ];

  function buildLiftShaft(x, z, h, w, d, animatedCar) {
    var glass = MB(), steel = MB();
    // 玻璃井道（四面）
    glass.box(w, h, 0.16, x, h / 2, z - d / 2);
    glass.box(w, h, 0.16, x, h / 2, z + d / 2);
    glass.box(0.16, h, d, x - w / 2, h / 2, z);
    glass.box(0.16, h, d, x + w / 2, h / 2, z);
    // 导轨
    steel.box(0.22, h, 0.22, x - w / 2 + 0.35, h / 2, z - d / 2 + 0.35);
    steel.box(0.22, h, 0.22, x + w / 2 - 0.35, h / 2, z - d / 2 + 0.35);
    steel.box(0.22, h, 0.22, x - w / 2 + 0.35, h / 2, z + d / 2 - 0.35);
    steel.box(0.22, h, 0.22, x + w / 2 - 0.35, h / 2, z + d / 2 - 0.35);
    // 机房顶
    steel.box(w + 0.6, 0.8, d + 0.6, x, h + 0.4, z);
    steel.box(w * 0.5, 1.2, 0.8, x, h + 1.4, z);
    finish(glass, 'glass', 'lifts', { shadow: false });
    finish(steel, 'steelDark', 'lifts');
    if (animatedCar) {
      var car = MB();
      car.box(w - 0.9, 0.25, d - 0.9, 0, 0, 0);
      car.box(w - 0.9, 0.18, d - 0.9, 0, 2.6, 0);
      var cg = MB();
      cg.box(w - 1.0, 2.3, 0.1, 0, 1.4, -d / 2 + 0.6);
      cg.box(w - 1.0, 2.3, 0.1, 0, 1.4, d / 2 - 0.6);
      var carMesh = new T.Mesh(car.build(), M('steel', 'lifts'));
      addMesh(carMesh, 'lifts');
      var cgMesh = new T.Mesh(cg.build(), M('glass', 'lifts'));
      addMesh(cgMesh, 'lifts', { shadow: false });
      carMesh.position.set(x, 2, z);
      cgMesh.position.set(x, 2, z);
      animated.push({ obj: carMesh, obj2: cgMesh, x: x, z: z, h: h, phase: Math.random() * 6.28, speed: 0.55 + Math.random() * 0.5 });
    }
  }

  function buildLifts() {
    LIFTS.forEach(function (l, i) { buildLiftShaft(l.x, l.z, l.h, l.w, l.d, true); });
    // 塔内电梯
    var inTower = [TOWERS[0], TOWERS[1], TOWERS[2], TOWERS[4], TOWERS[5], TOWERS[6]];
    inTower.forEach(function (t, i) {
      var out = towerOuter(t);
      var lx = t.x - out.nx * 1.6, lz = t.z - out.nz * 1.6;
      buildLiftShaft(lx, lz, t.h - 3, 2.8, 2.8, true);
    });
  }

  /* ---------------- 外置楼梯 ---------------- */
  function buildStairs() {
    var st = MB(), gl = MB(), gr = MB();
    function stairTower(x, z, h, w, d) {
      var flights = Math.floor(h / FH);
      for (var f = 0; f < flights; f++) {
        var y0 = f * FH;
        var dir = f % 2 === 0 ? 1 : -1;
        var steps = 14;
        var rise = FH / steps, run = 0.30;
        for (var s = 0; s < steps; s++) {
          var g = new T.BoxGeometry(run, 0.16, w);
          g.translate(dir * (s - steps / 2) * run, y0 + (s + 1) * rise, 0);
          st.parts.push(g);
        }
        // 斜梁
        var ang = Math.atan2(FH, steps * run) * dir;
        var beam = new T.BoxGeometry(steps * run + 0.3, 0.4, w);
        beam.rotateZ(ang);
        beam.translate(0, y0 + FH / 2, 0);
        st.parts.push(beam);
        // 休息平台
        var land = new T.BoxGeometry(1.6, 0.2, w);
        land.translate(dir * (steps * run / 2 + 0.8), y0 + FH, 0);
        st.parts.push(land);
        // 玻璃栏板
        var bg = new T.BoxGeometry(steps * run, 1.0, 0.1);
        bg.rotateZ(ang);
        bg.translate(0, y0 + FH / 2 + 0.7, w / 2);
        gl.parts.push(bg);
      }
      // 井道玻璃
      gl.box(0.12, h, d, x - w / 2, h / 2, z);
      gl.box(0.12, h, d, x + w / 2, h / 2, z);
      gl.box(w, h, 0.12, x, h / 2, z - d / 2);
      gl.box(w, h, 0.12, x, h / 2, z + d / 2);
    }
    TOWERS.forEach(function (t) {
      var out = towerOuter(t);
      var sx = t.x - out.nx * 1.4, sz = t.z - out.nz * 1.4;
      var m = MB(), g2 = MB();
      // 单塔楼梯（合并进同一 MB 需要平移，这里单独构建并整体平移）
      var flights = Math.floor((t.h - 4) / FH);
      for (var f = 0; f < flights; f++) {
        var y0 = f * FH + 2;
        var dir = f % 2 === 0 ? 1 : -1;
        var steps = 14, rise = FH / steps, run = 0.30;
        for (var s = 0; s < steps; s++) {
          var g = new T.BoxGeometry(run, 0.16, 2.2);
          g.translate(dir * (s - steps / 2) * run, y0 + (s + 1) * rise, 0);
          st.parts.push(g);
        }
        var ang = Math.atan2(FH, steps * run) * dir;
        var beam = new T.BoxGeometry(steps * run + 0.3, 0.4, 2.2);
        beam.rotateZ(ang); beam.translate(0, y0 + FH / 2, 0);
        st.parts.push(beam);
        var bg = new T.BoxGeometry(steps * run, 1.0, 0.1);
        bg.rotateZ(ang); bg.translate(0, y0 + FH / 2 + 0.7, 1.1);
        gl.parts.push(bg);
      }
      // 平移整段到塔位
      var shift = function (arr) { };
      st.parts[st.parts.length - 1] && 0;
      // 上面循环生成的是局部坐标 -> 统一平移
      for (var p = st.parts.length - flights * (steps + 2); p < st.parts.length; p++) {
        st.parts[p].translate(sx, 0, sz);
      }
      for (var q = gl.parts.length - flights; q < gl.parts.length; q++) {
        gl.parts[q].translate(sx, 0, sz);
      }
      // 塔内玻璃井道
      g2.box(0.12, t.h - 2, 2.6, sx - 1.2, (t.h - 2) / 2 + 2, sz);
      g2.box(0.12, t.h - 2, 2.6, sx + 1.2, (t.h - 2) / 2 + 2, sz);
      g2.box(2.6, t.h - 2, 0.12, sx, (t.h - 2) / 2 + 2, sz - 1.2);
      g2.box(2.6, t.h - 2, 0.12, sx, (t.h - 2) / 2 + 2, sz + 1.2);
      st.parts.push.apply(st.parts, g2.parts);
    });
    finish(st, 'steelDark', 'stairs');
    finish(gl, 'glass', 'stairs', { shadow: false });
    finish(gr, 'concreteDark', 'stairs');
  }

  /* ---------------- 管道 / 风管 ---------------- */
  function buildDucts() {
    var duct = MB(), pipe = MB(), flange = MB(), grime = MB(), acc = MB();
    // 东立面竖向矩形风管
    [ -12, -6, 2 ].forEach(function (z, i) {
      var x = 38.9;
      duct.box(1.1, 54, 1.1, x, 27, z);
      for (var f = 1; f < 13; f++) {
        var y = f * FH;
        flange.box(1.5, 0.35, 1.5, x, y, z);
        grime.box(1.62, 0.5, 1.62, x, y, z);
      }
    });
    // 西立面竖向风管
    [-18, 6].forEach(function (z) {
      duct.box(1.0, 38, 1.0, -46.9, 19, z);
      for (var f = 1; f < 9; f++) {
        var y = f * FH;
        flange.box(1.4, 0.3, 1.4, -46.9, y, z);
        grime.box(1.5, 0.46, 1.5, -46.9, y, z);
      }
    });
    // 管道束（多色）
    var pipeColors = ['acc2', 'acc0', 'acc3', 'acc1'];
    pipeColors.forEach(function (kind, i) {
      var mb = MB();
      var x = -45.9 + i * 0.62, z = 20;
      mb.cyl(0.26, 0.26, 34, 12, x, 17, z);
      for (var f = 1; f < 8; f++) {
        var y = f * FH;
        mb.cyl(0.34, 0.34, 0.3, 12, x, y, z);
      }
      finish(mb, kind, 'ducts');
    });
    // 塔顶横向联络风管
    TOWERS.forEach(function (t) {
      var out = towerOuter(t);
      var y = t.h - 4;
      if (out.nx === -1) duct.box(3.6, 1.4, 1.4, t.x + 1.8, y, t.z);
      if (out.nx === 1) duct.box(3.6, 1.4, 1.4, t.x - 1.8, y, t.z);
      if (out.nz === -1) duct.box(1.4, 1.4, 3.6, t.x, y, t.z + 1.8);
      if (out.nz === 1) duct.box(1.4, 1.4, 3.6, t.x, y, t.z - 1.8);
      flange.box(1.7, 1.7, 1.7, t.x, y, t.z);
      grime.box(1.85, 1.85, 1.85, t.x, y, t.z);
    });
    // 中庭层大直径圆形风管
    duct.cyl(0.95, 0.95, 26, 16, -8, 24, -13, 'z');
    duct.cyl(0.95, 0.95, 26, 16, -8, 24, 13, 'z');
    for (var i2 = 0; i2 < 5; i2++) {
      flange.cyl(1.15, 1.15, 0.3, 16, -8, 24, -13 + i2 * 6.5, 'z');
    }
    // 塔内彩色竖向管道
    TOWERS.forEach(function (t) {
      var mb = MB();
      var out = towerOuter(t);
      var px = t.x + (out.nz !== 0 ? 1.9 : 0), pz = t.z + (out.nz !== 0 ? 0 : 1.9);
      mb.cyl(0.3, 0.3, t.h - 4, 10, px, (t.h - 4) / 2 + 2, pz);
      finish(mb, 'acc' + t.accent, 'ducts');
    });
    finish(duct, 'steelDark', 'ducts');
    finish(flange, 'steel', 'ducts');
    finish(grime, 'grime', 'ducts', { grime: true, shadow: false });
    finish(acc, 'steel', 'ducts');
  }

  /* ---------------- 场地与城市背景 ---------------- */
  function buildSite() {
    var ground = new T.Mesh(new T.PlaneGeometry(900, 900), baseMats.asphalt);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    scene.add(ground);
    var gt = groundTex; gt.repeat.set(3, 3);
    baseMats.asphalt.map = gt;
    baseMats.asphalt.needsUpdate = true;

    var ctx = MB();
    var ctxData = [
      [-120, -40, 40, 60, 70], [-90, 90, 30, 40, 55], [40, -140, 50, 40, 80],
      [110, -20, 36, 50, 60], [90, 80, 44, 36, 50], [-40, -130, 40, 40, 45],
      [140, 60, 30, 44, 62], [-150, 30, 34, 44, 48], [10, 140, 60, 36, 40], [-60, 150, 36, 40, 34]
    ];
    ctxData.forEach(function (c) { ctx.box(c[2], c[4], c[3], c[0], c[4] / 2, c[1]); });
    finish(ctx, 'context', 'site', { shadow: false });
  }

  /* ---------------- 标注 ---------------- */
  function addLabel(text, pos, group) {
    var el = document.createElement('div');
    el.className = 'lbl';
    el.innerHTML = '<span class="dot"></span><span class="txt"></span>';
    el.querySelector('.txt').textContent = text;
    labelsEl.appendChild(el);
    labels.push({ el: el, pos: v3(pos), group: group, shown: true });
  }
  function buildLabels() {
    addLabel('中庭 · 承保大厅', [-8, 6, 8], 'atrium');
    addLabel('筒形玻璃穹顶', [-8, 39, 0], 'atrium');
    addLabel('拉蒂纳钟', [-8, 3.2, 0], 'atrium');
    addLabel('外置电梯井', [41.5, 34, -8], 'lifts');
    addLabel('玻璃电梯轿厢', [39.6, 26, 4], 'lifts');
    addLabel('外置楼梯间', [-49.5, 24, 12], 'stairs');
    addLabel('服务塔', [-49.5, 42, -16], 'towers');
    addLabel('塔顶清洗吊车', [41.5, 64, -8], 'towers');
    addLabel('空调风管', [38.9, 22, -6], 'ducts');
    addLabel('管道束', [-45.9, 20, 20], 'ducts');
    addLabel('1928 年入口立面', [-30, 12, -27], 'massing');
  }

  /* ---------------- 光照与环境 ---------------- */
  function buildEnvironment() {
    var skyMat = new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new T.Color(0x070a10) },
        hor: { value: new T.Color(0x33424f) },
        bot: { value: new T.Color(0x0d1116) }
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vP; uniform vec3 top; uniform vec3 hor; uniform vec3 bot; void main(){ float h = normalize(vP).y; vec3 c = mix(hor, bot, smoothstep(0.0,-0.35,h)); c = mix(c, top, smoothstep(0.0,0.7,h)); gl_FragColor = vec4(c,1.0); }'
    });
    var sky = new T.Mesh(new T.SphereGeometry(700, 32, 20), skyMat);
    sky.frustumCulled = false;
    scene.add(sky);

    // 环境反射（不锈钢/玻璃）
    var envScene = new T.Scene();
    var envSky = new T.Mesh(new T.SphereGeometry(60, 24, 16), new T.ShaderMaterial({
      side: T.BackSide,
      uniforms: { top: { value: new T.Color(0x9fc4e0) }, hor: { value: new T.Color(0x5d6f7c) }, bot: { value: new T.Color(0x30363c) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vP; uniform vec3 top; uniform vec3 hor; uniform vec3 bot; void main(){ float h = normalize(vP).y; vec3 c = mix(hor, bot, smoothstep(0.0,-0.4,h)); c = mix(c, top, smoothstep(0.0,0.8,h)); gl_FragColor = vec4(c,1.0); }'
    }));
    envScene.add(envSky);
    var sun = new T.Mesh(new T.SphereGeometry(3.4, 16, 12), new T.MeshBasicMaterial({ color: 0xfff6e2 }));
    sun.position.set(26, 34, 18);
    envScene.add(sun);
    var pmrem = new T.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    var rt = pmrem.fromScene(envScene, 0.03);
    scene.environment = rt.texture;
    pmrem.dispose();

    scene.add(new T.HemisphereLight(0x9db6c9, 0x14181d, 0.65));
    var sunL = new T.DirectionalLight(0xfff1dc, 2.4);
    sunL.position.set(120, 170, 95);
    sunL.castShadow = true;
    sunL.shadow.mapSize.set(2048, 2048);
    var sc = sunL.shadow.camera;
    sc.left = -110; sc.right = 110; sc.top = 130; sc.bottom = -40; sc.near = 20; sc.far = 460;
    sunL.shadow.bias = -0.0007;
    sunL.shadow.normalBias = 0.7;
    scene.add(sunL);
    scene.add(sunL.target);
    sunL.target.position.set(0, 20, 0);
    var fill = new T.DirectionalLight(0x8fb0d4, 0.55);
    fill.position.set(-140, 80, -120);
    scene.add(fill);
  }

  /* ---------------- 构建场景 ---------------- */
  buildEnvironment();
  buildSite();
  buildMassing();
  buildHeritageFacade();
  buildAtrium();
  buildEscalators();
  buildTowers();
  buildAccentModules();
  buildLifts();
  buildStairs();
  buildDucts();
  buildLabels();

  // 建筑体量包围盒（用于取景与遮挡检查）
  var buildingBox = new T.Box3();
  Object.keys(groupMeshes).forEach(function (g) {
    if (g === 'site') return;
    groupMeshes[g].forEach(function (m) { buildingBox.expandByObject(m); });
  });
  var buildingSphere = buildingBox.getBoundingSphere(new T.Sphere());

  /* ---------------- 状态 ---------------- */
  var state = {
    view: 'overview',
    comp: 'all',
    cut: false,
    labels: true,
    grime: true,
    focus: null
  };
  var FOCUS_GROUPS = {
    all: null,
    towers: ['towers'],
    stairs: ['stairs'],
    lifts: ['lifts'],
    ducts: ['ducts']
  };

  /* 构件显隐 / 淡出 */
  var fade = {};   // group -> 当前系数
  var fadeTarget = {};
  function setFocus(comp) {
    state.comp = comp;
    var focus = FOCUS_GROUPS[comp];
    state.focus = focus;
    Object.keys(groupMeshes).forEach(function (g) {
      if (g === 'site') return;
      fadeTarget[g] = (!focus || focus.indexOf(g) >= 0) ? 1 : 0.1;
    });
    // 构件焦点同时切到对应视角更合适（仅在用户点击构件时）
    if (comp === 'towers') applyView('towers');
    else if (comp === 'stairs') applyView('towers');
    else if (comp === 'lifts') applyView('towers');
    else if (comp === 'ducts') applyView('facade');
    else applyView(state.view);
  }
  function applyFade() {
    Object.keys(groupMeshes).forEach(function (g) {
      if (g === 'site') return;
      var cur = fade[g] === undefined ? 1 : fade[g];
      var tgt = fadeTarget[g] === undefined ? 1 : fadeTarget[g];
      if (Math.abs(cur - tgt) < 0.001) { fade[g] = tgt; }
      else fade[g] = cur + (tgt - cur) * 0.14;
      var k = fade[g];
      groupMeshes[g].forEach(function (m) {
        var mat = m.material;
        mat.opacity = mat.userData.baseOpacity * k;
        var dw = mat.userData.baseDepthWrite;
        mat.depthWrite = k > 0.985 ? dw : false;
        m.visible = k > 0.02;
      });
    });
  }

  /* ---------------- 相机 ---------------- */
  var VIEWS = {
    overview: { tgt: [-4, 26, 4], dir: [0.78, 0.40, 0.62], fov: 38, fit: buildingSphere.radius * 0.98 },
    facade: { tgt: [-2, 24, 20], dir: [0.30, 0.20, 0.93], fov: 34, fit: 40 },
    atrium: { tgt: [-9, 24, -2], dir: [0.16, -0.10, 0.98], fov: 64, dist: 20 },
    towers: { tgt: [26, 32, 4], dir: [0.62, 0.26, 0.74], fov: 32, fit: 34 },
    plan: { tgt: [-2, 6, 4], dir: [0.02, 0.99, 0.10], fov: 42, fit: buildingSphere.radius * 1.05 }
  };

  var cam = {
    tgt: new T.Vector3(), tgtGoal: new T.Vector3(),
    theta: 0, phi: 1.0, radius: 180,
    tTheta: 0, tPhi: 1.0, tRadius: 180,
    fov: 40, fovGoal: 40
  };
  var flight = null;

  function contentFraction() {
    var dockH = dockEl.getBoundingClientRect().height;
    var topH = 92;
    var h = window.innerHeight;
    var avail = Math.max(160, h - dockH - topH);
    return clamp(avail / h, 0.35, 1);
  }
  function fitDistance(radius, fovDeg, aspect, frac) {
    var vHalf = Math.atan(Math.tan(fovDeg * DEG / 2) * frac);
    var hHalf = Math.atan(Math.tan(fovDeg * DEG / 2) * aspect);
    var half = Math.min(vHalf, hHalf);
    return radius / Math.sin(half) * 1.04;
  }
  function viewDistance(v) {
    if (v.dist) return v.dist;
    if (!v.fit) return 120;
    return fitDistance(v.fit, v.fov, camera.aspect, contentFraction());
  }
  function setSphericalFromCamera() {
    var off = new T.Vector3().subVectors(camera.position, cam.tgt);
    var sph = new T.Spherical().setFromVector3(off);
    cam.theta = cam.tTheta = sph.theta;
    cam.phi = cam.tPhi = sph.phi;
    cam.radius = cam.tRadius = sph.radius;
  }
  function applyView(name, opts) {
    opts = opts || {};
    var v = VIEWS[name];
    if (!v) return;
    state.view = name;
    var tgt = v3(v.tgt);
    var dir = v3(v.dir).normalize();
    var dist = viewDistance(v);
    var pos = tgt.clone().add(dir.multiplyScalar(dist));
    if (opts.fromFacade) {
      // 由外立面飞入中庭：先穿过入口，再进入井内
      var mid = new T.Vector3(0, 11, 26);
      var midTgt = new T.Vector3(-6, 18, 4);
      var last = new T.Vector3(-4, 6, 10);
      var lastTgt = new T.Vector3(-9, 28, -3);
      startFlight([
        { pos: camera.position.clone(), tgt: cam.tgt.clone(), fov: camera.fov },
        { pos: mid, tgt: midTgt, fov: 50 },
        { pos: last, tgt: lastTgt, fov: 64 }
      ], 2600);
      syncChips();
      return;
    }
    if (opts.smooth === false) {
      camera.position.copy(pos); cam.tgt.copy(tgt); cam.tgtGoal.copy(tgt);
      cam.fov = cam.fovGoal = v.fov;
      setSphericalFromCamera();
      camera.updateProjectionMatrix();
    } else {
      startFlight([{ pos: pos, tgt: tgt, fov: v.fov }], 1200);
    }
    syncChips();
  }
  function startFlight(keys, dur) {
    flight = { keys: keys, t: 0, dur: dur };
  }
  function updateFlight(dt) {
    if (!flight) return;
    flight.t += dt * 1000;
    var p = clamp(flight.t / flight.dur, 0, 1);
    var e = smoother(p);
    var n = flight.keys.length - 1;
    var seg = Math.min(n - 1, Math.floor(e * n));
    var local = e * n - seg;
    var k0 = flight.keys[seg], k1 = flight.keys[Math.min(n, seg + 1)];
    camera.position.lerpVectors(k0.pos, k1.pos, local);
    cam.tgt.lerpVectors(k0.tgt, k1.tgt, local);
    camera.fov = lerp(k0.fov, k1.fov, local);
    camera.updateProjectionMatrix();
    camera.lookAt(cam.tgt);
    if (p >= 1) {
      cam.tgtGoal.copy(cam.tgt);
      setSphericalFromCamera();
      flight = null;
    }
  }

  /* ---------------- 轨道交互 ---------------- */
  var pointers = {}, lastPinch = 0;
  var dragMode = null, lastX = 0, lastY = 0;
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    canvas.classList.add('dragging');
    if (Object.keys(pointers).length === 1) {
      dragMode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
      lastX = e.clientX; lastY = e.clientY;
    } else if (Object.keys(pointers).length === 2) {
      dragMode = 'pinch';
      var pts = Object.keys(pointers).map(function (k) { return pointers[k]; });
      lastPinch = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    flight = null;
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!pointers[e.pointerId]) return;
    pointers[e.pointerId].x = e.clientX; pointers[e.pointerId].y = e.clientY;
    if (dragMode === 'orbit') {
      var dx = e.clientX - lastX, dy = e.clientY - lastY;
      cam.tTheta -= dx * 0.005;
      cam.tPhi = clamp(cam.tPhi - dy * 0.005, 0.12, 1.55);
      lastX = e.clientX; lastY = e.clientY;
    } else if (dragMode === 'pan') {
      var dx2 = e.clientX - lastX, dy2 = e.clientY - lastY;
      panBy(dx2, dy2);
      lastX = e.clientX; lastY = e.clientY;
    } else if (dragMode === 'pinch') {
      var ks = Object.keys(pointers);
      if (ks.length >= 2) {
        var a = pointers[ks[0]], b = pointers[ks[1]];
        var d = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastPinch > 0) cam.tRadius = clamp(cam.tRadius * (lastPinch / Math.max(1, d)), 14, 460);
        lastPinch = d;
        panBy((a.x + b.x) / 2 - lastX, (a.y + b.y) / 2 - lastY);
        lastX = (a.x + b.x) / 2; lastY = (a.y + b.y) / 2;
      }
    }
  });
  function endPointer(e) {
    delete pointers[e.pointerId];
    if (Object.keys(pointers).length === 0) { dragMode = null; canvas.classList.remove('dragging'); }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    flight = null;
    cam.tRadius = clamp(cam.tRadius * (1 + e.deltaY * 0.0012), 14, 460);
  }, { passive: false });

  function panBy(dx, dy) {
    var scale = cam.radius * 0.0016;
    var right = new T.Vector3().setFromMatrixColumn(camera.matrix, 0);
    var up = new T.Vector3().setFromMatrixColumn(camera.matrix, 1);
    cam.tgtGoal.addScaledVector(right, -dx * scale);
    cam.tgtGoal.addScaledVector(up, dy * scale);
    cam.tgtGoal.x = clamp(cam.tgtGoal.x, -140, 140);
    cam.tgtGoal.y = clamp(cam.tgtGoal.y, -6, 110);
    cam.tgtGoal.z = clamp(cam.tgtGoal.z, -140, 140);
  }

  /* ---------------- 底部控制台 ---------------- */
  function syncChips() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-comp]'), function (b) {
      var on = b.dataset.comp === state.comp;
      b.setAttribute('aria-pressed', String(on));
      if (b.dataset.comp === 'all') b.textContent = state.comp === 'all' ? '整栋建筑' : '恢复整栋';
    });
  }
  document.querySelector('.dock-inner').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.view) {
      var v = b.dataset.view;
      if (v === 'atrium') applyView('atrium', { fromFacade: true });
      else applyView(v);
    } else if (b.dataset.comp) {
      setFocus(b.dataset.comp);
    } else if (b.dataset.toggle) {
      var t = b.dataset.toggle;
      if (t === 'cut') {
        state.cut = !state.cut;
        clipPlane.constant = state.cut ? 20 : 1e5;
        b.setAttribute('aria-pressed', String(state.cut));
      } else if (t === 'labels') {
        state.labels = !state.labels;
        b.setAttribute('aria-pressed', String(state.labels));
      } else if (t === 'grime') {
        state.grime = !state.grime;
        grimeMeshes.forEach(function (m) { m.visible = state.grime; });
        b.setAttribute('aria-pressed', String(state.grime));
      }
    }
  });
  window.addEventListener('keydown', function (e) {
    if (e.target && /input|textarea/i.test(e.target.tagName)) return;
    var map = { '1': 'overview', '2': 'facade', '3': 'atrium', '4': 'towers', '5': 'plan' };
    if (map[e.key]) {
      if (map[e.key] === 'atrium') applyView('atrium', { fromFacade: true });
      else applyView(map[e.key]);
    } else if (e.key === 'r' || e.key === 'R') {
      setFocus('all');
    }
  });

  /* ---------------- 尺寸 / 安全取景 ---------------- */
  var viewOffsetY = 0;
  function layout() {
    var w = window.innerWidth, h = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 让模型避开底部控制台
    var dockH = dockEl.getBoundingClientRect().height;
    var shift = clamp(dockH * 0.5, 0, 78);
    if (Math.abs(shift - viewOffsetY) > 0.5) {
      viewOffsetY = shift;
      camera.setViewOffset(w, h, 0, shift, w, h);
    } else {
      camera.setViewOffset(w, h, 0, shift, w, h);
    }
    camera.updateProjectionMatrix();
    // 保持当前视角的取景距离随窗口变化
    var v = VIEWS[state.view];
    if (v && !v.dist && state.view !== 'atrium') {
      var dir = v3(v.dir).normalize();
      var dist = viewDistance(v);
      var tgt = v3(v.tgt);
      cam.tgtGoal.copy(tgt);
      cam.tRadius = cam.radius = dist;
      camera.position.copy(tgt).add(dir.multiplyScalar(dist));
      setSphericalFromCamera();
      camera.updateProjectionMatrix();
    }
  }
  window.addEventListener('resize', layout);
  layout();

  /* ---------------- 渲染循环 ---------------- */
  var frame = 0;
  var monitor = { on: false, samples: [], black: 0, uniform: 0, maxJump: 0, last: null };
  var probeRT = null;
  function probe() {
    if (!probeRT) probeRT = new T.WebGLRenderTarget(48, 30, { minFilter: T.LinearFilter, magFilter: T.LinearFilter });
    var prev = renderer.getRenderTarget();
    renderer.setRenderTarget(probeRT);
    renderer.render(scene, camera);
    var buf = new Uint8Array(48 * 30 * 4);
    renderer.readRenderTargetPixels(probeRT, 0, 0, 48, 30, buf);
    renderer.setRenderTarget(prev);
    var sum = 0, sum2 = 0, min = 255, max = 0;
    for (var i = 0; i < buf.length; i += 4) {
      var l = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
      sum += l; sum2 += l * l;
      if (l < min) min = l;
      if (l > max) max = l;
    }
    var n = 48 * 30;
    var mean = sum / n;
    var std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    if (monitor.on) {
      monitor.samples.push(mean);
      if (monitor.samples.length > 240) monitor.samples.shift();
      if (mean < 3) monitor.black++;
      if (std < 1.2 && mean > 6) monitor.uniform++;
      if (monitor.last !== null) {
        var j = Math.abs(mean - monitor.last);
        if (j > monitor.maxJump) monitor.maxJump = j;
      }
      monitor.last = mean;
    }
    return { mean: mean, min: min, max: max, std: std };
  }

  function updateLabels() {
    var w = window.innerWidth, h = window.innerHeight;
    var dockTop = dockEl.getBoundingClientRect().top;
    for (var i = 0; i < labels.length; i++) {
      var L = labels[i];
      if (!state.labels) { L.el.style.opacity = '0'; continue; }
      var k = (L.group === 'massing' || L.group === 'atrium' || L.group === 'towers' || L.group === 'stairs' || L.group === 'lifts' || L.group === 'ducts')
        ? (fade[L.group] === undefined ? 1 : fade[L.group]) : 1;
      if (k < 0.45) { L.el.style.opacity = '0'; continue; }
      var p = L.pos.clone().project(camera);
      if (p.z > 1) { L.el.style.opacity = '0'; continue; }
      var x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
      if (y > dockTop - 10 || y < 40 || x < 8 || x > w - 8) { L.el.style.opacity = '0'; continue; }
      L.el.style.opacity = '1';
      L.el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + (y - 14).toFixed(1) + 'px,0) translate(-50%,-100%)';
    }
  }

  function animate() {
    requestAnimationFrame(animate);
    var dt = Math.min(clock.getDelta(), 0.05);
    frame++;

    if (flight) {
      updateFlight(dt);
    } else {
      cam.theta += (cam.tTheta - cam.theta) * 0.14;
      cam.phi += (cam.tPhi - cam.phi) * 0.14;
      cam.radius += (cam.tRadius - cam.radius) * 0.12;
      cam.tgt.lerp(cam.tgtGoal, 0.14);
      camera.fov += (cam.fovGoal - camera.fov) * 0.12;
      camera.updateProjectionMatrix();
      var sph = new T.Spherical(cam.radius, cam.phi, cam.theta);
      camera.position.setFromSpherical(sph).add(cam.tgt);
      camera.lookAt(cam.tgt);
    }

    applyFade();

    // 电梯轿厢与吊车动画
    for (var i = 0; i < animated.length; i++) {
      var a = animated[i];
      var s = Math.sin((clock.elapsedTime * a.speed * 0.35) + a.phase);
      var y = 2 + (s * 0.5 + 0.5) * (a.h - 6);
      a.obj.position.y = y; a.obj2.position.y = y;
    }

    updateLabels();
    renderer.render(scene, camera);

    if (monitor.on && frame % 12 === 0) probe();
  }

  /* ---------------- 审计 / 调试接口 ---------------- */
  function projectBox(box) {
    var w = window.innerWidth, h = window.innerHeight;
    var pts = [];
    var mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
    var v = new T.Vector3();
    [[box.min.x, box.min.y, box.min.z], [box.max.x, box.min.y, box.min.z], [box.min.x, box.max.y, box.min.z],
    [box.max.x, box.max.y, box.min.z], [box.min.x, box.min.y, box.max.z], [box.max.x, box.min.y, box.max.z],
    [box.min.x, box.max.y, box.max.z], [box.max.x, box.max.y, box.max.z]].forEach(function (p) {
      v.set(p[0], p[1], p[2]).project(camera);
      var sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
      mnx = Math.min(mnx, sx); mxx = Math.max(mxx, sx);
      mny = Math.min(mny, sy); mxy = Math.max(mxy, sy);
      pts.push({ x: sx, y: sy, z: v.z });
    });
    return { minX: mnx, maxX: mxx, minY: mny, maxY: mxy, points: pts };
  }
  function focusBox() {
    var focus = state.focus;
    var box = new T.Box3();
    var any = false;
    Object.keys(groupMeshes).forEach(function (g) {
      if (g === 'site') return;
      if (focus && focus.indexOf(g) < 0) return;
      groupMeshes[g].forEach(function (m) { box.expandByObject(m); any = true; });
    });
    if (!any) return null;
    return box;
  }
  function audit() {
    var dockRect = dockEl.getBoundingClientRect();
    var all = projectBox(buildingBox);
    var fb = focusBox();
    var f = fb ? projectBox(fb) : null;
    function inter(a, r) {
      if (!a) return 0;
      var ox = Math.min(a.maxX, r.right) - Math.max(a.minX, r.left);
      var oy = Math.min(a.maxY, r.bottom) - Math.max(a.minY, r.top);
      return (ox > 0 && oy > 0) ? ox * oy : 0;
    }
    var dockArea = (r0(), 0);
    function r0() { return 0; }
    var overlapAll = inter(all, dockRect);
    var overlapFocus = f ? inter(f, dockRect) : 0;
    return {
      view: state.view, comp: state.comp,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      dock: { top: dockRect.top, left: dockRect.left, right: dockRect.right, bottom: dockRect.bottom, height: dockRect.height },
      model: { minX: all.minX, maxX: all.maxX, minY: all.minY, maxY: all.maxY },
      focus: f ? { minX: f.minX, maxX: f.maxX, minY: f.minY, maxY: f.maxY } : null,
      overlapAreaAll: overlapAll,
      overlapAreaFocus: overlapFocus,
      focusBelowDock: f ? (f.maxY > dockRect.top) : false,
      programs: renderer.info.programs ? renderer.info.programs.length : -1,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      devicePixelRatio: window.devicePixelRatio
    };
  }

  window.__LLOYDS__ = {
    ready: false,
    views: Object.keys(VIEWS),
    components: Object.keys(FOCUS_GROUPS),
    setView: function (n) { applyView(n); },
    setFocus: function (c) { setFocus(c); },
    toggle: function (t) { var b = document.querySelector('[data-toggle="' + t + '"]'); if (b) b.click(); },
    state: function () { return { view: state.view, comp: state.comp, cut: state.cut, labels: state.labels, grime: state.grime }; },
    audit: audit,
    probe: probe,
    enableMonitor: function (on) { monitor.on = !!on; monitor.samples = []; monitor.black = 0; monitor.uniform = 0; monitor.maxJump = 0; monitor.last = null; },
    flicker: function () {
      var s = monitor.samples;
      if (!s.length) return { samples: 0 };
      var min = Math.min.apply(null, s), max = Math.max.apply(null, s), sum = 0;
      s.forEach(function (v) { sum += v; });
      return { samples: s.length, mean: sum / s.length, min: min, max: max, blackFrames: monitor.black, uniformFrames: monitor.uniform, maxJump: monitor.maxJump };
    },
    buildingBox: function () { return { min: buildingBox.min, max: buildingBox.max, radius: buildingSphere.radius }; }
  };

  /* ---------------- 启动 ---------------- */
  renderer.shadowMap.needsUpdate = true;
  // 初始相机
  var v0 = VIEWS.overview;
  var d0 = viewDistance(v0);
  cam.tgtGoal.copy(v3(v0.tgt)); cam.tgt.copy(v3(v0.tgt));
  cam.radius = cam.tRadius = d0;
  cam.theta = cam.tTheta = Math.atan2(v0.dir[0], v0.dir[2]);
  cam.phi = cam.tPhi = Math.acos(clamp(v0.dir[1], -1, 1));
  cam.fov = cam.fovGoal = v0.fov;
  camera.fov = v0.fov; camera.updateProjectionMatrix();
  camera.position.setFromSpherical(new T.Spherical(cam.radius, cam.phi, cam.theta)).add(cam.tgt);
  camera.lookAt(cam.tgt);

  renderer.render(scene, camera);
  requestAnimationFrame(function () {
    loadingEl.classList.add('gone');
    setTimeout(function () { loadingEl.style.display = 'none'; }, 600);
    window.__LLOYDS__.ready = true;
  });
  animate();

  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    document.getElementById('fatal').style.display = 'flex';
    document.getElementById('fatal').innerHTML = '<div><b>WebGL 上下文丢失</b><br>请刷新页面重新载入模型。</div>';
  });
})();
</script>
</body>
</html>

