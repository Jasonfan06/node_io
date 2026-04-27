#!/usr/bin/env node
"use strict";

const { performance } = require("node:perf_hooks");

const OWNER = {
  PLAYER: "player",
  AI: "ai",
  NEUTRAL: "neutral",
};

const CAPTURED_NODE_HP = 0;
const AI_HORIZON = 22;
const AI_AVERAGE_SPEED = ((112 + 146) / 2) * (2 / 3);
const AI_RESPONSE_DELAY = 0.35;
const GUARD_RADIUS = 28;
const MAX_UNITS = 900;
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 800;
const DT = 0.28;
const MAX_TIME = 260;
const BASE_PRODUCTION_RATE = 0.32;
const HP_PRODUCTION_LOG_WEIGHT = 0.24;

const BASE_PARAMS = {
  name: "baseline",
  minNodeReserve: 2,
  safetyMargin: 2,
  maxCandidates: 22,
  expansionBonus: 36,
  expansionValueWeight: 1.4,
  expansionCostWeight: 0.9,
  expansionContestScale: 0.12,
  attackValueWeight: 1.45,
  attackCostWeight: 1.15,
  attackAdvantageGate: 28,
  attackAdvantageWeight: 1.8,
  attackNeedPadding: 2,
  productionWeight: 260,
  unitWeight: 3.2,
  hpWeight: 1.15,
  nodeValueWeight: 5.5,
  influenceOwnWeight: 0.18,
  influenceEnemyWeight: 0.1,
  riskWeight: 12,
  exposureWeight: 8,
  robustAverageWeight: 0.12,
  orderThreshold: 1.5,
  frontReserveScale: 0,
  frontReserveCap: 0,
  maxOrders: 1,
  maxDefenseOrders: 1,
  pressureAttackGate: 28,
  expansionLimit: 7,
  attackLimit: 6,
  supplyLimit: 5,
  investLimit: 4,
  guardLimit: 4,
  allowEarlyGuards: false,
  reinforceFraction: 0.45,
  reinforceMax: 12,
  investFraction: 0.35,
  investMax: 4,
  guardCapMultiplier: 2,
  decisiveNodeLead: 2,
  decisiveUnitLead: 24,
  finishBias: 0,
  finishOverkill: 0,
  strongOpponentWeight: 0,
  allowPartialExpansion: false,
  partialExpansionMinFraction: 0.42,
  partialExpansionMinCommit: 8,
  partialExpansionPenalty: 1.4,
  cheapExpansionThreshold: 12,
  cheapExpansionBonus: 0,
  nearExpansionBonus: 0,
};

const ITERATIONS = {
  baseline: { ...BASE_PARAMS, name: "baseline" },
  i1_expansion: {
    ...BASE_PARAMS,
    name: "i1_expansion",
    expansionBonus: 45,
    expansionContestScale: 0.08,
    expansionCostWeight: 0.74,
    orderThreshold: 0.9,
    expansionLimit: 9,
  },
  i2_pressure: {
    ...BASE_PARAMS,
    name: "i2_pressure",
    expansionBonus: 42,
    expansionContestScale: 0.09,
    attackAdvantageGate: 18,
    pressureAttackGate: 16,
    attackAdvantageWeight: 2.25,
    attackNeedPadding: 1,
    orderThreshold: 0.65,
    finishBias: 24,
    finishOverkill: 1,
  },
  i3_reserve: {
    ...BASE_PARAMS,
    name: "i3_reserve",
    expansionBonus: 42,
    expansionContestScale: 0.1,
    attackAdvantageGate: 20,
    pressureAttackGate: 18,
    attackAdvantageWeight: 2.1,
    orderThreshold: 0.8,
    frontReserveScale: 0.11,
    frontReserveCap: 3,
    riskWeight: 15,
    finishBias: 18,
    finishOverkill: 1,
  },
  i4_multi: {
    ...BASE_PARAMS,
    name: "i4_multi",
    expansionBonus: 44,
    expansionContestScale: 0.08,
    expansionCostWeight: 0.76,
    attackAdvantageGate: 16,
    pressureAttackGate: 14,
    attackAdvantageWeight: 2.35,
    attackNeedPadding: 1,
    orderThreshold: 0.35,
    frontReserveScale: 0.08,
    frontReserveCap: 2,
    maxOrders: 2,
    maxDefenseOrders: 2,
    finishBias: 32,
    finishOverkill: 2,
  },
  final: {
    ...BASE_PARAMS,
    name: "final",
    expansionBonus: 16,
    expansionValueWeight: 1.05,
    expansionCostWeight: 1.9,
    expansionContestScale: 0.06,
    attackValueWeight: 3.6,
    attackCostWeight: 0.45,
    attackAdvantageGate: 0,
    pressureAttackGate: 0,
    attackAdvantageWeight: 3.4,
    attackNeedPadding: 1,
    orderThreshold: 0,
    minNodeReserve: 0,
    frontReserveScale: 0,
    frontReserveCap: 0,
    maxOrders: 3,
    maxDefenseOrders: 2,
    investMax: 0,
    finishBias: 65,
    finishOverkill: 2,
    allowEarlyGuards: false,
    allowPartialExpansion: false,
  },
};

function makeRng(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function rand(rng, min, max) {
  return rng() * (max - min) + min;
}

function randInt(rng, min, max) {
  return Math.floor(rand(rng, min, max + 1));
}

function distance(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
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

function productionRateFromHp(hp) {
  return BASE_PRODUCTION_RATE + Math.log1p(Math.max(0, hp)) * HP_PRODUCTION_LOG_WEIGHT;
}

function maxStationedForHp(hp) {
  return Math.round(28 + Math.max(0, hp) * 1.6);
}

function nodeRadius(node) {
  if (node.owner === OWNER.NEUTRAL) {
    return clamp(18 + node.captureRequired * 0.55, 20, 32);
  }
  return clamp(18 + Math.sqrt(Math.max(1, node.hp)) * 3.1 + node.hp * 0.08, 22, 58);
}

function travelTimeBetween(a, b) {
  return distance(a.x, a.y, b.x, b.y) / AI_AVERAGE_SPEED;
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

function createNode(game, owner, x, y, options = {}) {
  const hp = owner === OWNER.NEUTRAL ? 0 : (options.hp ?? randInt(game.rng, 8, 16));
  const captureRequired =
    owner === OWNER.NEUTRAL
      ? (options.captureRequired ?? randInt(game.rng, 0, 80))
      : 0;
  const node = {
    id: game.nextNodeId++,
    owner,
    x,
    y,
    hp,
    captureRequired,
    captureRemaining: captureRequired,
    production: 0,
    radius: 24,
    stationed: ownerCounts(),
  };
  node.radius = nodeRadius(node);
  game.nodes.push(node);
  return node;
}

function findNodeSpot(game, region, radius) {
  const topSafe = game.height < 620 ? 106 : 116;
  const xMin = game.width * region.x0;
  const xMax = game.width * region.x1;
  const yMin = Math.max(topSafe, game.height * region.y0);
  const yMax = game.height * region.y1;

  for (let attempt = 0; attempt < 180; attempt += 1) {
    const x = rand(game.rng, xMin, xMax);
    const y = rand(game.rng, yMin, yMax);
    const clear = game.nodes.every(
      (node) => distance(x, y, node.x, node.y) > radius + node.radius + 76,
    );
    if (clear) {
      return { x, y };
    }
  }

  for (let attempt = 0; attempt < 260; attempt += 1) {
    const x = rand(game.rng, 64, game.width - 64);
    const y = rand(game.rng, topSafe, game.height - 64);
    const clear = game.nodes.every(
      (node) => distance(x, y, node.x, node.y) > radius + node.radius + 50,
    );
    if (clear) {
      return { x, y };
    }
  }

  return {
    x: rand(game.rng, 70, game.width - 70),
    y: rand(game.rng, topSafe, game.height - 70),
  };
}

function placeNode(game, owner, region, options = {}) {
  const estimatedRadius =
    owner === OWNER.NEUTRAL
      ? clamp(18 + (options.captureRequired ?? 12) * 0.55, 20, 32)
      : clamp(18 + Math.sqrt(options.hp ?? 12) * 3.1 + (options.hp ?? 12) * 0.08, 22, 58);
  const spot = findNodeSpot(game, region, estimatedRadius);
  return createNode(game, owner, spot.x, spot.y, options);
}

function addStationed(node, owner, count) {
  node.stationed[owner] += count;
}

function createGame(seed, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  const game = {
    rng: makeRng(seed),
    width,
    height,
    nodes: [],
    fleets: [],
    guards: [],
    nextNodeId: 1,
    time: 0,
    peakUnits: 70,
    peakFleets: 0,
    decisions: ownerCounts(),
    orders: ownerCounts(),
    decisionMs: ownerCounts(),
  };

  const totalNodes = clamp(Math.round((width * height) / 125000) + 8, 10, 15);
  const playerHome = placeNode(
    game,
    OWNER.PLAYER,
    { x0: 0.08, x1: 0.27, y0: 0.45, y1: 0.82 },
    { hp: 16 },
  );
  const aiHome = placeNode(
    game,
    OWNER.AI,
    { x0: 0.73, x1: 0.92, y0: 0.22, y1: 0.6 },
    { hp: 16 },
  );
  const playerOutpost = placeNode(
    game,
    OWNER.PLAYER,
    { x0: 0.18, x1: 0.38, y0: 0.24, y1: 0.68 },
    { hp: 10 },
  );
  const aiOutpost = placeNode(
    game,
    OWNER.AI,
    { x0: 0.62, x1: 0.84, y0: 0.43, y1: 0.86 },
    { hp: 10 },
  );

  addStationed(playerHome, OWNER.PLAYER, 22);
  addStationed(playerOutpost, OWNER.PLAYER, 13);
  addStationed(aiHome, OWNER.AI, 22);
  addStationed(aiOutpost, OWNER.AI, 13);

  for (let i = game.nodes.length; i < totalNodes; i += 1) {
    placeNode(
      game,
      OWNER.NEUTRAL,
      { x0: 0.14, x1: 0.86, y0: 0.22, y1: 0.9 },
      { captureRequired: randInt(game.rng, 0, 80) },
    );
  }

  return game;
}

function cloneSnapshot(game) {
  const nodes = game.nodes.map((node) => ({
    id: node.id,
    owner: node.owner,
    x: node.x,
    y: node.y,
    hp: node.hp,
    captureRequired: node.captureRequired,
    captureRemaining: node.captureRemaining,
    production: node.production,
    radius: node.radius,
    stationed: ownerCounts(node.stationed[OWNER.PLAYER], node.stationed[OWNER.AI]),
  }));
  return {
    width: game.width,
    height: game.height,
    nodes,
    nodeMap: new Map(nodes.map((node) => [node.id, node])),
    fleets: game.fleets.map((fleet) => ({ ...fleet })),
    guards: game.guards.map((guard) => ({ ...guard })),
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

function potentialThreatTo(snapshot, node, owner, params, horizon = AI_HORIZON) {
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
    return sum + mobile * urgency * 0.42 * (params.threatWeight || 1);
  }, 0);
}

function reserveForNode(snapshot, node, owner, params) {
  const stationed = stationedOn(node, owner);
  if (stationed <= 0 || node.owner !== owner) {
    return 0;
  }

  const knownThreat = knownInboundTo(snapshot, node, otherOwner(owner), AI_HORIZON * 0.75);
  const knownSupport = knownInboundTo(snapshot, node, owner, AI_HORIZON * 0.75);
  const uncoveredThreat = Math.max(0, knownThreat - knownSupport - node.hp);
  const baseReserve = Math.min(params.minNodeReserve, stationed);
  const frontReserve = Math.min(
    params.frontReserveCap,
    Math.ceil(potentialThreatTo(snapshot, node, owner, params, AI_HORIZON * 0.55) * params.frontReserveScale),
  );
  const reserve = Math.ceil(baseReserve + uncoveredThreat + frontReserve);

  return Math.min(stationed, reserve);
}

function availableFromNode(snapshot, node, owner, params, reserved = new Map()) {
  const alreadyReserved = reserved.get(node.id) || 0;
  return Math.max(
    0,
    stationedOn(node, owner) - reserveForNode(snapshot, node, owner, params) - alreadyReserved,
  );
}

function nodeStrategicValue(snapshot, node, owner, params = BASE_PARAMS) {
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

  return 9 + futureProduction * 85 + centrality * 5 + frontValue * 6 + (params.valueBias || 0);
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
    stationed.set(
      node.id,
      ownerCounts(stationedOn(node, OWNER.PLAYER), stationedOn(node, OWNER.AI)),
    );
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

function snapshotFromSim(sim) {
  const nodes = sim.nodes.map((node) => {
    const counts = sim.stationed.get(node.id) || ownerCounts();
    return {
      id: node.id,
      owner: node.owner,
      x: node.x,
      y: node.y,
      hp: node.hp,
      captureRequired: node.captureRequired,
      captureRemaining: node.captureRemaining,
      production: node.production,
      radius: node.radius,
      stationed: ownerCounts(counts[OWNER.PLAYER], counts[OWNER.AI]),
    };
  });

  return {
    width: sim.width,
    height: sim.height,
    nodes,
    nodeMap: new Map(nodes.map((node) => [node.id, node])),
    fleets: sim.fleets.map((fleet) => ({ ...fleet })),
    guards: sim.guards.map((guard) => ({ ...guard })),
  };
}

function simStationed(sim, nodeId, owner) {
  return sim.stationed.get(nodeId)?.[owner] || 0;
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

function fleetGuardExposure(guards, fleet) {
  if (
    fleet.sourceX === null ||
    fleet.sourceY === null ||
    fleet.targetX === null ||
    fleet.targetY === null
  ) {
    return 0;
  }

  return guards.reduce((sum, guard) => {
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
    fleet.exposure = fleetGuardExposure(sim.guards, fleet);
    if (!fleet.invest && fleet.exposure > 0) {
      fleet.count = Math.max(0, fleet.count - Math.min(fleet.count, fleet.exposure));
    }
    if (fleet.count > 0) {
      sim.fleets.push(fleet);
    }
  });
}

function simulateFuture(snapshot, owner, order, params, opponentPolicy = "none", horizon = AI_HORIZON) {
  const sim = createSim(snapshot);
  applyOrderToSim(sim, order, owner);
  applyOrderToSim(
    sim,
    buildOpponentResponse(snapshot, owner, order, params, opponentPolicy),
    otherOwner(owner),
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

function simulateFutureAgainstOrder(snapshot, owner, order, responseOrder, params, horizon = AI_HORIZON) {
  const sim = createSim(snapshot);
  applyOrderToSim(sim, order, owner);
  applyOrderToSim(sim, responseOrder, otherOwner(owner), AI_RESPONSE_DELAY);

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

function buildNodeTransferOrder(snapshot, owner, type, target, required, params, options = {}) {
  const needed = Math.max(1, Math.ceil(required));
  const reserved = new Map();
  const legs = [];
  let remaining = needed;
  const sources = snapshot.nodes
    .filter((node) => node.owner === owner && (options.includeTarget || node.id !== target.id))
    .sort((a, b) => {
      const travelA = travelTimeBetween(a, target);
      const travelB = travelTimeBetween(b, target);
      const surplusA = availableFromNode(snapshot, a, owner, params);
      const surplusB = availableFromNode(snapshot, b, owner, params);
      return travelA - surplusA * 0.08 - (travelB - surplusB * 0.08);
    });

  sources.forEach((source) => {
    if (remaining <= 0) {
      return;
    }

    const available = availableFromNode(snapshot, source, owner, params, reserved);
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

function buildFixedSourceOrder(snapshot, owner, type, source, target, count, params, options = {}) {
  const available = availableFromNode(snapshot, source, owner, params);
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

function buildPointOrder(snapshot, owner, type, x, y, count, params, options = {}) {
  const targetPoint = { x, y };
  const source = snapshot.nodes
    .filter((node) => node.owner === owner && availableFromNode(snapshot, node, owner, params) > 0)
    .sort((a, b) => travelTimeBetween(a, targetPoint) - travelTimeBetween(b, targetPoint))[0];
  if (!source) {
    return null;
  }

  const committed = Math.min(Math.floor(count), availableFromNode(snapshot, source, owner, params));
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

function defenseNeed(snapshot, node, owner, params) {
  if (node.owner !== owner) {
    return 0;
  }

  const enemy = otherOwner(owner);
  const events = snapshot.fleets
    .filter((fleet) => fleet.targetId === node.id && fleet.eta <= AI_HORIZON * 0.7)
    .sort((a, b) => a.eta - b.eta);
  if (!events.some((fleet) => fleet.owner === enemy)) {
    return 0;
  }

  let time = 0;
  let hp = node.hp;
  let stationed = stationedOn(node, owner);
  let production = node.production;
  let worstMargin = stationed + hp;

  events.forEach((fleet) => {
    const dt = Math.max(0, fleet.eta - time);
    const cap = maxStationedForHp(hp);
    production += productionRateFor(owner, hp) * dt;
    while (production >= 1 && stationed < cap) {
      stationed += 1;
      production -= 1;
    }
    time = fleet.eta;

    if (fleet.owner === owner) {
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

  return Math.max(0, params.safetyMargin - worstMargin);
}

function generateDefenseCandidates(snapshot, owner, params) {
  return snapshot.nodes
    .filter((node) => node.owner === owner)
    .map((node) => {
      const need = defenseNeed(snapshot, node, owner, params);
      if (need <= 0) {
        return null;
      }
      return buildNodeTransferOrder(snapshot, owner, "defend", node, need, params, {
        allowPartial: true,
        scoreBias: 70 + need * 8,
      });
    })
    .filter(Boolean);
}

function generateExpansionCandidates(snapshot, owner, params) {
  return snapshot.nodes
    .filter((node) => node.owner === OWNER.NEUTRAL)
    .map((node) => {
      const contestRisk =
        potentialThreatTo(snapshot, node, owner, params, AI_HORIZON) * params.expansionContestScale;
      const required = node.captureRemaining + 1 + Math.ceil(contestRisk);
      let order = buildNodeTransferOrder(snapshot, owner, "capture", node, required, params, {
        scoreBias:
          params.expansionBonus +
          nodeStrategicValue(snapshot, node, owner, params) * params.expansionValueWeight -
          required * params.expansionCostWeight,
      });
      if (!order && params.allowPartialExpansion) {
        order = buildNodeTransferOrder(snapshot, owner, "capture-partial", node, required, params, {
          allowPartial: true,
          scoreBias:
            params.expansionBonus * 0.48 +
            nodeStrategicValue(snapshot, node, owner, params) * params.expansionValueWeight * 0.52 -
            required * params.expansionCostWeight,
        });
        if (order) {
          const minCommit = Math.min(
            required,
            Math.max(params.partialExpansionMinCommit, Math.ceil(required * params.partialExpansionMinFraction)),
          );
          if (order.committed < minCommit) {
            return null;
          }
          const completion = order.committed / Math.max(1, required);
          order.scoreBias +=
            completion * params.expansionBonus -
            (required - order.committed) * params.partialExpansionPenalty;
        }
      }
      if (!order) {
        return null;
      }
      const closestOwn = snapshot.nodes
        .filter((candidate) => candidate.owner === owner)
        .reduce((best, candidate) => Math.min(best, travelTimeBetween(candidate, node)), AI_HORIZON);
      order.scoreBias += Math.max(0, 12 - closestOwn);
      if (required <= params.cheapExpansionThreshold) {
        order.scoreBias += params.cheapExpansionBonus;
      }
      order.scoreBias += Math.max(0, 12 - closestOwn) * params.nearExpansionBonus;
      return order;
    })
    .filter(Boolean)
    .sort((a, b) => b.scoreBias - a.scoreBias)
    .slice(0, params.expansionLimit);
}

function attackNeed(snapshot, target, owner, params) {
  const enemy = otherOwner(owner);
  const sourceEta = snapshot.nodes
    .filter((node) => node.owner === owner && availableFromNode(snapshot, node, owner, params) > 0)
    .reduce((best, source) => Math.min(best, travelTimeBetween(source, target)), AI_HORIZON);
  const projectedProduction = productionRateFor(enemy, target.hp) * Math.min(sourceEta, AI_HORIZON);
  const projectedDefenders =
    stationedOn(target, enemy) +
    target.hp +
    Math.floor(projectedProduction) +
    knownInboundTo(snapshot, target, enemy, sourceEta + AI_RESPONSE_DELAY);

  return projectedDefenders + params.safetyMargin + params.attackNeedPadding;
}

function generateAttackCandidates(snapshot, owner, params) {
  const enemy = otherOwner(owner);
  const unitAdvantage = snapshotTotalUnits(snapshot, owner) - snapshotTotalUnits(snapshot, enemy);
  const nodeLead =
    snapshot.nodes.filter((node) => node.owner === owner).length -
    snapshot.nodes.filter((node) => node.owner === enemy).length;
  return snapshot.nodes
    .filter((node) => node.owner === enemy)
    .map((node) => {
      const required = attackNeed(snapshot, node, owner, params);
      const decisiveBias =
        nodeLead >= params.decisiveNodeLead || unitAdvantage >= params.decisiveUnitLead
          ? params.finishBias
          : 0;
      return buildNodeTransferOrder(
        snapshot,
        owner,
        "attack",
        node,
        required + (decisiveBias > 0 ? params.finishOverkill : 0),
        params,
        {
          scoreBias:
            nodeStrategicValue(snapshot, node, owner, params) * params.attackValueWeight -
            required * params.attackCostWeight +
            Math.max(0, unitAdvantage - params.attackAdvantageGate) * params.attackAdvantageWeight +
            decisiveBias,
        },
      );
    })
    .filter(Boolean)
    .sort((a, b) => b.scoreBias - a.scoreBias)
    .slice(0, params.attackLimit);
}

function generateSupplyCandidates(snapshot, owner, params) {
  const enemy = otherOwner(owner);
  const enemyNodes = snapshot.nodes.filter((node) => node.owner === enemy);
  if (!enemyNodes.length) {
    return [];
  }

  return snapshot.nodes
    .filter((source) => source.owner === owner && availableFromNode(snapshot, source, owner, params) >= 7)
    .map((source) => {
      const nearestEnemy = enemyNodes
        .map((target) => ({ target, eta: travelTimeBetween(source, target) }))
        .sort((a, b) => a.eta - b.eta)[0]?.target;
      if (!nearestEnemy) {
        return null;
      }

      const target = snapshot.nodes
        .filter((node) => node.owner === owner && node.id !== source.id)
        .filter((node) => travelTimeBetween(node, nearestEnemy) + 0.8 < travelTimeBetween(source, nearestEnemy))
        .sort((a, b) => {
          const aStrength = stationedOn(a, owner) + a.hp;
          const bStrength = stationedOn(b, owner) + b.hp;
          return travelTimeBetween(a, nearestEnemy) + aStrength * 0.04 -
            (travelTimeBetween(b, nearestEnemy) + bStrength * 0.04);
        })[0];
      if (!target) {
        return null;
      }

      const count = Math.min(
        params.reinforceMax,
        Math.floor(availableFromNode(snapshot, source, owner, params) * params.reinforceFraction),
      );
      return buildFixedSourceOrder(snapshot, owner, "reinforce", source, target, count, params, {
        scoreBias: 8 + count,
      });
    })
    .filter(Boolean)
    .slice(0, params.supplyLimit);
}

function generateInvestCandidates(snapshot, owner, params) {
  const ownNodeCount = snapshot.nodes.filter((node) => node.owner === owner).length;
  const neutralCount = snapshot.nodes.filter((node) => node.owner === OWNER.NEUTRAL).length;
  if (ownNodeCount < 4 && neutralCount > 0) {
    return [];
  }

  return snapshot.nodes
    .filter((node) => node.owner === owner && node.hp < 18)
    .map((node) => {
      const knownThreat = knownInboundTo(snapshot, node, otherOwner(owner), AI_HORIZON * 0.5);
      const available = availableFromNode(snapshot, node, owner, params);
      if (knownThreat > 0 || available < 7) {
        return null;
      }

      const count = Math.min(params.investMax, Math.floor(available * params.investFraction), 18 - node.hp);
      if (count <= 0) {
        return null;
      }

      return buildFixedSourceOrder(snapshot, owner, "invest", node, node, count, params, {
        invest: true,
        scoreBias: 4 + count * 1.5,
      });
    })
    .filter(Boolean)
    .slice(0, params.investLimit);
}

function generateGuardCandidates(snapshot, owner, params) {
  const enemy = otherOwner(owner);
  const enemyNodes = snapshot.nodes.filter((node) => node.owner === enemy);
  const ownNodeCount = snapshot.nodes.filter((node) => node.owner === owner).length;
  const neutralCount = snapshot.nodes.filter((node) => node.owner === OWNER.NEUTRAL).length;
  const guardCount = snapshot.guards.filter((guard) => guard.owner === owner).length;
  if (
    !enemyNodes.length ||
    (!params.allowEarlyGuards && ownNodeCount < 5 && neutralCount > 0) ||
    guardCount >= Math.max(4, ownNodeCount * params.guardCapMultiplier)
  ) {
    return [];
  }

  return snapshot.nodes
    .filter((node) => node.owner === owner)
    .map((front) => {
      const nearestEnemy = enemyNodes
        .map((target) => ({ target, eta: travelTimeBetween(front, target) }))
        .sort((a, b) => a.eta - b.eta)[0];
      if (!nearestEnemy || nearestEnemy.eta > AI_HORIZON * 0.65) {
        return null;
      }

      const x = front.x * 0.68 + nearestEnemy.target.x * 0.32;
      const y = front.y * 0.68 + nearestEnemy.target.y * 0.32;
      const existingGuards = snapshot.guards.filter(
        (guard) => guard.owner === owner && distance(guard.x, guard.y, x, y) < GUARD_RADIUS * 1.8,
      ).length;
      if (existingGuards >= 2) {
        return null;
      }

      const vulnerability =
        potentialThreatTo(snapshot, front, owner, params, AI_HORIZON * 0.55) -
        (stationedOn(front, owner) + front.hp) * 0.12;
      const count = clamp(Math.ceil(1 + vulnerability * 0.1), 1, 2);
      return buildPointOrder(snapshot, owner, "guard", x, y, count, params, {
        scoreBias: 2 + Math.max(0, vulnerability) * 0.6,
      });
    })
    .filter(Boolean)
    .slice(0, params.guardLimit);
}

function generateProactiveCandidates(snapshot, owner, params) {
  return [
    ...generateExpansionCandidates(snapshot, owner, params),
    ...generateAttackCandidates(snapshot, owner, params),
    ...generateSupplyCandidates(snapshot, owner, params),
    ...generateInvestCandidates(snapshot, owner, params),
    ...generateGuardCandidates(snapshot, owner, params),
  ]
    .sort((a, b) => b.scoreBias - a.scoreBias)
    .slice(0, params.maxCandidates);
}

function buildOpponentResponse(snapshot, owner, order, params, policy) {
  if (!policy || policy === "none") {
    return null;
  }

  const enemy = otherOwner(owner);
  if (policy === "defend" && order?.targetId !== null && order?.targetId !== undefined) {
    const target = nodeByIdFromSnapshot(snapshot, order.targetId);
    if (!target) {
      return null;
    }

    if (target.owner === enemy) {
      return buildNodeTransferOrder(
        snapshot,
        enemy,
        "opponent-defend",
        target,
        order.committed * 0.75 + 2,
        params,
        { allowPartial: true },
      );
    }

    if (target.owner === OWNER.NEUTRAL) {
      return buildNodeTransferOrder(
        snapshot,
        enemy,
        "opponent-contest",
        target,
        target.captureRemaining + 2,
        params,
        { allowPartial: true },
      );
    }
  }

  if (policy === "counter") {
    const target = snapshot.nodes
      .filter((node) => node.owner === owner)
      .sort((a, b) => {
        const strengthA = stationedOn(a, owner) + a.hp;
        const strengthB = stationedOn(b, owner) + b.hp;
        return strengthA - strengthB;
      })[0];
    if (!target) {
      return null;
    }
    return buildNodeTransferOrder(
      snapshot,
      enemy,
      "opponent-counter",
      target,
      stationedOn(target, owner) + target.hp + 2,
      params,
      { allowPartial: true },
    );
  }

  if (policy === "expand") {
    const target = snapshot.nodes
      .filter((node) => node.owner === OWNER.NEUTRAL)
      .sort((a, b) => {
        const valueA = nodeStrategicValue(snapshot, a, enemy, params) - a.captureRemaining;
        const valueB = nodeStrategicValue(snapshot, b, enemy, params) - b.captureRemaining;
        return valueB - valueA;
      })[0];
    if (!target) {
      return null;
    }
    return buildNodeTransferOrder(
      snapshot,
      enemy,
      "opponent-expand",
      target,
      target.captureRemaining + 2,
      params,
      { allowPartial: true },
    );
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

function scoreFuture(sim, owner, params) {
  const enemy = otherOwner(owner);
  const ownNodes = sim.nodes.filter((node) => node.owner === owner);
  const enemyNodes = sim.nodes.filter((node) => node.owner === enemy);
  if (enemyNodes.length === 0) {
    return 100000;
  }
  if (ownNodes.length === 0) {
    return -100000;
  }

  let nodeValue = 0;
  let influence = 0;
  let risk = 0;
  sim.nodes.forEach((node) => {
    const value = nodeStrategicValue(sim, node, owner, params);
    if (node.owner === owner) {
      nodeValue += value;
    } else if (node.owner === enemy) {
      nodeValue -= value;
    } else {
      nodeValue -= node.captureRemaining * 0.25;
    }

    const ownInfluence = simInfluenceAt(sim, node, owner);
    const enemyInfluence = simInfluenceAt(sim, node, enemy);
    influence +=
      (ownInfluence - enemyInfluence) *
      (node.owner === owner ? params.influenceOwnWeight : params.influenceEnemyWeight);

    if (node.owner === owner) {
      const margin = simStationed(sim, node.id, owner) + node.hp - enemyInfluence * 0.45;
      if (margin < params.safetyMargin) {
        risk += (params.safetyMargin - margin) * params.riskWeight;
      }
    }
  });

  const production = (simProduction(sim, owner) - simProduction(sim, enemy)) * params.productionWeight;
  const military =
    (simTotalUnits(sim, owner) - simTotalUnits(sim, enemy)) * params.unitWeight +
    (simHp(sim, owner) - simHp(sim, enemy)) * params.hpWeight;
  const travelExposure = sim.fleets.reduce((sum, fleet) => {
    return fleet.owner === owner ? sum + (fleet.exposure || 0) * params.exposureWeight : sum;
  }, 0);

  return production + military + nodeValue * params.nodeValueWeight + influence - risk - travelExposure;
}

function evaluateOrderRobustly(snapshot, owner, order, params) {
  const policies = ["none", "defend", "counter", "expand"];
  const scores = policies.map((policy) =>
    scoreFuture(simulateFuture(snapshot, owner, order, params, policy), owner, params),
  );
  const worst = Math.min(...scores);
  const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return worst + average * params.robustAverageWeight + (order?.scoreBias || 0);
}

function buildFallbackOrder(snapshot, owner, params) {
  const enemy = otherOwner(owner);
  const ownNodes = snapshot.nodes.filter((node) => node.owner === owner);
  const enemyTargets = snapshot.nodes
    .filter((node) => node.owner === enemy)
    .sort((a, b) => stationedOn(a, enemy) + a.hp - (stationedOn(b, enemy) + b.hp));
  const neutralTargets = snapshot.nodes
    .filter((node) => node.owner === OWNER.NEUTRAL)
    .sort((a, b) => a.captureRemaining - b.captureRemaining);

  for (const source of ownNodes) {
    const available = availableFromNode(snapshot, source, owner, params);
    if (available <= 4) {
      continue;
    }

    const weakEnemy = enemyTargets.find(
      (target) => stationedOn(target, enemy) + target.hp + 2 < available,
    );
    if (weakEnemy) {
      return buildFixedSourceOrder(
        snapshot,
        owner,
        "fallback-attack",
        source,
        weakEnemy,
        stationedOn(weakEnemy, enemy) + weakEnemy.hp + 3,
        params,
        { scoreBias: 3 },
      );
    }

      const easyNeutral = neutralTargets.find((target) => target.captureRemaining + 1 < available);
      if (easyNeutral) {
        return buildFixedSourceOrder(
        snapshot,
        owner,
        "fallback-capture",
        source,
        easyNeutral,
        easyNeutral.captureRemaining + 1,
        params,
          { scoreBias: 2 },
        );
      }

      if (params.allowPartialExpansion && neutralTargets.length > 0 && available >= params.partialExpansionMinCommit) {
        const partialNeutral = neutralTargets.find((target) => {
          const required = target.captureRemaining + 1;
          return available >= Math.max(
            params.partialExpansionMinCommit,
            Math.ceil(required * params.partialExpansionMinFraction),
          );
        });
        if (partialNeutral) {
          return buildFixedSourceOrder(
            snapshot,
            owner,
            "fallback-capture-partial",
            source,
            partialNeutral,
            available,
            params,
            { scoreBias: 1 },
          );
        }
      }
    }

    return null;
}

function canReserveOrder(snapshot, owner, order, params, reserved) {
  if (!order?.legs?.length) {
    return false;
  }

  return order.legs.every((leg) => {
    const source = nodeByIdFromSnapshot(snapshot, leg.sourceId);
    if (!source || source.owner !== owner) {
      return false;
    }
    return availableFromNode(snapshot, source, owner, params, reserved) >= leg.count;
  });
}

function reserveOrder(order, reserved) {
  order.legs.forEach((leg) => {
    reserved.set(leg.sourceId, (reserved.get(leg.sourceId) || 0) + leg.count);
  });
}

function selectRankedOrders(snapshot, owner, ranked, params, limit, baseline) {
  const selected = [];
  const reserved = new Map();
  for (const entry of ranked) {
    if (selected.length >= limit) {
      break;
    }
    if (entry.score <= baseline + params.orderThreshold && !entry.order.type.includes("defend")) {
      continue;
    }
    if (!canReserveOrder(snapshot, owner, entry.order, params, reserved)) {
      continue;
    }
    selected.push(entry.order);
    reserveOrder(entry.order, reserved);
  }
  return selected;
}

function chooseTunedOrders(snapshot, owner, params) {
  const baseline = evaluateOrderRobustly(snapshot, owner, null, params);
  const defenseCandidates = generateDefenseCandidates(snapshot, owner, params);
  const rankedDefense = defenseCandidates
    .map((order) => ({ order, score: evaluateOrderRobustly(snapshot, owner, order, params) }))
    .sort((a, b) => b.score - a.score);
  if (rankedDefense.length > 0) {
    return selectRankedOrders(
      snapshot,
      owner,
      rankedDefense,
      params,
      params.maxDefenseOrders,
      Number.NEGATIVE_INFINITY,
    );
  }

  let candidates = generateProactiveCandidates(snapshot, owner, params);
  const unitAdvantage =
    snapshotTotalUnits(snapshot, owner) - snapshotTotalUnits(snapshot, otherOwner(owner));
  if (unitAdvantage > params.pressureAttackGate) {
    const attacks = generateAttackCandidates(snapshot, owner, params);
    if (attacks.length > 0) {
      candidates = [...attacks, ...candidates].slice(0, params.maxCandidates);
    }
  }

  if (!candidates.length) {
    const fallback = buildFallbackOrder(snapshot, owner, params);
    return fallback ? [fallback] : [];
  }

  const ranked = candidates
    .map((order) => ({ order, score: evaluateOrderRobustly(snapshot, owner, order, params) }))
    .sort((a, b) => b.score - a.score);
  const selected = selectRankedOrders(snapshot, owner, ranked, params, params.maxOrders, baseline);
  if (selected.length > 0) {
    return selected;
  }

  const fallback = buildFallbackOrder(snapshot, owner, params);
  return fallback ? [fallback] : [];
}

function chooseIdleOrders() {
  return [];
}

function chooseGreedyOrders(snapshot, owner) {
  const params = ITERATIONS.baseline;
  const neutrals = snapshot.nodes
    .filter((node) => node.owner === OWNER.NEUTRAL)
    .sort((a, b) => a.captureRemaining - b.captureRemaining);
  for (const target of neutrals) {
    const source = snapshot.nodes
      .filter((node) => node.owner === owner && stationedOn(node, owner) > 3)
      .sort((a, b) => travelTimeBetween(a, target) - travelTimeBetween(b, target))[0];
    if (!source) {
      continue;
    }
    const available = Math.max(0, stationedOn(source, owner) - 2);
    if (available > target.captureRemaining) {
      const order = buildFixedSourceOrder(
        snapshot,
        owner,
        "greedy-capture",
        source,
        target,
        target.captureRemaining + 1,
        params,
      );
      return order ? [order] : [];
    }
  }

  const enemy = otherOwner(owner);
  const target = snapshot.nodes
    .filter((node) => node.owner === enemy)
    .sort((a, b) => stationedOn(a, enemy) + a.hp - (stationedOn(b, enemy) + b.hp))[0];
  if (!target) {
    return [];
  }

  const source = snapshot.nodes
    .filter((node) => node.owner === owner && stationedOn(node, owner) > 8)
    .sort((a, b) => travelTimeBetween(a, target) - travelTimeBetween(b, target))[0];
  if (!source) {
    return [];
  }
  const needed = stationedOn(target, enemy) + target.hp + 1;
  const order = buildFixedSourceOrder(snapshot, owner, "greedy-attack", source, target, needed, params);
  return order ? [order] : [];
}

function chooseRoutineOrders(snapshot, owner) {
  const params = {
    ...ITERATIONS.baseline,
    name: "routine",
    expansionBonus: 32,
    expansionContestScale: 0.03,
    attackAdvantageGate: 34,
    orderThreshold: 2.5,
    frontReserveScale: 0,
    maxOrders: 1,
  };
  return chooseTunedOrders(snapshot, owner, params);
}

const AGENTS = {
  idle: { name: "idle", choose: chooseIdleOrders },
  greedy: { name: "greedy", choose: chooseGreedyOrders },
  routine: { name: "routine", choose: chooseRoutineOrders },
  baseline: {
    name: "baseline",
    choose: (snapshot, owner) => chooseTunedOrders(snapshot, owner, ITERATIONS.baseline),
  },
  i1_expansion: {
    name: "i1_expansion",
    choose: (snapshot, owner) => chooseTunedOrders(snapshot, owner, ITERATIONS.i1_expansion),
  },
  i2_pressure: {
    name: "i2_pressure",
    choose: (snapshot, owner) => chooseTunedOrders(snapshot, owner, ITERATIONS.i2_pressure),
  },
  i3_reserve: {
    name: "i3_reserve",
    choose: (snapshot, owner) => chooseTunedOrders(snapshot, owner, ITERATIONS.i3_reserve),
  },
  i4_multi: {
    name: "i4_multi",
    choose: (snapshot, owner) => chooseTunedOrders(snapshot, owner, ITERATIONS.i4_multi),
  },
  final: {
    name: "final",
    choose: (snapshot, owner) => chooseTunedOrders(snapshot, owner, ITERATIONS.final),
  },
};

function produceGame(game, dt) {
  game.nodes.forEach((node) => {
    if (node.owner === OWNER.NEUTRAL) {
      return;
    }
    const cap = maxStationedForHp(node.hp);
    if (node.stationed[node.owner] >= cap) {
      return;
    }
    node.production += productionRateFor(node.owner, node.hp) * dt;
    while (node.production >= 1 && node.stationed[node.owner] < cap && totalUnits(game) < MAX_UNITS) {
      node.stationed[node.owner] += 1;
      node.production -= 1;
    }
  });
}

function captureNodeGame(node, owner, stationedCount = 0) {
  node.owner = owner;
  node.hp = CAPTURED_NODE_HP;
  node.captureRemaining = 0;
  node.production = 0;
  node.stationed[OWNER.PLAYER] = 0;
  node.stationed[OWNER.AI] = 0;
  if (owner !== OWNER.NEUTRAL) {
    node.stationed[owner] = Math.max(0, stationedCount);
  }
  node.radius = nodeRadius(node);
}

function resolveGameArrival(game, fleet) {
  const node = game.nodes.find((candidate) => candidate.id === fleet.targetId);
  let count = Math.floor(fleet.count);
  if (!node || count <= 0) {
    return;
  }

  if (node.owner === fleet.owner) {
    if (fleet.invest) {
      node.hp += count;
      node.radius = nodeRadius(node);
    } else {
      node.stationed[fleet.owner] += count;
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
    captureNodeGame(node, fleet.owner, count);
    return;
  }

  const defender = node.owner;
  const traded = Math.min(count, node.stationed[defender]);
  node.stationed[defender] -= traded;
  count -= traded;
  if (count <= 0) {
    return;
  }

  if (node.hp > 0) {
    const damage = Math.min(count, node.hp);
    node.hp -= damage;
    count -= damage;
    if (node.hp <= 0) {
      captureNodeGame(node, fleet.owner, count);
    } else {
      node.radius = nodeRadius(node);
    }
    return;
  }

  captureNodeGame(node, fleet.owner, count);
}

function advanceFleets(game, dt) {
  game.fleets.forEach((fleet) => {
    fleet.eta -= dt;
  });
  const arrived = game.fleets
    .filter((fleet) => fleet.eta <= 0)
    .sort((a, b) => a.eta - b.eta);
  game.fleets = game.fleets.filter((fleet) => fleet.eta > 0);
  arrived.forEach((fleet) => resolveGameArrival(game, fleet));
}

function applyOrdersToGame(game, snapshot, owner, orders) {
  let issued = 0;
  orders.forEach((order) => {
    order.legs.forEach((leg) => {
      const source = game.nodes.find((node) => node.id === leg.sourceId);
      const snapshotSource = nodeByIdFromSnapshot(snapshot, leg.sourceId);
      if (!source || !snapshotSource || source.owner !== owner) {
        return;
      }
      const count = Math.min(Math.floor(leg.count), source.stationed[owner]);
      if (count <= 0) {
        return;
      }
      source.stationed[owner] -= count;

      if (leg.kind === "point") {
        game.guards.push({
          owner,
          x: leg.x,
          y: leg.y,
          count,
          readyAt: 0,
        });
        issued += count;
        return;
      }

      const target = game.nodes.find((node) => node.id === leg.targetId);
      if (!target) {
        return;
      }
      const selfTarget = source.id === target.id;
      const eta = selfTarget ? 0.35 : travelTimeBetween(source, target);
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
      fleet.exposure = fleetGuardExposure(game.guards, fleet);
      if (!fleet.invest && fleet.exposure > 0) {
        fleet.count = Math.max(0, fleet.count - Math.min(fleet.count, fleet.exposure));
      }
      if (fleet.count > 0) {
        game.fleets.push(fleet);
        issued += fleet.count;
      }
    });
  });
  return issued;
}

function totalUnits(game) {
  return (
    game.nodes.reduce(
      (sum, node) => sum + node.stationed[OWNER.PLAYER] + node.stationed[OWNER.AI],
      0,
    ) +
    game.fleets.reduce((sum, fleet) => sum + fleet.count, 0) +
    game.guards.reduce((sum, guard) => sum + guard.count, 0)
  );
}

function nodeCount(game, owner) {
  return game.nodes.filter((node) => node.owner === owner).length;
}

function terminalScore(game, owner) {
  const enemy = otherOwner(owner);
  const nodeScore = (nodeCount(game, owner) - nodeCount(game, enemy)) * 100;
  const unitScore =
    game.nodes.reduce((sum, node) => sum + node.stationed[owner] - node.stationed[enemy], 0) +
    game.fleets.reduce((sum, fleet) => {
      if (fleet.owner === owner) {
        return sum + fleet.count * 0.72;
      }
      if (fleet.owner === enemy) {
        return sum - fleet.count * 0.72;
      }
      return sum;
    }, 0);
  const hpScore = game.nodes.reduce((sum, node) => {
    if (node.owner === owner) {
      return sum + node.hp;
    }
    if (node.owner === enemy) {
      return sum - node.hp;
    }
    return sum;
  }, 0);

  return nodeScore + unitScore + hpScore * 2;
}

function classifyWinner(game) {
  const aiNodes = nodeCount(game, OWNER.AI);
  const playerNodes = nodeCount(game, OWNER.PLAYER);
  if (aiNodes === 0 && playerNodes === 0) {
    return "draw";
  }
  if (playerNodes === 0) {
    return OWNER.AI;
  }
  if (aiNodes === 0) {
    return OWNER.PLAYER;
  }
  const score = terminalScore(game, OWNER.AI);
  if (Math.abs(score) < 10) {
    return "draw";
  }
  return score > 0 ? OWNER.AI : OWNER.PLAYER;
}

function runGame(aiAgent, playerAgent, seed) {
  const game = createGame(seed);
  while (game.time < MAX_TIME) {
    const snapshot = cloneSnapshot(game);
    const aiStart = performance.now();
    const aiOrders = aiAgent.choose(snapshot, OWNER.AI) || [];
    const aiElapsed = performance.now() - aiStart;
    const playerStart = performance.now();
    const playerOrders = playerAgent.choose(snapshot, OWNER.PLAYER) || [];
    const playerElapsed = performance.now() - playerStart;

    game.decisions[OWNER.AI] += 1;
    game.decisions[OWNER.PLAYER] += 1;
    game.decisionMs[OWNER.AI] += aiElapsed;
    game.decisionMs[OWNER.PLAYER] += playerElapsed;
    game.orders[OWNER.AI] += aiOrders.length;
    game.orders[OWNER.PLAYER] += playerOrders.length;

    applyOrdersToGame(game, snapshot, OWNER.AI, aiOrders);
    applyOrdersToGame(game, snapshot, OWNER.PLAYER, playerOrders);
    produceGame(game, DT);
    advanceFleets(game, DT);
    game.time += DT;
    game.peakUnits = Math.max(game.peakUnits, totalUnits(game));
    game.peakFleets = Math.max(game.peakFleets, game.fleets.length);

    if (nodeCount(game, OWNER.AI) === 0 || nodeCount(game, OWNER.PLAYER) === 0) {
      break;
    }
  }

  return {
    winner: classifyWinner(game),
    time: game.time,
    score: terminalScore(game, OWNER.AI),
    aiNodes: nodeCount(game, OWNER.AI),
    playerNodes: nodeCount(game, OWNER.PLAYER),
    aiUnits: snapshotTotalUnits(cloneSnapshot(game), OWNER.AI),
    playerUnits: snapshotTotalUnits(cloneSnapshot(game), OWNER.PLAYER),
    peakUnits: game.peakUnits,
    peakFleets: game.peakFleets,
    aiDecisionMs: game.decisionMs[OWNER.AI] / Math.max(1, game.decisions[OWNER.AI]),
    playerDecisionMs: game.decisionMs[OWNER.PLAYER] / Math.max(1, game.decisions[OWNER.PLAYER]),
    aiOrdersPerDecision: game.orders[OWNER.AI] / Math.max(1, game.decisions[OWNER.AI]),
    playerOrdersPerDecision: game.orders[OWNER.PLAYER] / Math.max(1, game.decisions[OWNER.PLAYER]),
  };
}

function mean(values) {
  if (!values.length) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function stddev(values) {
  if (values.length <= 1) {
    return 0;
  }
  const avg = mean(values);
  const variance = mean(values.map((value) => (value - avg) ** 2));
  return Math.sqrt(variance);
}

function summarize(results) {
  const games = results.length;
  const wins = results.filter((result) => result.winner === OWNER.AI).length;
  const losses = results.filter((result) => result.winner === OWNER.PLAYER).length;
  const draws = games - wins - losses;
  const scores = results.map((result) => result.score);
  return {
    games,
    wins,
    losses,
    draws,
    winRate: wins / games,
    avgTime: mean(results.map((result) => result.time)),
    avgScore: mean(scores),
    scoreStdDev: stddev(scores),
    avgDecisionMs: mean(results.map((result) => result.aiDecisionMs)),
    avgOrders: mean(results.map((result) => result.aiOrdersPerDecision)),
    avgPeakUnits: mean(results.map((result) => result.peakUnits)),
    avgPeakFleets: mean(results.map((result) => result.peakFleets)),
    avgNodeMargin: mean(results.map((result) => result.aiNodes - result.playerNodes)),
    avgUnitMargin: mean(results.map((result) => result.aiUnits - result.playerUnits)),
  };
}

function formatPct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function printSummary(label, summary) {
  console.log(
    [
      label.padEnd(28),
      `W-L-D ${summary.wins}-${summary.losses}-${summary.draws}`.padEnd(17),
      `win ${formatPct(summary.winRate)}`.padEnd(12),
      `time ${summary.avgTime.toFixed(1)}s`.padEnd(13),
      `score ${summary.avgScore.toFixed(1)}`.padEnd(15),
      `sd ${summary.scoreStdDev.toFixed(1)}`.padEnd(12),
      `think ${summary.avgDecisionMs.toFixed(3)}ms`.padEnd(17),
      `orders ${summary.avgOrders.toFixed(2)}`.padEnd(12),
      `peakU ${summary.avgPeakUnits.toFixed(0)}`.padEnd(11),
      `peakF ${summary.avgPeakFleets.toFixed(1)}`,
    ].join("  "),
  );
}

function evaluateMatchup(aiName, playerName, games, seedOffset = 0) {
  const aiAgent = AGENTS[aiName];
  const playerAgent = AGENTS[playerName];
  if (!aiAgent || !playerAgent) {
    throw new Error(`Unknown matchup ${aiName} vs ${playerName}`);
  }
  const results = [];
  for (let i = 0; i < games; i += 1) {
    results.push(runGame(aiAgent, playerAgent, seedOffset + i + 1));
  }
  return summarize(results);
}

function runSuite(options) {
  const games = options.games;
  console.log(`Node Field AI benchmark: ${games} seeded games per matchup`);
  console.log("");

  console.log("Routine opponents");
  ["baseline", "i1_expansion", "i2_pressure", "i3_reserve", "i4_multi", "final"].forEach((agent) => {
    ["idle", "greedy", "routine"].forEach((opponent, index) => {
      const summary = evaluateMatchup(agent, opponent, games, index * 10000);
      printSummary(`${agent} vs ${opponent}`, summary);
    });
  });

  console.log("");
  console.log("A/B against baseline");
  ["i1_expansion", "i2_pressure", "i3_reserve", "i4_multi", "final"].forEach((agent, index) => {
    const summary = evaluateMatchup(agent, "baseline", games, 50000 + index * 10000);
    printSummary(`${agent} vs baseline`, summary);
  });

  console.log("");
  console.log("Strong AI vs strong AI");
  const strong = ["i2_pressure", "i3_reserve", "i4_multi", "final"];
  strong.forEach((agent, index) => {
    strong.forEach((opponent, innerIndex) => {
      if (agent === opponent) {
        return;
      }
      const summary = evaluateMatchup(agent, opponent, games, 90000 + index * 10000 + innerIndex * 1000);
      printSummary(`${agent} vs ${opponent}`, summary);
    });
  });
}

function parseArgs(argv) {
  const args = new Map();
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      continue;
    }
    const [key, value] = arg.slice(2).split("=");
    args.set(key, value ?? "true");
  }
  return {
    games: Number(args.get("games") || 60),
    matchup: args.get("matchup") || "",
    seedOffset: Number(args.get("seedOffset") || 0),
  };
}

if (require.main === module) {
  const options = parseArgs(process.argv);
  if (options.matchup) {
    const [aiName, playerName] = options.matchup.split(":");
    const summary = evaluateMatchup(aiName, playerName, options.games, options.seedOffset);
    printSummary(`${aiName} vs ${playerName}`, summary);
  } else {
    runSuite(options);
  }
}

module.exports = {
  AGENTS,
  ITERATIONS,
  OWNER,
  createGame,
  cloneSnapshot,
  evaluateMatchup,
  runGame,
  summarize,
};
