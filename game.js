(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const shell = document.getElementById("game-shell");
  const ctx = canvas.getContext("2d");
  const statusEl = document.getElementById("status");
  const nodeScoreEl = document.getElementById("node-score");
  const unitScoreEl = document.getElementById("unit-score");
  const selectedEl = document.getElementById("selected-count");
  const restartEl = document.getElementById("restart");
  const messageEl = document.getElementById("message");

  const TAU = Math.PI * 2;
  const CAPTURED_NODE_HP = 0;
  const GUARD_RADIUS = 28;
  const MAX_UNITS = 900;
  const AI_ENABLED = true;
  const AI_DECISION_INTERVAL = 0.28;
  const AI_HORIZON = 22;
  const AI_AVERAGE_SPEED = ((112 + 146) / 2) * (2 / 3);
  const AI_MIN_NODE_RESERVE = 0;
  const AI_SAFETY_MARGIN = 2;
  const AI_MAX_CANDIDATES = 22;
  const AI_RESPONSE_DELAY = 0.35;
  const AI_EXPANSION_BONUS = 16;
  const AI_MAX_ORDERS = 3;
  const AI_MAX_DEFENSE_ORDERS = 2;
  const AI_EXPANSION_VALUE_WEIGHT = 1.05;
  const AI_EXPANSION_COST_WEIGHT = 1.9;
  const AI_EXPANSION_CONTEST_SCALE = 0.06;
  const AI_ATTACK_VALUE_WEIGHT = 3.6;
  const AI_ATTACK_COST_WEIGHT = 0.45;
  const AI_ATTACK_ADVANTAGE_GATE = 0;
  const AI_ATTACK_ADVANTAGE_WEIGHT = 3.4;
  const AI_ATTACK_NEED_PADDING = 1;
  const AI_PRESSURE_ATTACK_GATE = 0;
  const AI_ORDER_THRESHOLD = 0;
  const AI_FINISH_BIAS = 65;
  const AI_FINISH_OVERKILL = 2;
  const AI_DECISIVE_NODE_LEAD = 2;
  const AI_DECISIVE_UNIT_LEAD = 24;
  const FRIENDLY_STATION_MIN = 11;
  const FRIENDLY_STATION_MAX = 26;
  const FRIENDLY_ARRIVAL_DISTANCE = 5;
  const FRIENDLY_SLOW_RADIUS = 42;
  const FRIENDLY_MIN_SPEED_SCALE = 0.08;
  const GUARD_SLOW_RADIUS = 72;
  const GUARD_ARRIVAL_DISTANCE = 5;
  const GUARD_MIN_SPEED_SCALE = 0.18;
  const GUARD_FORMATION_MAX_SPREAD = 24;
  const GUARD_HOVER_MIN = 2;
  const GUARD_HOVER_MAX = 5;
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  const BASE_PRODUCTION_RATE = 0.32;
  const HP_PRODUCTION_LOG_WEIGHT = 0.24;

  const OWNER = {
    PLAYER: "player",
    AI: "ai",
    NEUTRAL: "neutral",
  };

  const COLORS = {
    player: {
      fill: "#dcefe2",
      line: "#2f7d50",
      unit: "#23633f",
      selected: "#1f8f5a",
      text: "#1f5135",
    },
    ai: {
      fill: "#f2ded9",
      line: "#b84d3d",
      unit: "#993a2e",
      selected: "#b84d3d",
      text: "#743027",
    },
    neutral: {
      fill: "#ece8dc",
      line: "#8d877b",
      unit: "#8d877b",
      selected: "#8d877b",
      text: "#5f5a52",
    },
  };

  const state = {
    width: 0,
    height: 0,
    dpr: 1,
    lastTime: performance.now(),
    nodes: [],
    units: [],
    selected: new Set(),
    nextNodeId: 1,
    nextUnitId: 1,
    phase: "playing",
    ai: {
      elapsed: 0,
      lastOrder: "opening",
    },
    mouse: {
      id: null,
      down: false,
      dragging: false,
      x: 0,
      y: 0,
      startX: 0,
      startY: 0,
      hoverNode: null,
    },
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function rand(min, max) {
    return Math.random() * (max - min) + min;
  }

  function randInt(min, max) {
    return Math.floor(rand(min, max + 1));
  }

  function distance(x1, y1, x2, y2) {
    return Math.hypot(x2 - x1, y2 - y1);
  }

  function getNode(id) {
    return state.nodes.find((node) => node.id === id);
  }

  function nodeRadius(node) {
    if (node.owner === OWNER.NEUTRAL) {
      return clamp(18 + node.captureRequired * 0.55, 20, 32);
    }
    return clamp(18 + Math.sqrt(Math.max(1, node.hp)) * 3.1 + node.hp * 0.08, 22, 58);
  }

  function productionRate(node) {
    if (node.owner === OWNER.NEUTRAL) {
      return 0;
    }
    return productionRateFromHp(node.hp);
  }

  function productionRateFromHp(hp) {
    return BASE_PRODUCTION_RATE + Math.log1p(Math.max(0, hp)) * HP_PRODUCTION_LOG_WEIGHT;
  }

  function maxStationedUnits(node) {
    return Math.round(28 + Math.max(0, node.hp) * 1.6);
  }

  function movementSpeed() {
    return rand(112, 146) * (2 / 3);
  }

  function stationBandPadding() {
    return rand(FRIENDLY_STATION_MIN, FRIENDLY_STATION_MAX);
  }

  function nodeStationPoint(node, angle, padding) {
    const radius = node.radius + padding;
    return {
      x: node.x + Math.cos(angle) * radius,
      y: node.y + Math.sin(angle) * radius,
    };
  }

  function guardFormationOffset(index, count) {
    if (count <= 1) {
      return { x: 0, y: 0 };
    }

    const step = index + 1;
    const radius = Math.min(
      GUARD_FORMATION_MAX_SPREAD,
      Math.sqrt(step / count) * GUARD_FORMATION_MAX_SPREAD,
    );
    const angle = step * GOLDEN_ANGLE;
    return {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    };
  }

  function resetMovementTargets(unit) {
    unit.nodeApproachAngle = null;
    unit.nodeApproachPadding = null;
  }

  function controlledNodeCount(owner) {
    return state.nodes.filter((node) => node.owner === owner).length;
  }

  function unitCount(owner) {
    return state.units.filter((unit) => unit.owner === owner).length;
  }

  function stationedUnitsAt(nodeId, owner) {
    return state.units.filter(
      (unit) =>
        unit.owner === owner &&
        unit.state === "stationed" &&
        unit.nodeId === nodeId,
    );
  }

  function movingUnitsTo(nodeId, owner) {
    return state.units.filter(
      (unit) =>
        unit.owner === owner &&
        unit.state === "moving" &&
        unit.targetId === nodeId,
    );
  }

  function isSelectableUnit(unit) {
    return (
      unit.owner === OWNER.PLAYER &&
      (unit.state === "stationed" ||
        unit.state === "moving" ||
        unit.state === "guarding")
    );
  }

  function removeUnit(unit) {
    const id = typeof unit === "number" ? unit : unit.id;
    const index = state.units.findIndex((candidate) => candidate.id === id);
    if (index !== -1) {
      state.units.splice(index, 1);
    }
    state.selected.delete(id);
  }

  function syncNodeRadius(node) {
    node.radius = nodeRadius(node);
  }

  function resize() {
    const oldWidth = state.width;
    const oldHeight = state.height;
    state.width = Math.max(320, window.innerWidth);
    state.height = Math.max(420, window.innerHeight);
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    canvas.style.width = `${state.width}px`;
    canvas.style.height = `${state.height}px`;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    if (oldWidth > 0 && oldHeight > 0 && state.nodes.length) {
      const sx = state.width / oldWidth;
      const sy = state.height / oldHeight;
      state.nodes.forEach((node) => {
        node.x *= sx;
        node.y *= sy;
      });
      state.units.forEach((unit) => {
        unit.x *= sx;
        unit.y *= sy;
      });
    }
  }

  function createNode(owner, x, y, options = {}) {
    const hp = owner === OWNER.NEUTRAL ? 0 : (options.hp ?? randInt(8, 16));
    const captureRequired =
      owner === OWNER.NEUTRAL
        ? (options.captureRequired ?? randInt(0, 80))
        : 0;
    const node = {
      id: state.nextNodeId++,
      owner,
      x,
      y,
      hp,
      captureRequired,
      captureRemaining: captureRequired,
      radius: 24,
      production: 0,
      flash: 0,
      seed: Math.random() * TAU,
    };
    syncNodeRadius(node);
    state.nodes.push(node);
    return node;
  }

  function findNodeSpot(region, radius) {
    const topSafe = state.height < 620 ? 106 : 116;
    const xMin = state.width * region.x0;
    const xMax = state.width * region.x1;
    const yMin = Math.max(topSafe, state.height * region.y0);
    const yMax = state.height * region.y1;

    for (let attempt = 0; attempt < 180; attempt += 1) {
      const x = rand(xMin, xMax);
      const y = rand(yMin, yMax);
      const clear = state.nodes.every(
        (node) => distance(x, y, node.x, node.y) > radius + node.radius + 76,
      );
      if (clear) {
        return { x, y };
      }
    }

    for (let attempt = 0; attempt < 260; attempt += 1) {
      const x = rand(64, state.width - 64);
      const y = rand(topSafe, state.height - 64);
      const clear = state.nodes.every(
        (node) => distance(x, y, node.x, node.y) > radius + node.radius + 50,
      );
      if (clear) {
        return { x, y };
      }
    }

    return {
      x: rand(70, state.width - 70),
      y: rand(topSafe, state.height - 70),
    };
  }

  function placeNode(owner, region, options = {}) {
    const estimatedRadius =
      owner === OWNER.NEUTRAL
        ? clamp(18 + (options.captureRequired ?? 12) * 0.55, 20, 32)
        : clamp(18 + Math.sqrt(options.hp ?? 12) * 3.1 + (options.hp ?? 12) * 0.08, 22, 58);
    const spot = findNodeSpot(region, estimatedRadius);
    return createNode(owner, spot.x, spot.y, options);
  }

  function addUnit(owner, node, options = {}) {
    if (state.units.length >= MAX_UNITS) {
      return null;
    }

    const angle = options.angle ?? rand(0, TAU);
    const orbitRadius = options.orbitRadius ?? node.radius + rand(11, 26);
    const unit = {
      id: state.nextUnitId++,
      owner,
      homeNodeId: node.id,
      state: "stationed",
      nodeId: node.id,
      targetId: null,
      targetX: null,
      targetY: null,
      guardX: null,
      guardY: null,
      nodeApproachAngle: null,
      nodeApproachPadding: null,
      x: node.x + Math.cos(angle) * orbitRadius,
      y: node.y + Math.sin(angle) * orbitRadius,
      angle,
      orbitBlend: 1,
      orbitRadius,
      orbitSpeed: rand(0.18, 0.38) * (Math.random() > 0.5 ? 1 : -1),
      speed: movementSpeed(),
      selected: false,
      ordered: false,
      trail: [],
    };
    state.units.push(unit);
    return unit;
  }

  function addStationedUnits(node, owner, count) {
    for (let i = 0; i < count; i += 1) {
      addUnit(owner, node);
    }
  }

  function newGame() {
    state.nodes = [];
    state.units = [];
    state.selected.clear();
    state.nextNodeId = 1;
    state.nextUnitId = 1;
    state.phase = "playing";
    state.ai.elapsed = 0;
    state.ai.lastOrder = "opening";
    messageEl.hidden = true;

    const totalNodes = clamp(
      Math.round((state.width * state.height) / 125000) + 8,
      10,
      15,
    );

    const playerHome = placeNode(
      OWNER.PLAYER,
      { x0: 0.08, x1: 0.27, y0: 0.45, y1: 0.82 },
      { hp: 16 },
    );
    const aiHome = placeNode(
      OWNER.AI,
      { x0: 0.73, x1: 0.92, y0: 0.22, y1: 0.6 },
      { hp: 16 },
    );
    const playerOutpost = placeNode(
      OWNER.PLAYER,
      { x0: 0.18, x1: 0.38, y0: 0.24, y1: 0.68 },
      { hp: 10 },
    );
    const aiOutpost = placeNode(
      OWNER.AI,
      { x0: 0.62, x1: 0.84, y0: 0.43, y1: 0.86 },
      { hp: 10 },
    );

    addStationedUnits(playerHome, OWNER.PLAYER, 22);
    addStationedUnits(playerOutpost, OWNER.PLAYER, 13);
    addStationedUnits(aiHome, OWNER.AI, 22);
    addStationedUnits(aiOutpost, OWNER.AI, 13);

    for (let i = state.nodes.length; i < totalNodes; i += 1) {
      placeNode(
        OWNER.NEUTRAL,
        { x0: 0.14, x1: 0.86, y0: 0.22, y1: 0.9 },
        { captureRequired: randInt(0, 80) },
      );
    }

    updateHud();
  }

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * state.width,
      y: ((event.clientY - rect.top) / rect.height) * state.height,
    };
  }

  function dragCircleFromEdge(startX, startY, endX, endY) {
    return {
      x: (startX + endX) / 2,
      y: (startY + endY) / 2,
      radius: distance(startX, startY, endX, endY) / 2,
    };
  }

  function hitNode(x, y) {
    let hit = null;
    let hitDistance = Infinity;
    state.nodes.forEach((node) => {
      const d = distance(x, y, node.x, node.y);
      if (d <= node.radius + 14 && d < hitDistance) {
        hit = node;
        hitDistance = d;
      }
    });
    return hit;
  }

  function selectUnitsInCircle(cx, cy, radius) {
    state.selected.clear();
    state.units.forEach((unit) => {
      const isSelectable =
        isSelectableUnit(unit) && distance(unit.x, unit.y, cx, cy) <= radius;
      unit.selected = isSelectable;
      if (isSelectable) {
        state.selected.add(unit.id);
      }
    });
    updateHud();
  }

  function clearSelection() {
    state.units.forEach((unit) => {
      unit.selected = false;
    });
    state.selected.clear();
    updateHud();
  }

  function selectPlayerNode(node) {
    clearSelection();
    stationedUnitsAt(node.id, OWNER.PLAYER).forEach((unit) => {
      unit.selected = true;
      state.selected.add(unit.id);
    });
    updateHud();
  }

  function launchUnit(unit, target) {
    const isHomeTarget = unit.homeNodeId === target.id;
    const approachAngle =
      !isHomeTarget && distance(unit.x, unit.y, target.x, target.y) > 0
        ? Math.atan2(unit.y - target.y, unit.x - target.x)
        : rand(0, TAU);

    unit.state = "moving";
    unit.nodeId = null;
    unit.targetId = target.id;
    unit.targetX = null;
    unit.targetY = null;
    unit.guardX = null;
    unit.guardY = null;
    if (isHomeTarget) {
      resetMovementTargets(unit);
    } else {
      unit.nodeApproachAngle = approachAngle + rand(-0.18, 0.18);
      unit.nodeApproachPadding = stationBandPadding();
    }
    unit.selected = false;
    unit.ordered = true;
    unit.speed = movementSpeed();
    unit.trail = [{ x: unit.x, y: unit.y }];
    state.selected.delete(unit.id);
    return true;
  }

  function launchUnitToPoint(unit, x, y, index = 0, count = 1) {
    const offset = guardFormationOffset(index, count);

    unit.state = "moving";
    unit.nodeId = null;
    unit.targetId = null;
    unit.targetX = x + offset.x;
    unit.targetY = y + offset.y;
    unit.guardX = null;
    unit.guardY = null;
    resetMovementTargets(unit);
    unit.selected = false;
    unit.ordered = true;
    unit.speed = movementSpeed();
    unit.trail = [{ x: unit.x, y: unit.y }];
    state.selected.delete(unit.id);
    return true;
  }

  function dispatchSelected(target) {
    const selectedUnits = state.units.filter(
      (unit) =>
        state.selected.has(unit.id) &&
        unit.owner === OWNER.PLAYER &&
        (unit.state === "stationed" ||
          unit.state === "moving" ||
          unit.state === "guarding"),
    );

    let sent = 0;
    selectedUnits.forEach((unit) => {
      if (launchUnit(unit, target)) {
        sent += 1;
      }
    });

    if (sent > 0) {
      clearSelection();
    }
  }

  function dispatchSelectedToPoint(x, y) {
    const selectedUnits = state.units.filter(
      (unit) => state.selected.has(unit.id) && isSelectableUnit(unit),
    );

    let sent = 0;
    selectedUnits.forEach((unit, index) => {
      if (launchUnitToPoint(unit, x, y, index, selectedUnits.length)) {
        sent += 1;
      }
    });

    if (sent > 0) {
      clearSelection();
    }
  }

  function addHp(node, amount) {
    node.hp += amount;
    syncNodeRadius(node);
    node.flash = Math.max(node.flash, 0.55);
  }

  function stationUnit(unit, node, options = {}) {
    const currentAngle = Math.atan2(unit.y - node.y, unit.x - node.x);
    const currentRadius = distance(unit.x, unit.y, node.x, node.y);
    const orbitRadius = options.preserveOrbit
      ? currentRadius
      : node.radius + rand(11, 26);

    unit.state = "stationed";
    unit.nodeId = node.id;
    unit.homeNodeId = node.id;
    unit.targetId = null;
    unit.targetX = null;
    unit.targetY = null;
    unit.guardX = null;
    unit.guardY = null;
    resetMovementTargets(unit);
    unit.ordered = false;
    unit.angle = currentAngle + (options.preserveOrbit ? 0 : rand(-0.22, 0.22));
    unit.orbitBlend = options.preserveOrbit ? 0 : 1;
    unit.orbitRadius = orbitRadius;
    unit.orbitSpeed = rand(0.18, 0.38) * (Math.random() > 0.5 ? 1 : -1);
    unit.selected = false;
    unit.trail = [];
  }

  function guardUnit(unit, x, y) {
    unit.state = "guarding";
    unit.nodeId = null;
    unit.homeNodeId = null;
    unit.targetId = null;
    unit.targetX = null;
    unit.targetY = null;
    unit.guardX = x;
    unit.guardY = y;
    resetMovementTargets(unit);
    unit.ordered = false;
    unit.angle = Math.atan2(unit.y - y, unit.x - x) + rand(-0.28, 0.28);
    unit.orbitRadius = rand(GUARD_HOVER_MIN, GUARD_HOVER_MAX);
    unit.orbitSpeed = rand(0.12, 0.24) * (Math.random() > 0.5 ? 1 : -1);
    unit.selected = false;
    unit.trail = [];
  }

  function captureNode(node, owner) {
    node.owner = owner;
    node.hp = CAPTURED_NODE_HP;
    node.captureRemaining = 0;
    node.production = 0;
    node.flash = 1;
    syncNodeRadius(node);
  }

  function resolveFriendlyArrival(unit, node) {
    if (unit.ordered && unit.homeNodeId === node.id) {
      addHp(node, 1);
      removeUnit(unit);
      return;
    }
    stationUnit(unit, node, { preserveOrbit: true });
  }

  function resolveNeutralArrival(unit, node) {
    if (node.captureRemaining > 0) {
      node.captureRemaining -= 1;
      node.flash = Math.max(node.flash, 0.45);
      removeUnit(unit);
      if (node.captureRemaining <= 0) {
        captureNode(node, unit.owner);
      }
      return;
    }

    captureNode(node, unit.owner);
    stationUnit(unit, node);
  }

  function resolveEnemyArrival(unit, node) {
    const defenders = stationedUnitsAt(node.id, node.owner);
    if (defenders.length > 0) {
      removeUnit(defenders[0]);
      removeUnit(unit);
      node.flash = Math.max(node.flash, 0.6);
      return;
    }

    if (node.hp > 0) {
      node.hp -= 1;
      node.flash = Math.max(node.flash, 0.5);
      removeUnit(unit);
      if (node.hp <= 0) {
        captureNode(node, unit.owner);
      } else {
        syncNodeRadius(node);
      }
      return;
    }

    captureNode(node, unit.owner);
    stationUnit(unit, node);
  }

  function resolveArrival(unit, node) {
    if (!node) {
      removeUnit(unit);
      return;
    }

    if (node.owner === unit.owner) {
      resolveFriendlyArrival(unit, node);
      return;
    }

    if (node.owner === OWNER.NEUTRAL) {
      resolveNeutralArrival(unit, node);
      return;
    }

    resolveEnemyArrival(unit, node);
  }

  function updateNodes(dt) {
    state.nodes.forEach((node) => {
      node.flash = Math.max(0, node.flash - dt * 2.2);
      syncNodeRadius(node);
      if (node.owner === OWNER.NEUTRAL) {
        return;
      }

      const stationedCount = stationedUnitsAt(node.id, node.owner).length;
      if (stationedCount >= maxStationedUnits(node) || state.units.length >= MAX_UNITS) {
        return;
      }

      node.production += productionRate(node) * dt;
      while (
        node.production >= 1 &&
        stationedUnitsAt(node.id, node.owner).length < maxStationedUnits(node) &&
        state.units.length < MAX_UNITS
      ) {
        addUnit(node.owner, node);
        node.production -= 1;
      }
    });
  }

  function updateUnits(dt) {
    const unitsSnapshot = [...state.units];
    unitsSnapshot.forEach((unit) => {
      if (!state.units.includes(unit)) {
        return;
      }

      if (unit.state === "stationed") {
        const node = getNode(unit.nodeId);
        if (!node || node.owner !== unit.owner) {
          removeUnit(unit);
          return;
        }

        const orbitBlend = unit.orbitBlend ?? 1;
        unit.angle += unit.orbitSpeed * dt * orbitBlend;
        unit.orbitRadius +=
          (node.radius + 15 - unit.orbitRadius) * dt * 0.2 * orbitBlend;
        unit.orbitBlend = clamp(orbitBlend + dt * 2.4, 0, 1);
        const wobble = Math.sin(performance.now() * 0.0014 + unit.id) * 1.4 * orbitBlend;
        unit.x = node.x + Math.cos(unit.angle) * (unit.orbitRadius + wobble);
        unit.y = node.y + Math.sin(unit.angle) * (unit.orbitRadius + wobble);
        return;
      }

      if (unit.state === "guarding") {
        if (unit.guardX === null || unit.guardY === null) {
          removeUnit(unit);
          return;
        }

        unit.angle += unit.orbitSpeed * dt;
        const wobble = Math.sin(performance.now() * 0.0013 + unit.id) * 0.45;
        const hoverRadius = Math.max(0.5, unit.orbitRadius + wobble);
        unit.x = unit.guardX + Math.cos(unit.angle) * hoverRadius;
        unit.y = unit.guardY + Math.sin(unit.angle) * hoverRadius;
        return;
      }

      if (unit.state !== "moving") {
        return;
      }

      const target = unit.targetId === null ? null : getNode(unit.targetId);
      let targetX = unit.targetX;
      let targetY = unit.targetY;
      let arrivalDistance = GUARD_ARRIVAL_DISTANCE;
      let speedScale = 1;
      let slowRadius = null;
      let minSpeedScale = 1;

      if (target) {
        if (target.owner === unit.owner) {
          if (unit.ordered && unit.homeNodeId === target.id) {
            resetMovementTargets(unit);
            targetX = target.x;
            targetY = target.y;
            arrivalDistance = FRIENDLY_ARRIVAL_DISTANCE;
          } else {
            const approachAngle =
              unit.nodeApproachAngle ??
              (distance(unit.x, unit.y, target.x, target.y) > 0
                ? Math.atan2(unit.y - target.y, unit.x - target.x)
                : rand(0, TAU));
            const approachPadding = unit.nodeApproachPadding ?? stationBandPadding();
            const stationTarget = nodeStationPoint(target, approachAngle, approachPadding);
            unit.nodeApproachAngle = approachAngle;
            unit.nodeApproachPadding = approachPadding;
            targetX = stationTarget.x;
            targetY = stationTarget.y;
            arrivalDistance = FRIENDLY_ARRIVAL_DISTANCE;
            slowRadius = FRIENDLY_SLOW_RADIUS;
            minSpeedScale = FRIENDLY_MIN_SPEED_SCALE;
          }
        } else {
          targetX = target.x;
          targetY = target.y;
          arrivalDistance = Math.max(7, target.radius * 0.52);
        }
      }

      if (targetX === null || targetY === null) {
        removeUnit(unit);
        return;
      }

      const dx = targetX - unit.x;
      const dy = targetY - unit.y;
      const d = Math.hypot(dx, dy);
      if (!target) {
        slowRadius = GUARD_SLOW_RADIUS;
        minSpeedScale = GUARD_MIN_SPEED_SCALE;
      }
      if (slowRadius !== null) {
        speedScale = clamp(d / slowRadius, minSpeedScale, 1);
      }

      unit.trail.push({ x: unit.x, y: unit.y });
      if (unit.trail.length > 7) {
        unit.trail.shift();
      }

      if (d <= arrivalDistance) {
        if (target) {
          resolveArrival(unit, target);
        } else {
          guardUnit(unit, targetX, targetY);
        }
        return;
      }

      const step = Math.min(d, unit.speed * speedScale * dt);
      unit.x += (dx / d) * step;
      unit.y += (dy / d) * step;
    });
  }

  function resolveGuardInterceptions() {
    const movingUnits = state.units.filter((unit) => unit.state === "moving");
    movingUnits.forEach((movingUnit) => {
      if (!state.units.includes(movingUnit)) {
        return;
      }

      const guard = state.units.find(
        (unit) =>
          unit.state === "guarding" &&
          unit.owner !== movingUnit.owner &&
          distance(unit.x, unit.y, movingUnit.x, movingUnit.y) <= GUARD_RADIUS,
      );

      if (!guard) {
        return;
      }

      removeUnit(guard);
      removeUnit(movingUnit);
    });
  }

  function otherOwner(owner) {
    return owner === OWNER.AI ? OWNER.PLAYER : OWNER.AI;
  }

  function ownerCounts(player = 0, ai = 0) {
    return {
      [OWNER.PLAYER]: player,
      [OWNER.AI]: ai,
    };
  }

  function productionRateFor(owner, hp) {
    return owner === OWNER.NEUTRAL ? 0 : productionRateFromHp(hp);
  }

  function maxStationedForHp(hp) {
    return Math.round(28 + Math.max(0, hp) * 1.6);
  }

  function travelTimeBetween(a, b) {
    return distance(a.x, a.y, b.x, b.y) / AI_AVERAGE_SPEED;
  }

  function travelTimeFromPoint(x, y, target) {
    return distance(x, y, target.x, target.y) / AI_AVERAGE_SPEED;
  }

  function distanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq <= 0.0001) {
      return distance(px, py, ax, ay);
    }

    const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1);
    return distance(px, py, ax + dx * t, ay + dy * t);
  }

  function snapshotState() {
    const nodes = state.nodes.map((node) => ({
      id: node.id,
      owner: node.owner,
      x: node.x,
      y: node.y,
      hp: node.hp,
      captureRequired: node.captureRequired,
      captureRemaining: node.captureRemaining,
      production: node.production,
      radius: node.radius,
      stationed: ownerCounts(),
    }));
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    const fleets = [];
    const guards = [];

    state.units.forEach((unit) => {
      if (unit.state === "stationed" && nodeMap.has(unit.nodeId)) {
        nodeMap.get(unit.nodeId).stationed[unit.owner] += 1;
        return;
      }

      if (unit.state === "guarding") {
        guards.push({
          owner: unit.owner,
          x: unit.guardX ?? unit.x,
          y: unit.guardY ?? unit.y,
          count: 1,
          readyAt: 0,
        });
        return;
      }

      if (unit.state === "moving" && unit.targetId !== null && nodeMap.has(unit.targetId)) {
        const target = nodeMap.get(unit.targetId);
        const unitSpeed = Math.max(1, unit.speed || AI_AVERAGE_SPEED);
        fleets.push({
          owner: unit.owner,
          sourceId: unit.homeNodeId,
          targetId: unit.targetId,
          count: 1,
          eta: travelTimeFromPoint(unit.x, unit.y, target) * (AI_AVERAGE_SPEED / unitSpeed),
          invest: unit.ordered && unit.homeNodeId === unit.targetId,
          sourceX: unit.x,
          sourceY: unit.y,
          targetX: target.x,
          targetY: target.y,
          exposure: 0,
        });
      }
    });

    return {
      width: state.width,
      height: state.height,
      nodes,
      nodeMap,
      fleets,
      guards,
    };
  }

  function nodeByIdFromSnapshot(snapshot, id) {
    return snapshot.nodeMap.get(id);
  }

  function stationedOn(node, owner) {
    return node.stationed[owner] || 0;
  }

  function knownInboundTo(snapshot, node, owner, horizon = AI_HORIZON) {
    return snapshot.fleets.reduce((sum, fleet) => {
      if (fleet.owner === owner && fleet.targetId === node.id && fleet.eta <= horizon) {
        return sum + fleet.count;
      }
      return sum;
    }, 0);
  }

  function potentialThreatTo(snapshot, node, owner, horizon = AI_HORIZON) {
    const enemy = otherOwner(owner);
    return snapshot.nodes.reduce((sum, source) => {
      if (source.owner !== enemy) {
        return sum;
      }

      const eta = travelTimeBetween(source, node);
      if (eta > horizon) {
        return sum;
      }

      const mobile = Math.max(0, stationedOn(source, enemy) - 3);
      const urgency = 1 - eta / horizon;
      return sum + mobile * urgency * 0.42;
    }, 0);
  }

  function reserveForNode(snapshot, node, owner = OWNER.AI) {
    const stationed = stationedOn(node, owner);
    if (stationed <= 0 || node.owner !== owner) {
      return 0;
    }

    const knownThreat = knownInboundTo(
      snapshot,
      node,
      otherOwner(owner),
      AI_HORIZON * 0.75,
    );

    const knownSupport = knownInboundTo(
      snapshot,
      node,
      owner,
      AI_HORIZON * 0.75,
    );

    const uncoveredThreat = Math.max(0, knownThreat - knownSupport - node.hp);
    const baseReserve = Math.min(AI_MIN_NODE_RESERVE, stationed);
    const reserve = Math.ceil(baseReserve + uncoveredThreat);

    return Math.min(stationed, reserve);
  }

  function availableFromNode(snapshot, node, owner, reserved = new Map()) {
    const alreadyReserved = reserved.get(node.id) || 0;
    return Math.max(0, stationedOn(node, owner) - reserveForNode(snapshot, node, owner) - alreadyReserved);
  }

  function nodeStrategicValue(snapshot, node, owner = OWNER.AI) {
    const centerX = snapshot.width / 2;
    const centerY = snapshot.height / 2;
    const boardRadius = Math.max(1, Math.hypot(snapshot.width, snapshot.height) / 2);
    const centrality = 1 - clamp(distance(node.x, node.y, centerX, centerY) / boardRadius, 0, 1);
    const closestEnemy = snapshot.nodes
      .filter((candidate) => candidate.owner === otherOwner(owner))
      .reduce((best, candidate) => Math.min(best, travelTimeBetween(node, candidate)), AI_HORIZON);
    const frontValue = 1 - clamp(closestEnemy / AI_HORIZON, 0, 1);
    const futureProduction =
      node.owner === OWNER.NEUTRAL
        ? productionRateFor(owner, CAPTURED_NODE_HP)
        : productionRateFor(node.owner, node.hp);

    return 9 + futureProduction * 85 + centrality * 5 + frontValue * 6;
  }

  function snapshotTotalUnits(snapshot, owner) {
    const stationedTotal = snapshot.nodes.reduce(
      (sum, node) => sum + stationedOn(node, owner),
      0,
    );
    const fleetTotal = snapshot.fleets.reduce(
      (sum, fleet) => (fleet.owner === owner ? sum + fleet.count : sum),
      0,
    );
    const guardTotal = snapshot.guards.reduce(
      (sum, guard) => (guard.owner === owner ? sum + guard.count : sum),
      0,
    );

    return stationedTotal + fleetTotal + guardTotal;
  }

  function createSim(snapshot) {
    const nodes = snapshot.nodes.map((node) => ({
      id: node.id,
      owner: node.owner,
      x: node.x,
      y: node.y,
      hp: node.hp,
      captureRequired: node.captureRequired,
      captureRemaining: node.captureRemaining,
      production: node.production,
      radius: node.radius,
    }));
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    const stationed = new Map();

    snapshot.nodes.forEach((node) => {
      stationed.set(node.id, ownerCounts(stationedOn(node, OWNER.PLAYER), stationedOn(node, OWNER.AI)));
    });

    return {
      width: snapshot.width,
      height: snapshot.height,
      nodes,
      nodeMap,
      stationed,
      fleets: snapshot.fleets.map((fleet) => ({ ...fleet })),
      guards: snapshot.guards.map((guard) => ({ ...guard })),
      time: 0,
    };
  }

  function simStationed(sim, nodeId, owner) {
    return (sim.stationed.get(nodeId)?.[owner]) || 0;
  }

  function addSimStationed(sim, nodeId, owner, amount) {
    const counts = sim.stationed.get(nodeId);
    if (!counts || amount <= 0) {
      return;
    }
    counts[owner] += amount;
  }

  function produceSim(sim, dt) {
    if (dt <= 0) {
      return;
    }

    sim.nodes.forEach((node) => {
      if (node.owner === OWNER.NEUTRAL) {
        return;
      }

      const counts = sim.stationed.get(node.id);
      const cap = maxStationedForHp(node.hp);
      if (!counts || counts[node.owner] >= cap) {
        return;
      }

      node.production += productionRateFor(node.owner, node.hp) * dt;
      while (node.production >= 1 && counts[node.owner] < cap) {
        counts[node.owner] += 1;
        node.production -= 1;
      }
    });
  }

  function captureNodeSim(sim, node, owner, stationedCount = 0) {
    node.owner = owner;
    node.hp = CAPTURED_NODE_HP;
    node.captureRemaining = 0;
    node.production = 0;

    const counts = sim.stationed.get(node.id);
    counts[OWNER.PLAYER] = 0;
    counts[OWNER.AI] = 0;
    if (owner !== OWNER.NEUTRAL) {
      counts[owner] = Math.max(0, stationedCount);
    }
  }

  function resolveSimArrival(sim, fleet) {
    const node = sim.nodeMap.get(fleet.targetId);
    let count = Math.floor(fleet.count);
    if (!node || count <= 0) {
      return;
    }

    if (node.owner === fleet.owner) {
      if (fleet.invest) {
        node.hp += count;
      } else {
        addSimStationed(sim, node.id, fleet.owner, count);
      }
      return;
    }

    if (node.owner === OWNER.NEUTRAL) {
      const needed = Math.max(0, node.captureRemaining);
      if (count < needed) {
        node.captureRemaining -= count;
        return;
      }

      count -= needed;
      captureNodeSim(sim, node, fleet.owner, count);
      return;
    }

    const defender = node.owner;
    const counts = sim.stationed.get(node.id);
    const traded = Math.min(count, counts[defender]);
    counts[defender] -= traded;
    count -= traded;
    if (count <= 0) {
      return;
    }

    if (node.hp > 0) {
      const damage = Math.min(count, node.hp);
      node.hp -= damage;
      count -= damage;
      if (node.hp <= 0) {
        captureNodeSim(sim, node, fleet.owner, count);
      }
      return;
    }

    captureNodeSim(sim, node, fleet.owner, count);
  }

  function fleetGuardExposure(sim, fleet) {
    if (
      fleet.sourceX === null ||
      fleet.sourceY === null ||
      fleet.targetX === null ||
      fleet.targetY === null
    ) {
      return 0;
    }

    return sim.guards.reduce((sum, guard) => {
      const readyAt = guard.readyAt ?? 0;
      if (guard.owner === fleet.owner || readyAt > fleet.eta) {
        return sum;
      }

      const d = distanceToSegment(
        guard.x,
        guard.y,
        fleet.sourceX,
        fleet.sourceY,
        fleet.targetX,
        fleet.targetY,
      );
      return d <= GUARD_RADIUS ? sum + guard.count : sum;
    }, 0);
  }

  function applyOrderToSim(sim, order, owner, delay = 0) {
    if (!order || !order.legs) {
      return;
    }

    order.legs.forEach((leg) => {
      const source = sim.nodeMap.get(leg.sourceId);
      if (!source || source.owner !== owner) {
        return;
      }

      const counts = sim.stationed.get(source.id);
      const count = Math.min(Math.floor(leg.count), counts[owner]);
      if (count <= 0) {
        return;
      }
      counts[owner] -= count;

      if (leg.kind === "point") {
        const eta = delay + distance(source.x, source.y, leg.x, leg.y) / AI_AVERAGE_SPEED;
        sim.guards.push({
          owner,
          x: leg.x,
          y: leg.y,
          count,
          readyAt: eta,
        });
        return;
      }

      const target = sim.nodeMap.get(leg.targetId);
      if (!target) {
        return;
      }

      const selfTarget = source.id === target.id;
      const eta = delay + (selfTarget ? 0.35 : travelTimeBetween(source, target));
      const fleet = {
        owner,
        sourceId: source.id,
        targetId: target.id,
        count,
        eta,
        invest: Boolean(leg.invest),
        sourceX: source.x,
        sourceY: source.y,
        targetX: target.x,
        targetY: target.y,
        exposure: 0,
      };
      fleet.exposure = fleetGuardExposure(sim, fleet);
      if (!fleet.invest && fleet.exposure > 0) {
        fleet.count = Math.max(0, fleet.count - Math.min(fleet.count, fleet.exposure));
      }
      if (fleet.count > 0) {
        sim.fleets.push(fleet);
      }
    });
  }

  function simulateFuture(snapshot, aiOrder, opponentPolicy = "none", horizon = AI_HORIZON) {
    const sim = createSim(snapshot);
    applyOrderToSim(sim, aiOrder, OWNER.AI);
    applyOrderToSim(
      sim,
      buildOpponentResponse(snapshot, aiOrder, opponentPolicy),
      OWNER.PLAYER,
      AI_RESPONSE_DELAY,
    );

    const arrivals = sim.fleets
      .filter((fleet) => fleet.eta <= horizon)
      .sort((a, b) => a.eta - b.eta);
    const pending = sim.fleets
      .filter((fleet) => fleet.eta > horizon)
      .map((fleet) => ({ ...fleet, eta: fleet.eta - horizon }));

    arrivals.forEach((fleet) => {
      const eventTime = clamp(fleet.eta, sim.time, horizon);
      produceSim(sim, eventTime - sim.time);
      sim.time = eventTime;
      resolveSimArrival(sim, fleet);
    });

    produceSim(sim, horizon - sim.time);
    sim.time = horizon;
    sim.fleets = pending;
    return sim;
  }

  function buildNodeTransferOrder(snapshot, owner, type, target, required, options = {}) {
    const needed = Math.max(1, Math.ceil(required));
    const reserved = new Map();
    const legs = [];
    let remaining = needed;
    const sources = snapshot.nodes
      .filter((node) => node.owner === owner && (options.includeTarget || node.id !== target.id))
      .sort((a, b) => {
        const travelA = travelTimeBetween(a, target);
        const travelB = travelTimeBetween(b, target);
        const surplusA = availableFromNode(snapshot, a, owner);
        const surplusB = availableFromNode(snapshot, b, owner);
        return travelA - surplusA * 0.08 - (travelB - surplusB * 0.08);
      });

    sources.forEach((source) => {
      if (remaining <= 0) {
        return;
      }

      const available = availableFromNode(snapshot, source, owner, reserved);
      const count = Math.min(available, remaining);
      if (count <= 0) {
        return;
      }

      reserved.set(source.id, (reserved.get(source.id) || 0) + count);
      legs.push({
        kind: "node",
        sourceId: source.id,
        targetId: target.id,
        count,
        invest: Boolean(options.invest),
      });
      remaining -= count;
    });

    if (legs.length === 0 || (remaining > 0 && !options.allowPartial)) {
      return null;
    }

    return {
      type,
      targetId: target.id,
      required: needed,
      committed: needed - remaining,
      scoreBias: options.scoreBias || 0,
      legs,
    };
  }

  function buildFixedSourceOrder(snapshot, owner, type, source, target, count, options = {}) {
    const available = availableFromNode(snapshot, source, owner);
    const committed = Math.min(Math.floor(count), available);
    if (committed <= 0) {
      return null;
    }

    return {
      type,
      targetId: target.id,
      required: committed,
      committed,
      scoreBias: options.scoreBias || 0,
      legs: [
        {
          kind: "node",
          sourceId: source.id,
          targetId: target.id,
          count: committed,
          invest: Boolean(options.invest),
        },
      ],
    };
  }

  function buildPointOrder(snapshot, owner, type, x, y, count, options = {}) {
    const targetPoint = { x, y };
    const source = snapshot.nodes
      .filter((node) => node.owner === owner && availableFromNode(snapshot, node, owner) > 0)
      .sort((a, b) => travelTimeBetween(a, targetPoint) - travelTimeBetween(b, targetPoint))[0];
    if (!source) {
      return null;
    }

    const committed = Math.min(Math.floor(count), availableFromNode(snapshot, source, owner));
    if (committed <= 0) {
      return null;
    }

    return {
      type,
      targetId: null,
      required: committed,
      committed,
      scoreBias: options.scoreBias || 0,
      legs: [
        {
          kind: "point",
          sourceId: source.id,
          x,
          y,
          count: committed,
        },
      ],
    };
  }

  function defenseNeed(snapshot, node) {
    if (node.owner !== OWNER.AI) {
      return 0;
    }

    const events = snapshot.fleets
      .filter((fleet) => fleet.targetId === node.id && fleet.eta <= AI_HORIZON * 0.7)
      .sort((a, b) => a.eta - b.eta);
    if (!events.some((fleet) => fleet.owner === OWNER.PLAYER)) {
      return 0;
    }

    let time = 0;
    let hp = node.hp;
    let stationed = stationedOn(node, OWNER.AI);
    let production = node.production;
    let worstMargin = stationed + hp;

    events.forEach((fleet) => {
      const dt = Math.max(0, fleet.eta - time);
      const cap = maxStationedForHp(hp);
      production += productionRateFor(OWNER.AI, hp) * dt;
      while (production >= 1 && stationed < cap) {
        stationed += 1;
        production -= 1;
      }
      time = fleet.eta;

      if (fleet.owner === OWNER.AI) {
        stationed += fleet.count;
      } else {
        let attackers = fleet.count;
        const traded = Math.min(stationed, attackers);
        stationed -= traded;
        attackers -= traded;
        const damage = Math.min(hp, attackers);
        hp -= damage;
        attackers -= damage;
        if (hp <= 0 && (damage > 0 || attackers > 0)) {
          worstMargin = Math.min(worstMargin, -Math.max(1, attackers));
          return;
        }
      }

      worstMargin = Math.min(worstMargin, stationed + hp);
    });

    return Math.max(0, AI_SAFETY_MARGIN - worstMargin);
  }

  function generateDefenseCandidates(snapshot) {
    return snapshot.nodes
      .filter((node) => node.owner === OWNER.AI)
      .map((node) => {
        const need = defenseNeed(snapshot, node);
        if (need <= 0) {
          return null;
        }
        return buildNodeTransferOrder(snapshot, OWNER.AI, "defend", node, need, {
          allowPartial: true,
          scoreBias: 70 + need * 8,
        });
      })
      .filter(Boolean);
  }

  function generateExpansionCandidates(snapshot) {
    return snapshot.nodes
      .filter((node) => node.owner === OWNER.NEUTRAL)
      .map((node) => {
        const contestRisk =
          potentialThreatTo(snapshot, node, OWNER.AI, AI_HORIZON) *
          AI_EXPANSION_CONTEST_SCALE;
        const required = node.captureRemaining + 1 + Math.ceil(contestRisk);
        const order = buildNodeTransferOrder(snapshot, OWNER.AI, "capture", node, required, {
          scoreBias:
            AI_EXPANSION_BONUS +
            nodeStrategicValue(snapshot, node) * AI_EXPANSION_VALUE_WEIGHT -
            required * AI_EXPANSION_COST_WEIGHT,
        });
        if (!order) {
          return null;
        }
        const closestAi = snapshot.nodes
          .filter((candidate) => candidate.owner === OWNER.AI)
          .reduce((best, candidate) => Math.min(best, travelTimeBetween(candidate, node)), AI_HORIZON);
        order.scoreBias += Math.max(0, 12 - closestAi);
        return order;
      })
      .filter(Boolean)
      .sort((a, b) => b.scoreBias - a.scoreBias)
      .slice(0, 7);
  }

  function attackNeed(snapshot, target) {
    const sourceEta = snapshot.nodes
      .filter((node) => node.owner === OWNER.AI && availableFromNode(snapshot, node, OWNER.AI) > 0)
      .reduce((best, source) => Math.min(best, travelTimeBetween(source, target)), AI_HORIZON);
    const projectedProduction = productionRateFor(OWNER.PLAYER, target.hp) * Math.min(sourceEta, AI_HORIZON);
    const projectedDefenders =
      stationedOn(target, OWNER.PLAYER) +
      target.hp +
      Math.floor(projectedProduction) +
      knownInboundTo(snapshot, target, OWNER.PLAYER, sourceEta + AI_RESPONSE_DELAY);

    return projectedDefenders + AI_SAFETY_MARGIN + AI_ATTACK_NEED_PADDING;
  }

  function generateAttackCandidates(snapshot) {
    const unitAdvantage = snapshotTotalUnits(snapshot, OWNER.AI) - snapshotTotalUnits(snapshot, OWNER.PLAYER);
    const nodeLead =
      snapshot.nodes.filter((node) => node.owner === OWNER.AI).length -
      snapshot.nodes.filter((node) => node.owner === OWNER.PLAYER).length;
    return snapshot.nodes
      .filter((node) => node.owner === OWNER.PLAYER)
      .map((node) => {
        const required = attackNeed(snapshot, node);
        const decisiveBias =
          nodeLead >= AI_DECISIVE_NODE_LEAD || unitAdvantage >= AI_DECISIVE_UNIT_LEAD
            ? AI_FINISH_BIAS
            : 0;
        const order = buildNodeTransferOrder(
          snapshot,
          OWNER.AI,
          "attack",
          node,
          required + (decisiveBias > 0 ? AI_FINISH_OVERKILL : 0),
          {
            scoreBias:
              nodeStrategicValue(snapshot, node) * AI_ATTACK_VALUE_WEIGHT -
              required * AI_ATTACK_COST_WEIGHT +
              Math.max(0, unitAdvantage - AI_ATTACK_ADVANTAGE_GATE) *
                AI_ATTACK_ADVANTAGE_WEIGHT +
              decisiveBias,
          },
        );
        return order;
      })
      .filter(Boolean)
      .sort((a, b) => b.scoreBias - a.scoreBias)
      .slice(0, 6);
  }

  function generateSupplyCandidates(snapshot) {
    const playerNodes = snapshot.nodes.filter((node) => node.owner === OWNER.PLAYER);
    if (!playerNodes.length) {
      return [];
    }

    return snapshot.nodes
      .filter((source) => source.owner === OWNER.AI && availableFromNode(snapshot, source, OWNER.AI) >= 7)
      .map((source) => {
        const nearestEnemy = playerNodes
          .map((enemy) => ({ enemy, eta: travelTimeBetween(source, enemy) }))
          .sort((a, b) => a.eta - b.eta)[0]?.enemy;
        if (!nearestEnemy) {
          return null;
        }

        const target = snapshot.nodes
          .filter((node) => node.owner === OWNER.AI && node.id !== source.id)
          .filter((node) => travelTimeBetween(node, nearestEnemy) + 0.8 < travelTimeBetween(source, nearestEnemy))
          .sort((a, b) => {
            const aStrength = stationedOn(a, OWNER.AI) + a.hp;
            const bStrength = stationedOn(b, OWNER.AI) + b.hp;
            return travelTimeBetween(a, nearestEnemy) + aStrength * 0.04 -
              (travelTimeBetween(b, nearestEnemy) + bStrength * 0.04);
          })[0];
        if (!target) {
          return null;
        }

        const count = Math.min(12, Math.floor(availableFromNode(snapshot, source, OWNER.AI) * 0.45));
        return buildFixedSourceOrder(snapshot, OWNER.AI, "reinforce", source, target, count, {
          scoreBias: 8 + count,
        });
      })
      .filter(Boolean)
      .slice(0, 5);
  }

  function generateInvestCandidates() {
    return [];
  }

  function generateGuardCandidates(snapshot) {
    const playerNodes = snapshot.nodes.filter((node) => node.owner === OWNER.PLAYER);
    const aiNodeCount = snapshot.nodes.filter((node) => node.owner === OWNER.AI).length;
    const neutralCount = snapshot.nodes.filter((node) => node.owner === OWNER.NEUTRAL).length;
    const aiGuardCount = snapshot.guards.filter((guard) => guard.owner === OWNER.AI).length;
    if (
      !playerNodes.length ||
      (aiNodeCount < 5 && neutralCount > 0) ||
      aiGuardCount >= Math.max(4, aiNodeCount * 2)
    ) {
      return [];
    }

    return snapshot.nodes
      .filter((node) => node.owner === OWNER.AI)
      .map((front) => {
        const nearestEnemy = playerNodes
          .map((enemy) => ({ enemy, eta: travelTimeBetween(front, enemy) }))
          .sort((a, b) => a.eta - b.eta)[0];
        if (!nearestEnemy || nearestEnemy.eta > AI_HORIZON * 0.65) {
          return null;
        }

        const x = front.x * 0.68 + nearestEnemy.enemy.x * 0.32;
        const y = front.y * 0.68 + nearestEnemy.enemy.y * 0.32;
        const existingGuards = snapshot.guards.filter(
          (guard) => guard.owner === OWNER.AI && distance(guard.x, guard.y, x, y) < GUARD_RADIUS * 1.8,
        ).length;
        if (existingGuards >= 2) {
          return null;
        }

        const vulnerability =
          potentialThreatTo(snapshot, front, OWNER.AI, AI_HORIZON * 0.55) -
          (stationedOn(front, OWNER.AI) + front.hp) * 0.12;
        const count = clamp(Math.ceil(1 + vulnerability * 0.1), 1, 2);
        return buildPointOrder(snapshot, OWNER.AI, "guard", x, y, count, {
          scoreBias: 2 + Math.max(0, vulnerability) * 0.6,
        });
      })
      .filter(Boolean)
      .slice(0, 4);
  }

  function generateProactiveCandidates(snapshot) {
    return [
      ...generateExpansionCandidates(snapshot),
      ...generateAttackCandidates(snapshot),
      ...generateSupplyCandidates(snapshot),
      ...generateInvestCandidates(snapshot),
      ...generateGuardCandidates(snapshot),
    ]
      .sort((a, b) => b.scoreBias - a.scoreBias)
      .slice(0, AI_MAX_CANDIDATES);
  }

  function buildOpponentResponse(snapshot, aiOrder, policy) {
    if (!policy || policy === "none") {
      return null;
    }

    if (policy === "defend" && aiOrder?.targetId !== null && aiOrder?.targetId !== undefined) {
      const target = nodeByIdFromSnapshot(snapshot, aiOrder.targetId);
      if (!target) {
        return null;
      }

      if (target.owner === OWNER.PLAYER) {
        return buildNodeTransferOrder(snapshot, OWNER.PLAYER, "player-defend", target, aiOrder.committed * 0.75 + 2, {
          allowPartial: true,
          scoreBias: 0,
        });
      }

      if (target.owner === OWNER.NEUTRAL) {
        return buildNodeTransferOrder(snapshot, OWNER.PLAYER, "player-contest", target, target.captureRemaining + 2, {
          allowPartial: true,
          scoreBias: 0,
        });
      }
    }

    if (policy === "counter") {
      const target = snapshot.nodes
        .filter((node) => node.owner === OWNER.AI)
        .sort((a, b) => {
          const strengthA = stationedOn(a, OWNER.AI) + a.hp;
          const strengthB = stationedOn(b, OWNER.AI) + b.hp;
          return strengthA - strengthB;
        })[0];
      if (!target) {
        return null;
      }
      return buildNodeTransferOrder(snapshot, OWNER.PLAYER, "player-counter", target, stationedOn(target, OWNER.AI) + target.hp + 2, {
        allowPartial: true,
        scoreBias: 0,
      });
    }

    if (policy === "expand") {
      const target = snapshot.nodes
        .filter((node) => node.owner === OWNER.NEUTRAL)
        .sort((a, b) => {
          const valueA = nodeStrategicValue(snapshot, a, OWNER.PLAYER) - a.captureRemaining;
          const valueB = nodeStrategicValue(snapshot, b, OWNER.PLAYER) - b.captureRemaining;
          return valueB - valueA;
        })[0];
      if (!target) {
        return null;
      }
      return buildNodeTransferOrder(snapshot, OWNER.PLAYER, "player-expand", target, target.captureRemaining + 2, {
        allowPartial: true,
        scoreBias: 0,
      });
    }

    return null;
  }

  function simTotalUnits(sim, owner) {
    const stationedTotal = sim.nodes.reduce(
      (sum, node) => sum + simStationed(sim, node.id, owner),
      0,
    );
    const fleetTotal = sim.fleets.reduce(
      (sum, fleet) => (fleet.owner === owner ? sum + fleet.count * 0.72 : sum),
      0,
    );
    const guardTotal = sim.guards.reduce((sum, guard) => {
      if (guard.owner !== owner || (guard.readyAt ?? 0) > AI_HORIZON) {
        return sum;
      }
      return sum + guard.count * 0.78;
    }, 0);

    return stationedTotal + fleetTotal + guardTotal;
  }

  function simProduction(sim, owner) {
    return sim.nodes.reduce((sum, node) => {
      if (node.owner !== owner) {
        return sum;
      }
      return sum + productionRateFor(owner, node.hp);
    }, 0);
  }

  function simHp(sim, owner) {
    return sim.nodes.reduce((sum, node) => (node.owner === owner ? sum + node.hp : sum), 0);
  }

  function simInfluenceAt(sim, target, owner) {
    const nodeInfluence = sim.nodes.reduce((sum, source) => {
      if (source.owner !== owner) {
        return sum;
      }
      const mobile = simStationed(sim, source.id, owner) + source.hp * 0.55;
      return sum + mobile / (1 + travelTimeBetween(source, target) * 0.45);
    }, 0);
    const fleetInfluence = sim.fleets.reduce((sum, fleet) => {
      if (fleet.owner !== owner || fleet.targetId !== target.id) {
        return sum;
      }
      return sum + fleet.count / (1 + fleet.eta * 0.35);
    }, 0);
    const guardInfluence = sim.guards.reduce((sum, guard) => {
      if (guard.owner !== owner || (guard.readyAt ?? 0) > AI_HORIZON) {
        return sum;
      }
      const d = distance(guard.x, guard.y, target.x, target.y);
      return d < GUARD_RADIUS * 3 ? sum + guard.count * 0.55 : sum;
    }, 0);

    return nodeInfluence + fleetInfluence + guardInfluence;
  }

  function scoreFuture(sim) {
    const aiNodes = sim.nodes.filter((node) => node.owner === OWNER.AI);
    const playerNodes = sim.nodes.filter((node) => node.owner === OWNER.PLAYER);
    if (playerNodes.length === 0) {
      return 100000;
    }
    if (aiNodes.length === 0) {
      return -100000;
    }

    let nodeValue = 0;
    let influence = 0;
    let risk = 0;
    sim.nodes.forEach((node) => {
      const value = nodeStrategicValue(sim, node);
      if (node.owner === OWNER.AI) {
        nodeValue += value;
      } else if (node.owner === OWNER.PLAYER) {
        nodeValue -= value;
      } else {
        nodeValue -= node.captureRemaining * 0.25;
      }

      const aiInfluence = simInfluenceAt(sim, node, OWNER.AI);
      const playerInfluence = simInfluenceAt(sim, node, OWNER.PLAYER);
      influence += (aiInfluence - playerInfluence) * (node.owner === OWNER.AI ? 0.18 : 0.1);

      if (node.owner === OWNER.AI) {
        const margin = simStationed(sim, node.id, OWNER.AI) + node.hp - playerInfluence * 0.45;
        if (margin < AI_SAFETY_MARGIN) {
          risk += (AI_SAFETY_MARGIN - margin) * 12;
        }
      }
    });

    const production = (simProduction(sim, OWNER.AI) - simProduction(sim, OWNER.PLAYER)) * 260;
    const military =
      (simTotalUnits(sim, OWNER.AI) - simTotalUnits(sim, OWNER.PLAYER)) * 3.2 +
      (simHp(sim, OWNER.AI) - simHp(sim, OWNER.PLAYER)) * 1.15;
    const travelExposure = sim.fleets.reduce((sum, fleet) => {
      return fleet.owner === OWNER.AI ? sum + (fleet.exposure || 0) * 8 : sum;
    }, 0);

    return production + military + nodeValue * 5.5 + influence - risk - travelExposure;
  }

  function evaluateOrderRobustly(snapshot, order) {
    const policies = ["none", "defend", "counter", "expand"];
    const scores = policies.map((policy) => scoreFuture(simulateFuture(snapshot, order, policy)));
    const worst = Math.min(...scores);
    const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
    return worst + average * 0.12 + (order?.scoreBias || 0);
  }

  function buildFallbackOrder(snapshot) {
    const aiNodes = snapshot.nodes.filter((node) => node.owner === OWNER.AI);
    const enemyTargets = snapshot.nodes
      .filter((node) => node.owner === OWNER.PLAYER)
      .sort((a, b) => stationedOn(a, OWNER.PLAYER) + a.hp - (stationedOn(b, OWNER.PLAYER) + b.hp));
    const neutralTargets = snapshot.nodes
      .filter((node) => node.owner === OWNER.NEUTRAL)
      .sort((a, b) => a.captureRemaining - b.captureRemaining);

    for (const source of aiNodes) {
      const available = availableFromNode(snapshot, source, OWNER.AI);
      if (available <= 4) {
        continue;
      }

      const weakEnemy = enemyTargets.find(
        (target) => stationedOn(target, OWNER.PLAYER) + target.hp + 2 < available,
      );
      if (weakEnemy) {
        return buildFixedSourceOrder(
          snapshot,
          OWNER.AI,
          "fallback-attack",
          source,
          weakEnemy,
          stationedOn(weakEnemy, OWNER.PLAYER) + weakEnemy.hp + 3,
          { scoreBias: 3 },
        );
      }

      const easyNeutral = neutralTargets.find((target) => target.captureRemaining + 1 < available);
      if (easyNeutral) {
        return buildFixedSourceOrder(
          snapshot,
          OWNER.AI,
          "fallback-capture",
          source,
          easyNeutral,
          easyNeutral.captureRemaining + 1,
          { scoreBias: 2 },
        );
      }
    }

    return null;
  }

  function canReserveOrder(snapshot, order, reserved) {
    if (!order?.legs?.length) {
      return false;
    }

    return order.legs.every((leg) => {
      const source = nodeByIdFromSnapshot(snapshot, leg.sourceId);
      if (!source || source.owner !== OWNER.AI) {
        return false;
      }
      return availableFromNode(snapshot, source, OWNER.AI, reserved) >= leg.count;
    });
  }

  function reserveOrder(order, reserved) {
    order.legs.forEach((leg) => {
      reserved.set(leg.sourceId, (reserved.get(leg.sourceId) || 0) + leg.count);
    });
  }

  function selectRankedOrders(snapshot, ranked, limit, baseline) {
    const selected = [];
    const reserved = new Map();
    for (const entry of ranked) {
      if (selected.length >= limit) {
        break;
      }
      if (
        entry.score <= baseline + AI_ORDER_THRESHOLD &&
        !entry.order.type.includes("defend")
      ) {
        continue;
      }
      if (!canReserveOrder(snapshot, entry.order, reserved)) {
        continue;
      }
      selected.push(entry.order);
      reserveOrder(entry.order, reserved);
    }
    return selected;
  }

  function chooseAiOrders(snapshot) {
    const baseline = evaluateOrderRobustly(snapshot, null);
    const defenseCandidates = generateDefenseCandidates(snapshot);
    const rankedDefense = defenseCandidates
      .map((order) => ({
        order,
        score: evaluateOrderRobustly(snapshot, order),
      }))
      .sort((a, b) => b.score - a.score);
    if (rankedDefense.length > 0) {
      return selectRankedOrders(
        snapshot,
        rankedDefense,
        AI_MAX_DEFENSE_ORDERS,
        Number.NEGATIVE_INFINITY,
      );
    }

    let candidates = generateProactiveCandidates(snapshot);
    const unitAdvantage =
      snapshotTotalUnits(snapshot, OWNER.AI) - snapshotTotalUnits(snapshot, OWNER.PLAYER);
    if (unitAdvantage > AI_PRESSURE_ATTACK_GATE) {
      const attacks = generateAttackCandidates(snapshot);
      if (attacks.length > 0) {
        candidates = [...attacks, ...candidates].slice(0, AI_MAX_CANDIDATES);
      }
    }

    if (!candidates.length) {
      const fallback = buildFallbackOrder(snapshot);
      return fallback ? [fallback] : [];
    }

    const ranked = candidates
      .map((order) => ({
        order,
        score: evaluateOrderRobustly(snapshot, order),
      }))
      .sort((a, b) => b.score - a.score);
    const selected = selectRankedOrders(snapshot, ranked, AI_MAX_ORDERS, baseline);
    if (selected.length > 0) {
      return selected;
    }

    const fallback = buildFallbackOrder(snapshot);
    return fallback ? [fallback] : [];
  }

  function executeAiOrders(orders) {
    let issued = 0;
    orders.forEach((order) => {
      order.legs.forEach((leg) => {
        const source = getNode(leg.sourceId);
        if (!source || source.owner !== OWNER.AI) {
          return;
        }

        const units = stationedUnitsAt(source.id, OWNER.AI).slice(0, leg.count);
        if (leg.kind === "point") {
          units.forEach((unit, index) => {
            if (launchUnitToPoint(unit, leg.x, leg.y, index, units.length)) {
              issued += 1;
            }
          });
          return;
        }

        const target = getNode(leg.targetId);
        if (!target) {
          return;
        }

        units.forEach((unit) => {
          if (launchUnit(unit, target)) {
            issued += 1;
          }
        });
      });

      if (issued > 0) {
        state.ai.lastOrder = order.type;
      }
    });
  }

  function updateAi(dt) {
    if (!AI_ENABLED) {
      return;
    }

    state.ai.elapsed += dt;
    if (state.ai.elapsed < AI_DECISION_INTERVAL) {
      return;
    }
    state.ai.elapsed = 0;

    const snapshot = snapshotState();
    const orders = chooseAiOrders(snapshot);
    if (orders.length > 0) {
      executeAiOrders(orders);
    }
  }

  function checkWinLoss() {
    if (state.phase !== "playing") {
      return;
    }

    const playerNodes = controlledNodeCount(OWNER.PLAYER);
    const aiNodes = controlledNodeCount(OWNER.AI);
    if (aiNodes === 0) {
      state.phase = "won";
      messageEl.textContent = "Victory";
      messageEl.hidden = false;
    } else if (playerNodes === 0) {
      state.phase = "lost";
      messageEl.textContent = "Defeat";
      messageEl.hidden = false;
      clearSelection();
    }
  }

  function updateHud() {
    const playerNodes = controlledNodeCount(OWNER.PLAYER);
    const aiNodes = controlledNodeCount(OWNER.AI);
    const playerUnits = unitCount(OWNER.PLAYER);
    const aiUnits = unitCount(OWNER.AI);
    const movingPlayerCount = state.units.filter(
      (unit) => unit.owner === OWNER.PLAYER && unit.state === "moving",
    ).length;
    const movingAiCount = state.units.filter(
      (unit) => unit.owner === OWNER.AI && unit.state === "moving",
    ).length;
    const guardingPlayerCount = state.units.filter(
      (unit) => unit.owner === OWNER.PLAYER && unit.state === "guarding",
    ).length;
    const guardingAiCount = state.units.filter(
      (unit) => unit.owner === OWNER.AI && unit.state === "guarding",
    ).length;

    nodeScoreEl.textContent = `${playerNodes} - ${aiNodes}`;
    unitScoreEl.textContent = `${playerUnits} - ${aiUnits}`;
    selectedEl.textContent = String(state.selected.size);
    shell.dataset.phase = state.phase;
    shell.dataset.aiEnabled = String(AI_ENABLED);
    shell.dataset.playerNodes = String(playerNodes);
    shell.dataset.aiNodes = String(aiNodes);
    shell.dataset.playerUnits = String(playerUnits);
    shell.dataset.aiUnits = String(aiUnits);
    shell.dataset.selected = String(state.selected.size);
    shell.dataset.movingPlayer = String(movingPlayerCount);
    shell.dataset.movingAi = String(movingAiCount);
    shell.dataset.guardingPlayer = String(guardingPlayerCount);
    shell.dataset.guardingAi = String(guardingAiCount);
    shell.dataset.aiOrder = state.ai.lastOrder;
    shell.dataset.nodes = JSON.stringify(
      state.nodes.map((node) => ({
        id: node.id,
        owner: node.owner,
        x: Math.round(node.x),
        y: Math.round(node.y),
        radius: Math.round(node.radius),
        hp: node.hp,
        captureRemaining: node.captureRemaining,
        stationed:
          node.owner === OWNER.NEUTRAL
            ? 0
            : stationedUnitsAt(node.id, node.owner).length,
      })),
    );

    if (state.phase === "won") {
      statusEl.textContent = "Opponent eliminated";
    } else if (state.phase === "lost") {
      statusEl.textContent = "Board lost";
    } else if (!AI_ENABLED) {
      statusEl.textContent = "AI paused";
    } else {
      statusEl.textContent = `AI: ${state.ai.lastOrder}`;
    }
  }

  function update(dt) {
    if (state.phase === "playing") {
      updateNodes(dt);
      updateUnits(dt);
      resolveGuardInterceptions();
      updateAi(dt);
      checkWinLoss();
    } else {
      updateUnits(dt * 0.25);
    }
    updateHud();
  }

  function drawBackground() {
    ctx.clearRect(0, 0, state.width, state.height);
    ctx.fillStyle = "#f7f4ec";
    ctx.fillRect(0, 0, state.width, state.height);

    ctx.save();
    ctx.strokeStyle = "rgba(68, 64, 58, 0.045)";
    ctx.lineWidth = 1;
    const spacing = 48;
    for (let x = 0; x <= state.width; x += spacing) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, state.height);
      ctx.stroke();
    }
    for (let y = 0; y <= state.height; y += spacing) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(state.width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawConnections() {
    ctx.save();
    ctx.lineWidth = 1;
    state.nodes.forEach((node) => {
      const neighbors = state.nodes
        .filter((candidate) => candidate.id !== node.id)
        .map((candidate) => ({
          node: candidate,
          d: distance(node.x, node.y, candidate.x, candidate.y),
        }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 3);

      neighbors.forEach(({ node: neighbor, d }) => {
        if (node.id > neighbor.id || d > 430) {
          return;
        }
        ctx.strokeStyle = "rgba(68, 64, 58, 0.13)";
        ctx.beginPath();
        ctx.moveTo(node.x, node.y);
        ctx.lineTo(neighbor.x, neighbor.y);
        ctx.stroke();
      });
    });
    ctx.restore();
  }

  function drawNode(node) {
    const colors = COLORS[node.owner];

    ctx.save();
    if (node.flash > 0) {
      ctx.globalAlpha = 0.18 * node.flash;
      ctx.fillStyle = colors.line;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius + 9, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = colors.fill;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius, 0, TAU);
    ctx.fill();

    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.line;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius, 0, TAU);
    ctx.stroke();

    ctx.restore();
  }

  function drawNodeLabel(node) {
    const colors = COLORS[node.owner];
    const text =
      node.owner === OWNER.NEUTRAL
        ? String(Math.max(0, node.captureRemaining))
        : String(Math.max(0, node.hp));

    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = colors.text;
    ctx.font = "700 16px Inter, system-ui, sans-serif";
    ctx.fillText(text, node.x, node.y);
    ctx.restore();
  }

  function drawUnit(unit) {
    const colors = COLORS[unit.owner];
    ctx.save();

    if (unit.state === "moving" && unit.trail.length > 1) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = unit.owner === OWNER.PLAYER
        ? "rgba(35, 99, 63, 0.38)"
        : "rgba(153, 58, 46, 0.34)";
      ctx.beginPath();
      ctx.moveTo(unit.trail[0].x, unit.trail[0].y);
      for (let i = 1; i < unit.trail.length; i += 1) {
        ctx.lineTo(unit.trail[i].x, unit.trail[i].y);
      }
      ctx.stroke();
    }

    ctx.fillStyle = colors.unit;
    ctx.beginPath();
    ctx.arc(unit.x, unit.y, unit.selected ? 4.6 : 3.3, 0, TAU);
    ctx.fill();

    if (unit.selected) {
      ctx.strokeStyle = "#2f6fab";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(unit.x, unit.y, 7, 0, TAU);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawHoverAndSelection() {
    if (state.mouse.hoverNode && state.phase === "playing") {
      const node = state.mouse.hoverNode;
      ctx.save();
      ctx.strokeStyle = "#2f6fab";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius + 12, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    if (state.selected.size > 0 && state.mouse.hoverNode && !state.mouse.down) {
      const selectedUnits = state.units.filter((unit) => state.selected.has(unit.id));
      if (selectedUnits.length) {
        const cx =
          selectedUnits.reduce((sum, unit) => sum + unit.x, 0) / selectedUnits.length;
        const cy =
          selectedUnits.reduce((sum, unit) => sum + unit.y, 0) / selectedUnits.length;
        ctx.save();
        ctx.strokeStyle = "rgba(47, 111, 171, 0.42)";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 7]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(state.mouse.hoverNode.x, state.mouse.hoverNode.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (state.mouse.down && state.mouse.dragging) {
      const circle = dragCircleFromEdge(
        state.mouse.startX,
        state.mouse.startY,
        state.mouse.x,
        state.mouse.y,
      );
      ctx.save();
      ctx.fillStyle = "rgba(47, 111, 171, 0.08)";
      ctx.strokeStyle = "#2f6fab";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(circle.x, circle.y, circle.radius, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function render() {
    drawBackground();
    drawConnections();

    state.nodes.forEach(drawNode);
    state.units.forEach(drawUnit);
    state.nodes.forEach(drawNodeLabel);
    drawHoverAndSelection();
  }

  function frame(now) {
    const dt = clamp((now - state.lastTime) / 1000, 0, 0.05);
    state.lastTime = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (state.phase !== "playing") {
      return;
    }
    const point = pointerPosition(event);
    state.mouse.id = event.pointerId;
    state.mouse.down = true;
    state.mouse.dragging = false;
    state.mouse.x = point.x;
    state.mouse.y = point.y;
    state.mouse.startX = point.x;
    state.mouse.startY = point.y;
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    const point = pointerPosition(event);
    state.mouse.x = point.x;
    state.mouse.y = point.y;
    state.mouse.hoverNode = hitNode(point.x, point.y);

    if (!state.mouse.down || state.mouse.id !== event.pointerId) {
      return;
    }

    const dragDistance = distance(
      state.mouse.startX,
      state.mouse.startY,
      state.mouse.x,
      state.mouse.y,
    );
    if (dragDistance > 5) {
      state.mouse.dragging = true;
    }
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!state.mouse.down || state.mouse.id !== event.pointerId) {
      return;
    }

    const point = pointerPosition(event);
    const dragDistance = distance(
      state.mouse.startX,
      state.mouse.startY,
      point.x,
      point.y,
    );

    if (state.mouse.dragging && dragDistance > 10) {
      const circle = dragCircleFromEdge(
        state.mouse.startX,
        state.mouse.startY,
        point.x,
        point.y,
      );
      selectUnitsInCircle(circle.x, circle.y, circle.radius);
    } else {
      const node = hitNode(point.x, point.y);
      if (node && state.selected.size > 0) {
        dispatchSelected(node);
      } else if (!node && state.selected.size > 0) {
        dispatchSelectedToPoint(point.x, point.y);
      } else if (node && node.owner === OWNER.PLAYER) {
        selectPlayerNode(node);
      } else {
        clearSelection();
      }
    }

    state.mouse.down = false;
    state.mouse.dragging = false;
    state.mouse.id = null;
    state.mouse.hoverNode = hitNode(point.x, point.y);
  });

  canvas.addEventListener("pointercancel", () => {
    state.mouse.down = false;
    state.mouse.dragging = false;
    state.mouse.id = null;
  });

  restartEl.addEventListener("click", () => {
    newGame();
  });

  window.addEventListener("resize", resize);

  resize();
  newGame();
  requestAnimationFrame(frame);
})();
