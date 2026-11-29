import type { TrickAffinityTag } from "@/lib/trick-affinity";

export type SkateFamily =
  | "Flatground"
  | "Grinds"
  | "Slides"
  | "Manuals"
  | "Transition";

export type SkateStance = "Regular" | "Switch" | "Nollie" | "Fakie";
export type ProgressionTier = "beginner" | "intermediate" | "advanced";

export type EligibleTrickStance = {
  trickId: string;
  family: SkateFamily;
  stance: SkateStance;
  sortOrder: number;
  affinityTags: readonly TrickAffinityTag[];
  progressionPosition: number;
  progressionTier: ProgressionTier | null;
  progressionStages: { tier: ProgressionTier; position: number }[];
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

const TIER_ORDER: ProgressionTier[] = ["beginner", "intermediate", "advanced"];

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

function keyOf(assignment: EligibleTrickStance) {
  return `${assignment.trickId}:${assignment.stance}`;
}

function tierCanComplete(assignment: EligibleTrickStance, tier: ProgressionTier) {
  const tierIndex = TIER_ORDER.indexOf(tier);
  const hasTier = assignment.progressionStages.some((stage) => stage.tier === tier);
  if (!hasTier) return false;
  if (tier === "advanced") {
    return assignment.progressionStages.some((stage) => stage.position > assignment.progressionPosition);
  }
  return assignment.progressionStages.some(
    (stage) => TIER_ORDER.indexOf(stage.tier) > tierIndex,
  );
}

export function chooseFocusCombinations(
  assignments: EligibleTrickStance[],
  recentlyFocused: string[] = [],
  random: () => number = Math.random,
): { focus: GeneratedSuperset; targetTier: ProgressionTier } {
  const recentOrder = new Map(recentlyFocused.map((key, index) => [key, index]));
  const candidatesByTier = TIER_ORDER.map((tier) => ({
    tier,
    candidates: assignments.filter((assignment) => {
      const currentTier = assignment.progressionTier ?? "beginner";
      return currentTier === tier && tierCanComplete(assignment, tier);
    }),
  }));
  const target = candidatesByTier.find(({ candidates }) => candidates.length >= 3);
  if (!target) {
    throw new Error("Set up at least three eligible trick/stance progressions with labels in the current and next stage.");
  }

  const candidates = shuffle(target.candidates, random).sort((first, second) => {
    const firstRecent = recentOrder.get(keyOf(first)) ?? Number.MAX_SAFE_INTEGER;
    const secondRecent = recentOrder.get(keyOf(second)) ?? Number.MAX_SAFE_INTEGER;
    return first.progressionPosition - second.progressionPosition
      || secondRecent - firstRecent;
  });
  const [first, second, third] = candidates;
  if (!first || !second || !third) {
    throw new Error("Could not select three focus trick/stance combinations.");
  }
  return { focus: [first, second, third], targetTier: target.tier };
}

function affinityOverlap(first: EligibleTrickStance, second: EligibleTrickStance) {
  return first.affinityTags.filter((tag) => second.affinityTags.includes(tag)).length;
}

function chooseSupportingTriple(
  assignments: EligibleTrickStance[],
  focus: GeneratedSuperset,
  recentlySupported: string[],
  excludedThisBatch: Set<string>,
  random: () => number,
): GeneratedSuperset {
  const focusKeys = new Set(focus.map(keyOf));
  const recentOrder = new Map(recentlySupported.map((key, index) => [key, index]));
  const selected: EligibleTrickStance[] = [];

  while (selected.length < 3) {
    const usedStances = new Set([...focus, ...selected].map((row) => row.stance));
    let candidates = assignments.filter((assignment) =>
      !focusKeys.has(keyOf(assignment))
      && !selected.some((row) => keyOf(row) === keyOf(assignment)),
    );
    if (candidates.length === 0) {
      throw new Error("At least three eligible supporting combinations outside the focus are required.");
    }
    const notUsedYet = candidates.filter((assignment) => !excludedThisBatch.has(keyOf(assignment)));
    if (notUsedYet.length > 0) candidates = notUsedYet;

    const scored = candidates.map((candidate) => {
      const recency = recentOrder.get(keyOf(candidate));
      const novelty = recency === undefined ? 1000 : recency * 10;
      const affinity = focus.reduce(
        (score, focusRow) => score + affinityOverlap(candidate, focusRow),
        0,
      );
      const coverage = usedStances.has(candidate.stance) ? 0 : 4;
      const acquisition = candidate.progressionTier === null ? 1 : 0;
      return {
        candidate,
        score: novelty + affinity * 2 + coverage + acquisition + randomValue(random) / 100,
      };
    }).sort((first, second) => second.score - first.score);
    const chosen = scored[0]?.candidate;
    if (!chosen) throw new Error("Could not select a supporting trick/stance combination.");
    selected.push(chosen);
  }

  const [first, second, third] = selected;
  if (!first || !second || !third) {
    throw new Error("Could not fill the three supporting slots.");
  }
  return [first, second, third];
}

export function generateCycleSessions(
  focus: GeneratedSuperset,
  eligibleAssignments: EligibleTrickStance[],
  sessionCount = 3,
  recentlySupported: string[] = [],
  random: () => number = Math.random,
): GeneratedCycleSession[] {
  if (!Number.isInteger(sessionCount) || sessionCount < 1) {
    throw new Error("A cycle needs at least one generated session.");
  }
  const focusKeys = new Set(focus.map(keyOf));
  if (focusKeys.size !== 3) {
    throw new Error("Focus combinations must be unique.");
  }

  const supportedThisBatch = new Set<string>();
  const sessions: GeneratedCycleSession[] = [];
  for (let index = 0; index < sessionCount; index += 1) {
    const sessionFocus = shuffle(focus, random) as GeneratedSuperset;
    const supports = chooseSupportingTriple(
      eligibleAssignments,
      sessionFocus,
      recentlySupported,
      supportedThisBatch,
      random,
    );
    supports.forEach((assignment) => supportedThisBatch.add(keyOf(assignment)));
    sessions.push({
      sessionNumber: index + 1,
      supersetA: sessionFocus,
      supersetB: supports,
    });
  }
  return sessions;
}

export function combinationKey(trickId: string, stance: SkateStance) {
  return `${trickId}:${stance}`;
}
