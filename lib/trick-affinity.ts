export type TrickAffinityTag =
  | "Rotation"
  | "Pop"
  | "Flip"
  | "Backside grind"
  | "Frontside grind"
  | "Slide"
  | "Nose-based"
  | "Tail-based"
  | "Manual"
  | "Transition";

const TRICK_AFFINITY_TAGS: Record<string, readonly TrickAffinityTag[]> = {
  "flatground:Ollie": ["Pop"],
  "flatground:BS Shuvit": ["Rotation", "Pop"],
  "flatground:FS Shuvit": ["Rotation", "Pop"],
  "flatground:BS 180": ["Rotation", "Pop"],
  "flatground:FS 180": ["Rotation", "Pop"],
  "flatground:Kickflip": ["Flip", "Pop"],
  "flatground:Heelflip": ["Flip", "Pop"],
  "grinds:BS 50-50": ["Backside grind"],
  "grinds:FS 50-50": ["Frontside grind"],
  "grinds:BS 5-0": ["Backside grind"],
  "grinds:FS 5-0": ["Frontside grind"],
  "grinds:BS Nosegrind": ["Backside grind", "Nose-based"],
  "grinds:FS Nosegrind": ["Frontside grind", "Nose-based"],
  "grinds:BS Feeble": ["Backside grind"],
  "grinds:FS Feeble": ["Frontside grind"],
  "grinds:BS Smith": ["Backside grind"],
  "grinds:FS Smith": ["Frontside grind"],
  "grinds:BS Crook": ["Backside grind", "Nose-based"],
  "grinds:FS Crook": ["Frontside grind", "Nose-based"],
  "slides:BS Boardslide": ["Slide"],
  "slides:FS Boardslide": ["Slide"],
  "slides:BS Lipslide": ["Slide"],
  "slides:FS Lipslide": ["Slide"],
  "slides:BS Noseslide": ["Slide", "Nose-based"],
  "slides:FS Noseslide": ["Slide", "Nose-based"],
  "slides:BS Tailslide": ["Slide", "Tail-based"],
  "slides:FS Tailslide": ["Slide", "Tail-based"],
  "manuals:Manual": ["Manual"],
  "manuals:Nosemanual": ["Manual", "Nose-based"],
  "transition:Rock to fakie": ["Transition"],
  "transition:Rock n roll": ["Transition"],
  "transition:Axle stall": ["Transition"],
  "transition:50-50": ["Transition"],
  "transition:5-0": ["Transition"],
  "transition:Disaster": ["Transition"],
};

export function getTrickAffinityTags(
  familyId: string,
  trickName: string,
): readonly TrickAffinityTag[] {
  return TRICK_AFFINITY_TAGS[`${familyId}:${trickName}`] ?? [];
}
