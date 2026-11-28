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

export type GeneratedCycleSession = {
  sessionNumber: number;
  supersetA: GeneratedSupersetSlot[];
  supersetB: GeneratedSupersetSlot[];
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
  const secondByTrick = new Map(second.map((assignment) => [assignment.trickId, assignment]));
  const matchedIds = new Set<string>();
  const rows: GeneratedSupersetSlot[] = [];

  for (const assignment of shuffle(first, random)) {
    const mirror = secondByTrick.get(assignment.trickId);
    if (!mirror) continue;
    matchedIds.add(assignment.trickId);
    rows.push({ first: assignment, second: mirror });
  }

  const unmatchedFirst = shuffle(
    first.filter((assignment) => !matchedIds.has(assignment.trickId)),
    random,
  );
  const unmatchedSecond = shuffle(
    second.filter((assignment) => !matchedIds.has(assignment.trickId)),
    random,
  );
  const unmatchedCount = Math.max(unmatchedFirst.length, unmatchedSecond.length);

  for (let index = 0; index < unmatchedCount; index += 1) {
    rows.push({
      first: unmatchedFirst[index] ?? null,
      second: unmatchedSecond[index] ?? null,
    });
  }

  return rows;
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

function groupByAffinityAndDifficulty(
  rows: GeneratedSupersetSlot[],
  firstStance: SkateStance,
  secondStance: SkateStance,
  scales: DifficultyScales,
  random: () => number,
): GeneratedSupersetSlot[][] {
  const remaining = shuffle(rows, random);
  const groups: GeneratedSupersetSlot[][] = [];

  while (remaining.length >= 3) {
    let bestAffinity = Number.NEGATIVE_INFINITY;
    let bestDifficultySpread = Number.POSITIVE_INFINITY;
    let candidates: [number, number, number][] = [];

    for (let first = 0; first < remaining.length - 2; first += 1) {
      for (let second = first + 1; second < remaining.length - 1; second += 1) {
        for (let third = second + 1; third < remaining.length; third += 1) {
          const indexes: [number, number, number] = [first, second, third];
          const group = indexes.map((index) => remaining[index]);
          const affinity = affinityOverlapScore(group);
          const difficultySpread = stanceDifficultySpread(
            group,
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
    if (!selected) throw new Error("Could not form a trick group.");
    groups.push(selected.map((index) => remaining[index]));
    for (const index of [...selected].sort((a, b) => b - a)) {
      remaining.splice(index, 1);
    }
  }

  if (remaining.length) groups.push(remaining);
  return groups;
}

function groupDifficultyLoad(
  group: GeneratedSupersetSlot[],
  scales: DifficultyScales,
) {
  const stanceScores = group.flatMap((row) => rowAssignments(row))
    .map((assignment) => normalizedDifficulty(assignment, scales));
  if (!stanceScores.length) return 0;
  return stanceScores.reduce((total, score) => total + score, 0) / stanceScores.length;
}

function groupTrickIds(group: GeneratedSupersetSlot[]) {
  return new Set(group.flatMap((row) => rowAssignments(row).map((assignment) => assignment.trickId)));
}

function groupsShareTrick(first: GeneratedSupersetSlot[], second: GeneratedSupersetSlot[]) {
  const firstIds = groupTrickIds(first);
  return second.some((row) =>
    rowAssignments(row).some((assignment) => firstIds.has(assignment.trickId)),
  );
}

function arrangeSessionGroups(
  supersetAGroups: GeneratedSupersetSlot[][],
  supersetBGroups: GeneratedSupersetSlot[][],
  scales: DifficultyScales,
  random: () => number,
) {
  const remainingA = shuffle(supersetAGroups, random);
  const remainingB = shuffle(supersetBGroups, random);
  const sessionCount = Math.max(remainingA.length, remainingB.length);
  const targetLoad = sessionCount
    ? (
      remainingA.reduce((total, group) => total + groupDifficultyLoad(group, scales), 0)
      + remainingB.reduce((total, group) => total + groupDifficultyLoad(group, scales), 0)
    ) / sessionCount
    : 0;
  const sessions: { supersetA: GeneratedSupersetSlot[]; supersetB: GeneratedSupersetSlot[] }[] = [];

  while (remainingA.length || remainingB.length) {
    let bestCost = Number.POSITIVE_INFINITY;
    let bestPairs: { aIndex: number | null; bIndex: number | null }[] = [];
    const aCandidates: (number | null)[] = remainingA.length
      ? remainingA.map((_, index) => index)
      : [null];
    const bCandidates: (number | null)[] = remainingB.length
      ? remainingB.map((_, index) => index)
      : [null];

    for (const aIndex of aCandidates) {
      for (const bIndex of bCandidates) {
        const groupA = aIndex === null ? [] : remainingA[aIndex];
        const groupB = bIndex === null ? [] : remainingB[bIndex];
        const load = groupDifficultyLoad(groupA, scales) + groupDifficultyLoad(groupB, scales);
        const repeatedTrickPenalty = groupsShareTrick(groupA, groupB) ? 100 : 0;
        const cost = Math.abs(load - targetLoad) + repeatedTrickPenalty;

        if (cost < bestCost) {
          bestCost = cost;
          bestPairs = [{ aIndex, bIndex }];
        } else if (cost === bestCost) {
          bestPairs.push({ aIndex, bIndex });
        }
      }
    }

    const choice = bestPairs[Math.floor(randomValue(random) * bestPairs.length)];
    if (!choice) throw new Error("Could not arrange the cycle sessions.");
    const groupA = choice.aIndex === null ? [] : remainingA.splice(choice.aIndex, 1)[0];
    const groupB = choice.bIndex === null ? [] : remainingB.splice(choice.bIndex, 1)[0];
    sessions.push({ supersetA: groupA, supersetB: groupB });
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
  const supersetAGroups = groupByAffinityAndDifficulty(
    supersetARows,
    "Regular",
    "Switch",
    scales,
    random,
  );
  const supersetBGroups = groupByAffinityAndDifficulty(
    supersetBRows,
    "Nollie",
    "Fakie",
    scales,
    random,
  );
  const arrangedSessions = arrangeSessionGroups(
    supersetAGroups,
    supersetBGroups,
    scales,
    random,
  );

  return arrangedSessions.map((session, index) => ({
    sessionNumber: index + 1,
    supersetA: session.supersetA,
    supersetB: session.supersetB,
  }));
}
