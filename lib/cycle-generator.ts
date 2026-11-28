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

export type GeneratedSupersetSlot = EligibleTrickStance;

export type GeneratedSuperset = [
  EligibleTrickStance,
  EligibleTrickStance,
  EligibleTrickStance,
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
  return new Set(row.affinityTags);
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

function difficultySpread(
  rows: GeneratedSupersetSlot[],
  scales: DifficultyScales,
) {
  const values = rows.map((assignment) => normalizedDifficulty(assignment, scales));
  if (values.length < 2) return 0;

  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  return values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length;
}

function buildAffinityTriples(
  rows: GeneratedSupersetSlot[],
  scales: DifficultyScales,
  random: () => number,
): GeneratedSuperset[] {
  const groups: EligibleTrickStance[][] = Array.from(
    { length: Math.ceil(rows.length / 3) },
    () => [],
  );

  for (const assignment of shuffle(rows, random)) {
    let candidates = groups.filter((group) =>
      group.length < 3 && !group.some((selected) => selected.trickId === assignment.trickId),
    );
    if (candidates.length === 0) {
      candidates = groups.filter((group) => group.length < 3);
    }
    if (candidates.length === 0) throw new Error("Could not form a three-trick superset.");

    const shortestGroup = Math.min(...candidates.map((group) => group.length));
    candidates = candidates.filter((group) => group.length === shortestGroup);
    let bestAffinity = Number.NEGATIVE_INFINITY;
    let bestDifficultySpread = Number.POSITIVE_INFINITY;
    let bestGroups: EligibleTrickStance[][] = [];
    for (const group of candidates) {
      const proposed = [...group, assignment];
      const affinity = affinityOverlapScore(proposed);
      const spread = difficultySpread(proposed, scales);
      if (affinity > bestAffinity
        || (affinity === bestAffinity && spread < bestDifficultySpread - 1e-9)) {
        bestAffinity = affinity;
        bestDifficultySpread = spread;
        bestGroups = [group];
      } else if (affinity === bestAffinity
        && Math.abs(spread - bestDifficultySpread) <= 1e-9) {
        bestGroups.push(group);
      }
    }
    const group = bestGroups[Math.floor(randomValue(random) * bestGroups.length)];
    if (!group) throw new Error("Could not place an eligible trick into a superset.");
    group.push(assignment);
  }

  const triples: GeneratedSuperset[] = [];
  for (const group of groups) {
    while (group.length < 3) {
      const unusedTricks = rows.filter((assignment) =>
        !group.some((selected) => selected.trickId === assignment.trickId),
      );
      const candidates = unusedTricks.length ? unusedTricks : rows;
      if (candidates.length === 0) throw new Error("Could not fill all three trick slots.");

      let bestAffinity = Number.NEGATIVE_INFINITY;
      let bestDifficultySpread = Number.POSITIVE_INFINITY;
      let bestAssignments: EligibleTrickStance[] = [];
      for (const candidate of candidates) {
        const proposed = [...group, candidate];
        const affinity = affinityOverlapScore(proposed);
        const spread = difficultySpread(proposed, scales);
        if (affinity > bestAffinity
          || (affinity === bestAffinity && spread < bestDifficultySpread - 1e-9)) {
          bestAffinity = affinity;
          bestDifficultySpread = spread;
          bestAssignments = [candidate];
        } else if (affinity === bestAffinity
          && Math.abs(spread - bestDifficultySpread) <= 1e-9) {
          bestAssignments.push(candidate);
        }
      }
      const filler = bestAssignments[Math.floor(randomValue(random) * bestAssignments.length)];
      if (!filler) throw new Error("Could not fill all three trick slots.");
      group.push(filler);
    }

    const [first, second, third] = group;
    if (!first || !second || !third) throw new Error("Could not fill all three trick slots.");
    triples.push([first, second, third]);
  }
  return triples;
}

function tripleDifficultyLoad(
  triple: GeneratedSuperset,
  scales: DifficultyScales,
) {
  const stanceScores = triple.map((assignment) => normalizedDifficulty(assignment, scales));
  return stanceScores.reduce((total, score) => total + score, 0) / stanceScores.length;
}

function tripleTrickIds(triple: GeneratedSuperset) {
  return new Set(triple.map((assignment) => assignment.trickId));
}

function triplesShareTrick(first: GeneratedSuperset, second: GeneratedSuperset) {
  const firstIds = tripleTrickIds(first);
  return second.some((assignment) => firstIds.has(assignment.trickId));
}

function arrangeSupersetTriples(
  supersetATriples: GeneratedSuperset[],
  supersetBTriples: GeneratedSuperset[],
  scales: DifficultyScales,
  random: () => number,
) {
  if (!supersetATriples.length || !supersetBTriples.length) {
    throw new Error(
      "Each superset needs at least one eligible trick/stance combination to fill all three trick slots.",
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
  const supersetARows = [
    ...(assignmentsByStance.get("Regular") ?? []),
    ...(assignmentsByStance.get("Switch") ?? []),
  ];
  const supersetBRows = [
    ...(assignmentsByStance.get("Nollie") ?? []),
    ...(assignmentsByStance.get("Fakie") ?? []),
  ];
  const supersetATriples = buildAffinityTriples(
    supersetARows,
    scales,
    random,
  );
  const supersetBTriples = buildAffinityTriples(
    supersetBRows,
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
