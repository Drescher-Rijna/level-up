import type { TrickAffinityTag } from "@/lib/trick-affinity";

export type SkateFamily =
  | "Flatground"
  | "Grinds"
  | "Slides"
  | "Manuals"
  | "Transition";

export type SkateStance = "Regular" | "Switch" | "Nollie" | "Fakie";

export type EligibleTrickStance = {
  trickId: string;
  family: SkateFamily;
  stance: SkateStance;
  sortOrder: number;
  affinityTags: readonly TrickAffinityTag[];
  progressionPosition: number;
};

export type GeneratedSupersetSlot = {
  first: EligibleTrickStance | null;
  second: EligibleTrickStance | null;
};

export type GeneratedSuperset = [
  GeneratedSupersetSlot,
  GeneratedSupersetSlot,
  GeneratedSupersetSlot,
];

export type GeneratedCycleSession = {
  sessionNumber: number;
  supersetA: GeneratedSuperset;
  supersetB: GeneratedSuperset;
};

type DifficultyScales = Map<SkateStance, { min: number; max: number }>;

const STANCES: SkateStance[] = ["Regular", "Switch", "Nollie", "Fakie"];

function randomValue(random: () => number) {
  return Math.min(0.999999, Math.max(0, random()));
}

function shuffle<T>(values: T[], random: () => number) {
  const shuffled = [...values];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(randomValue(random) * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function rowAssignments(row: GeneratedSupersetSlot | null) {
  return [row?.first ?? null, row?.second ?? null].filter(
    (assignment): assignment is EligibleTrickStance => assignment !== null,
  );
}

function buildPairRows(
  first: EligibleTrickStance[],
  second: EligibleTrickStance[],
  random: () => number,
): GeneratedSupersetSlot[] {
  const firstByTrick = new Map(first.map((assignment) => [assignment.trickId, assignment]));
  const secondByTrick = new Map(second.map((assignment) => [assignment.trickId, assignment]));
  const trickIds = shuffle(
    [...new Set([...firstByTrick.keys(), ...secondByTrick.keys()])],
    random,
  );

  return trickIds.map((trickId) => ({
    first: firstByTrick.get(trickId) ?? null,
    second: secondByTrick.get(trickId) ?? null,
  }));
}

function createDifficultyScales(assignments: EligibleTrickStance[]): DifficultyScales {
  return new Map(STANCES.map((stance) => {
    const scores = assignments
      .filter((assignment) => assignment.stance === stance)
      .map((assignment) => assignment.progressionPosition);
    return [stance, {
      min: Math.min(0, ...scores),
      max: Math.max(0, ...scores),
    }];
  }));
}

function normalizedDifficulty(
  assignment: EligibleTrickStance,
  scales: DifficultyScales,
) {
  const scale = scales.get(assignment.stance);
  if (!scale || scale.max === scale.min) return 0.5;
  return (assignment.progressionPosition - scale.min) / (scale.max - scale.min);
}

function rowAffinityTags(row: GeneratedSupersetSlot) {
  return new Set(rowAssignments(row).flatMap((assignment) => assignment.affinityTags));
}

function affinityOverlapScore(rows: GeneratedSupersetSlot[]) {
  let score = 0;
  const rowTags = rows.map(rowAffinityTags);

  for (let first = 0; first < rowTags.length; first += 1) {
    for (let second = first + 1; second < rowTags.length; second += 1) {
      for (const tag of rowTags[first]) {
        if (rowTags[second].has(tag)) score += 1;
      }
    }
  }

  return score;
}

function stanceDifficultySpread(
  rows: GeneratedSupersetSlot[],
  firstStance: SkateStance,
  secondStance: SkateStance,
  scales: DifficultyScales,
) {
  const spreadFor = (stance: SkateStance) => {
    const values = rows
      .map((row) => row[stance === firstStance ? "first" : "second"])
      .filter((assignment): assignment is EligibleTrickStance => assignment !== null)
      .map((assignment) => normalizedDifficulty(assignment, scales));
    if (values.length < 2) return 0;

    const mean = values.reduce((total, value) => total + value, 0) / values.length;
    return values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length;
  };

  return spreadFor(firstStance) + spreadFor(secondStance);
}

function buildAffinityTriples(
  rows: GeneratedSupersetSlot[],
  firstStance: SkateStance,
  secondStance: SkateStance,
  scales: DifficultyScales,
  random: () => number,
): GeneratedSuperset[] {
  const remaining = shuffle(rows, random);
  const triples: GeneratedSuperset[] = [];

  while (remaining.length >= 3) {
    let bestAffinity = Number.NEGATIVE_INFINITY;
    let bestDifficultySpread = Number.POSITIVE_INFINITY;
    let candidates: [number, number, number][] = [];

    for (let first = 0; first < remaining.length - 2; first += 1) {
      for (let second = first + 1; second < remaining.length - 1; second += 1) {
        for (let third = second + 1; third < remaining.length; third += 1) {
          const indexes: [number, number, number] = [first, second, third];
          const triple = indexes.map((index) => remaining[index]);
          const affinity = affinityOverlapScore(triple);
          const difficultySpread = stanceDifficultySpread(
            triple,
            firstStance,
            secondStance,
            scales,
          );
          const improves = affinity > bestAffinity
            || (affinity === bestAffinity && difficultySpread < bestDifficultySpread - 1e-9);
          const ties = affinity === bestAffinity
            && Math.abs(difficultySpread - bestDifficultySpread) <= 1e-9;

          if (improves) {
            bestAffinity = affinity;
            bestDifficultySpread = difficultySpread;
            candidates = [indexes];
          } else if (ties) {
            candidates.push(indexes);
          }
        }
      }
    }

    const selected = candidates[Math.floor(randomValue(random) * candidates.length)];
    if (!selected) throw new Error("Could not form a three-trick superset.");
    const [first, second, third] = selected.map((index) => remaining[index]);
    if (!first || !second || !third) throw new Error("Could not fill all three trick slots.");
    triples.push([first, second, third]);
    for (const index of [...selected].sort((a, b) => b - a)) {
      remaining.splice(index, 1);
    }
  }

  if (remaining.length) {
    const triple = [...remaining];
    while (triple.length < 3) {
      triple.push(remaining[Math.floor(randomValue(random) * remaining.length)]);
    }
    const [first, second, third] = triple;
    if (!first || !second || !third) throw new Error("Could not fill all three trick slots.");
    triples.push([first, second, third]);
  }
  return triples;
}

function tripleDifficultyLoad(
  triple: GeneratedSuperset,
  scales: DifficultyScales,
) {
  const stanceScores = triple.flatMap((row) => rowAssignments(row))
    .map((assignment) => normalizedDifficulty(assignment, scales));
  if (!stanceScores.length) return 0;
  return stanceScores.reduce((total, score) => total + score, 0) / stanceScores.length;
}

function tripleTrickIds(triple: GeneratedSuperset) {
  return new Set(triple.flatMap((row) => rowAssignments(row).map((assignment) => assignment.trickId)));
}

function triplesShareTrick(first: GeneratedSuperset, second: GeneratedSuperset) {
  const firstIds = tripleTrickIds(first);
  return second.some((row) =>
    rowAssignments(row).some((assignment) => firstIds.has(assignment.trickId)),
  );
}

function arrangeSupersetTriples(
  supersetATriples: GeneratedSuperset[],
  supersetBTriples: GeneratedSuperset[],
  scales: DifficultyScales,
  random: () => number,
) {
  if (!supersetATriples.length || !supersetBTriples.length) {
    throw new Error(
      "Each superset needs at least one eligible trick in its stance pair to fill all three trick slots.",
    );
  }

  const remainingA = shuffle(supersetATriples, random);
  const remainingB = shuffle(supersetBTriples, random);
  const repeatA = shuffle(supersetATriples, random);
  const repeatB = shuffle(supersetBTriples, random);
  const sessionCount = Math.max(remainingA.length, remainingB.length);
  const totalLoad = (triples: GeneratedSuperset[]) => {
    const knownLoad = triples.reduce(
      (total, triple) => total + tripleDifficultyLoad(triple, scales),
      0,
    );
    const averageLoad = knownLoad / triples.length;
    return knownLoad + (sessionCount - triples.length) * averageLoad;
  };
  const targetLoad = sessionCount
    ? (totalLoad(remainingA) + totalLoad(remainingB)) / sessionCount
    : 0;
  const sessions: { supersetA: GeneratedSuperset; supersetB: GeneratedSuperset }[] = [];

  for (let sessionIndex = 0; sessionIndex < sessionCount; sessionIndex += 1) {
    let bestCost = Number.POSITIVE_INFINITY;
    let bestPairs: {
      aIndex: number | null;
      bIndex: number | null;
      tripleA: GeneratedSuperset;
      tripleB: GeneratedSuperset;
    }[] = [];
    const aCandidates = remainingA.length
      ? remainingA.map((triple, index) => ({ index, triple }))
      : repeatA.map((triple) => ({ index: null, triple }));
    const bCandidates = remainingB.length
      ? remainingB.map((triple, index) => ({ index, triple }))
      : repeatB.map((triple) => ({ index: null, triple }));

    for (const candidateA of aCandidates) {
      for (const candidateB of bCandidates) {
        const { triple: tripleA } = candidateA;
        const { triple: tripleB } = candidateB;
        const load = tripleDifficultyLoad(tripleA, scales) + tripleDifficultyLoad(tripleB, scales);
        const repeatedTrickPenalty = triplesShareTrick(tripleA, tripleB) ? 100 : 0;
        const cost = Math.abs(load - targetLoad) + repeatedTrickPenalty;

        if (cost < bestCost) {
          bestCost = cost;
          bestPairs = [{
            aIndex: candidateA.index,
            bIndex: candidateB.index,
            tripleA,
            tripleB,
          }];
        } else if (cost === bestCost) {
          bestPairs.push({
            aIndex: candidateA.index,
            bIndex: candidateB.index,
            tripleA,
            tripleB,
          });
        }
      }
    }

    const choice = bestPairs[Math.floor(randomValue(random) * bestPairs.length)];
    if (!choice) throw new Error("Could not arrange the cycle sessions.");
    if (choice.aIndex !== null) remainingA.splice(choice.aIndex, 1);
    if (choice.bIndex !== null) remainingB.splice(choice.bIndex, 1);
    sessions.push({ supersetA: choice.tripleA, supersetB: choice.tripleB });
  }

  return sessions;
}

export function generateCycleSessions(
  eligibleAssignments: EligibleTrickStance[],
  random: () => number = Math.random,
): GeneratedCycleSession[] {
  const assignmentsByStance = new Map<SkateStance, EligibleTrickStance[]>(
    STANCES.map((stance) => [stance, []]),
  );
  const seen = new Set<string>();

  for (const assignment of eligibleAssignments) {
    const key = `${assignment.trickId}:${assignment.stance}`;
    if (seen.has(key)) {
      throw new Error(`Duplicate eligible trick and stance: ${key}`);
    }
    seen.add(key);
    assignmentsByStance.get(assignment.stance)?.push(assignment);
  }

  const scales = createDifficultyScales(eligibleAssignments);
  const supersetARows = buildPairRows(
    assignmentsByStance.get("Regular") ?? [],
    assignmentsByStance.get("Switch") ?? [],
    random,
  );
  const supersetBRows = buildPairRows(
    assignmentsByStance.get("Nollie") ?? [],
    assignmentsByStance.get("Fakie") ?? [],
    random,
  );
  const supersetATriples = buildAffinityTriples(
    supersetARows,
    "Regular",
    "Switch",
    scales,
    random,
  );
  const supersetBTriples = buildAffinityTriples(
    supersetBRows,
    "Nollie",
    "Fakie",
    scales,
    random,
  );
  const arrangedSessions = arrangeSupersetTriples(
    supersetATriples,
    supersetBTriples,
    scales,
    random,
  );

  return arrangedSessions.map((session, index) => ({
    sessionNumber: index + 1,
    supersetA: session.supersetA,
    supersetB: session.supersetB,
  }));
}
