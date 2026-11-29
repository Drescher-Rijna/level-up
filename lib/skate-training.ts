import {
  getProgressionSupabaseClient,
} from "@/lib/progression-supabase";

export type SkateFamily = {
  id: string;
  name: string;
  sort_order: number;
};

export type SkateTrick = {
  id: string;
  family_id: string;
  name: string;
  sort_order: number;
};

export type SkateStance = {
  id: "Regular" | "Switch" | "Nollie" | "Fakie";
  sort_order: number;
};

export type SkateMetaSkill = {
  id: string;
  name: string;
  sort_order: number;
};

export type SkateLevelLabel = {
  id: string;
  name: string;
};

export type SkateProgressionTier = "beginner" | "intermediate" | "advanced";

export type SkateProgressionStage = {
  id: string;
  trick_id: string;
  stance_id: SkateStance["id"];
  label_id: string;
  position: number;
  stage_tier: SkateProgressionTier;
};

export type SkateTrickStanceProgress = {
  trick_id: string;
  stance_id: SkateStance["id"];
  current_stage_id: string | null;
  acquired: boolean;
};

/** The rolling rotation. Stored as a never-ending cycle so sessions and history share one model. */
export type SkateRotation = {
  id: string;
};

export type SkateCycleSession = {
  id: string;
  session_number: number;
  status: "planned" | "completed";
  completed_at: string | null;
  fundamental_id: string | null;
  fundamental_name_snapshot: string | null;
};

export type SkateCycleSessionTrick = {
  id: string;
  cycle_session_id: string;
  superset: "A" | "B";
  slot_number: number;
  stance_id: SkateStance["id"];
  trick_id: string | null;
  focus_trick_id: string | null;
  /** Which of the three sets this trick/stance owns (two linked sides alternate). */
  set_numbers: number[] | null;
};

export type SkateFocusTrickVariant = {
  trick_id: string;
  stance_id: SkateStance["id"];
  sort_order: number;
};

export type SkateFocusTrick = {
  id: string;
  name: string;
  position: number;
  times_practiced: number;
  variants: SkateFocusTrickVariant[];
};

export type SkateRotationState = {
  last_focus_position: number | null;
  last_focus_id: string | null;
  last_fundamental_sort_order: number | null;
  last_fundamental_id: string | null;
};

export type SkateRotationArrangementItem = {
  focus_trick_id: string;
  superset: "A" | "B";
  slot_number: number;
};

export type SkatePracticeSession = {
  id: string;
  cycle_session_id: string;
  duration_minutes: number;
  completed_at: string;
};

export type SkateProgressionHistory = {
  id: string;
  trick_id: string;
  stance_id: SkateStance["id"];
  from_label: string | null;
  to_label: string;
  advanced_at: string;
};

export type SkateSessionDraftResult = {
  assignment_id: string;
  sets: number[];
};

export type SkateCycleSessionDraft = {
  cycle_session_id: string;
  set_results: SkateSessionDraftResult[];
  duration_minutes: number;
  notes: string;
};

export type SkateTrainingData = {
  families: SkateFamily[];
  tricks: SkateTrick[];
  metaSkills: SkateMetaSkill[];
  labels: SkateLevelLabel[];
  stages: SkateProgressionStage[];
  progress: SkateTrickStanceProgress[];
  rotation: SkateRotation | null;
  cycleSessions: SkateCycleSession[];
  cycleSessionTricks: SkateCycleSessionTrick[];
  sessionDrafts: SkateCycleSessionDraft[];
  practices: SkatePracticeSession[];
  progressionHistory: SkateProgressionHistory[];
  focusTricks: SkateFocusTrick[];
  rotationState: SkateRotationState | null;
};

function getClient() {
  const client = getProgressionSupabaseClient();
  if (!client) {
    throw new Error("Supabase is not configured. Add the required values to .env.local.");
  }
  return client;
}

function requireData<T>(
  result: { data: T | null; error: { message: string } | null },
  resource: string,
): T {
  if (result.error) {
    throw new Error(`Could not load ${resource}: ${result.error.message}`);
  }
  return result.data as T;
}

function requireSuccess(result: { error: { message: string } | null }, operation: string) {
  if (result.error) {
    throw new Error(`${operation}: ${result.error.message}`);
  }
}

const SUPABASE_PAGE_SIZE = 1000;
// A rotation never ends, so only its most recent sessions are loaded.
const ROTATION_SESSIONS_LOADED = 30;

async function loadAllPages<T>(
  resource: string,
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];

  for (let from = 0; ; from += SUPABASE_PAGE_SIZE) {
    const page = requireData<T[]>(
      await fetchPage(from, from + SUPABASE_PAGE_SIZE - 1),
      resource,
    );
    rows.push(...page);
    if (page.length < SUPABASE_PAGE_SIZE) return rows;
  }
}

export async function loadSkateTrainingData(userId: string): Promise<SkateTrainingData> {
  const client = getClient();
  const [
    familiesResult,
    tricksResult,
    metaSkillsResult,
    labelsResult,
    stages,
    progressResult,
    rotationResult,
    practicesResult,
    progressionHistory,
    focusTricksResult,
    rotationStateResult,
  ] = await Promise.all([
    client.from("skate_trick_families").select("id, name, sort_order").order("sort_order"),
    client.from("skate_tricks").select("id, family_id, name, sort_order").order("sort_order"),
    client.from("skate_meta_skills").select("id, name, sort_order").eq("user_id", userId).order("sort_order").order("id"),
    client.from("skate_level_labels").select("id, name").eq("user_id", userId).order("name"),
    loadAllPages<SkateProgressionStage>(
      "trick progression stages",
      (from, to) => client.from("skate_progression_stages")
        .select("id, trick_id, stance_id, label_id, position, stage_tier")
        .eq("user_id", userId)
        .order("trick_id")
        .order("stance_id")
        .order("position")
        .order("id")
        .range(from, to),
    ),
    client.from("skate_trick_stance_progress").select("trick_id, stance_id, current_stage_id, acquired").eq("user_id", userId),
    client.from("skate_cycles").select("id").eq("user_id", userId).eq("mode", "rotation").eq("status", "active").maybeSingle(),
    client.from("skate_practice_sessions").select("id, cycle_session_id, duration_minutes, completed_at").eq("user_id", userId).order("completed_at", { ascending: false }).limit(30),
    loadAllPages<SkateProgressionHistory>(
      "progression history",
      (from, to) => client.from("skate_progression_history")
        .select("id, trick_id, stance_id, from_label, to_label, advanced_at")
        .eq("user_id", userId)
        .order("advanced_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    client.from("skate_focus_tricks")
      .select("id, name, position, times_practiced, skate_focus_trick_variants(trick_id, stance_id, sort_order)")
      .eq("user_id", userId)
      .order("position")
      .order("id"),
    client.from("skate_rotation_state")
      .select("last_focus_position, last_focus_id, last_fundamental_sort_order, last_fundamental_id")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);

  const rotation = requireData<SkateRotation | null>(rotationResult, "the rotation");
  const practices = requireData<SkatePracticeSession[]>(practicesResult, "practice history");
  const cycleSessions = rotation
    ? requireData<SkateCycleSession[]>(
      await client.from("skate_cycle_sessions")
        .select("id, session_number, status, completed_at, fundamental_id, fundamental_name_snapshot")
        .eq("cycle_id", rotation.id)
        .order("session_number", { ascending: false })
        .limit(ROTATION_SESSIONS_LOADED),
      "rotation sessions",
    ).sort((first, second) => first.session_number - second.session_number)
    : [];
  const sessionIds = cycleSessions.map((session) => session.id);
  const [assignmentsResult, draftsResult] = await Promise.all([
    sessionIds.length
      ? client.from("skate_cycle_session_tricks")
        .select("id, cycle_session_id, superset, slot_number, stance_id, trick_id, focus_trick_id, set_numbers")
        .in("cycle_session_id", sessionIds)
        .order("slot_number")
        .order("stance_id")
      : Promise.resolve({ data: [] as SkateCycleSessionTrick[], error: null }),
    sessionIds.length
      ? client.from("skate_cycle_session_drafts")
        .select("cycle_session_id, set_results, duration_minutes, notes")
        .eq("user_id", userId)
        .in("cycle_session_id", sessionIds)
      : Promise.resolve({ data: [] as SkateCycleSessionDraft[], error: null }),
  ]);

  return {
    families: requireData<SkateFamily[]>(familiesResult, "trick families"),
    tricks: requireData<SkateTrick[]>(tricksResult, "tricks"),
    metaSkills: requireData<SkateMetaSkill[]>(metaSkillsResult, "fundamentals"),
    labels: requireData<SkateLevelLabel[]>(labelsResult, "level labels"),
    stages,
    progress: requireData<SkateTrickStanceProgress[]>(progressResult, "trick progression"),
    rotation,
    cycleSessions,
    cycleSessionTricks: requireData<SkateCycleSessionTrick[]>(assignmentsResult, "session tricks"),
    sessionDrafts: requireData<SkateCycleSessionDraft[]>(draftsResult, "session drafts"),
    practices,
    progressionHistory,
    focusTricks: requireData<(Omit<SkateFocusTrick, "variants"> & {
      skate_focus_trick_variants: SkateFocusTrickVariant[] | null;
    })[]>(focusTricksResult, "focus tricks").map(({ skate_focus_trick_variants: variants, ...focusTrick }) => ({
      ...focusTrick,
      variants: [...(variants ?? [])].sort((first, second) => first.sort_order - second.sort_order),
    })),
    rotationState: requireData<SkateRotationState | null>(rotationStateResult, "rotation position"),
  };
}

/** Creates the rotation on first use (seeding the default focus tricks) and retires old cycles. */
export async function startSkateRotation() {
  const result = await getClient().rpc("start_skate_rotation");
  requireSuccess(result, "Could not start the rotation");
}

export async function startSkateRotationSession(arrangement: SkateRotationArrangementItem[]) {
  const result = await getClient().rpc("start_skate_rotation_session", { p_arrangement: arrangement });
  requireSuccess(result, "Could not start the session");
}

export async function discardSkateRotationSession(cycleSessionId: string) {
  const result = await getClient().rpc("discard_skate_rotation_session", {
    p_cycle_session_id: cycleSessionId,
  });
  requireSuccess(result, "Could not discard the session");
}

export async function saveSkateRotationDraft(
  cycleSessionId: string,
  results: SkateSessionDraftResult[],
  durationMinutes: number,
  notes: string,
) {
  const result = await getClient().rpc("save_skate_rotation_draft", {
    p_cycle_session_id: cycleSessionId,
    p_results: results,
    p_duration_minutes: durationMinutes,
    p_notes: notes,
  });
  requireSuccess(result, "Could not save session progress");
}

export async function completeSkateRotationSession(input: {
  cycleSessionId: string;
  durationMinutes: number;
  notes: string;
  results: SkateSessionDraftResult[];
}) {
  const { data, error } = await getClient().rpc("complete_skate_rotation_session", {
    p_cycle_session_id: input.cycleSessionId,
    p_duration_minutes: input.durationMinutes,
    p_notes: input.notes,
    p_results: input.results,
  });
  if (error) throw new Error(`Could not finish session: ${error.message}`);
  return data as {
    practice_session_id: string;
    total_landed: number;
    progression_advancements: number;
  };
}

export async function setSkateFocus(trickId: string, stanceId: SkateStance["id"], focus: boolean) {
  const result = await getClient().rpc("set_skate_focus", {
    p_trick_id: trickId,
    p_stance_id: stanceId,
    p_focus: focus,
  });
  requireSuccess(result, "Could not update focus");
}

export async function linkSkateFocusTricks(focusTrickId: string, partnerFocusTrickId: string) {
  const result = await getClient().rpc("link_skate_focus_tricks", {
    p_focus_trick_id: focusTrickId,
    p_partner_focus_trick_id: partnerFocusTrickId,
  });
  requireSuccess(result, "Could not link the focus tricks");
}

export async function unlinkSkateFocusTrick(focusTrickId: string) {
  const result = await getClient().rpc("unlink_skate_focus_trick", { p_focus_trick_id: focusTrickId });
  requireSuccess(result, "Could not unlink the focus trick");
}

export async function saveSkateProgressionStages(input: {
  trickId: string;
  stanceId: string;
  labelIds: string[];
  stageTiers: SkateProgressionTier[];
  confirmStageChange: boolean;
}) {
  const result = await getClient().rpc("save_skate_progression_stages", {
    p_trick_id: input.trickId,
    p_stance_id: input.stanceId,
    p_label_ids: input.labelIds,
    p_stage_tiers: input.stageTiers,
    p_confirm_stage_change: input.confirmStageChange,
  });
  requireSuccess(result, "Could not save trick progression");
}

export async function createSkateMetaSkill(userId: string, name: string, sortOrder: number) {
  const result = await getClient().from("skate_meta_skills").insert({
    user_id: userId,
    name,
    sort_order: sortOrder,
  });
  requireSuccess(result, "Could not add the fundamental");
}

export async function renameSkateMetaSkill(id: string, userId: string, name: string) {
  const result = await getClient().from("skate_meta_skills").update({ name }).eq("id", id).eq("user_id", userId).select("id").single();
  requireSuccess(result, "Could not rename the fundamental");
}

export async function deleteSkateMetaSkill(id: string, userId: string) {
  const result = await getClient().from("skate_meta_skills").delete().eq("id", id).eq("user_id", userId).select("id").single();
  requireSuccess(result, "Could not delete the fundamental");
}

/** Renumbers the fundamentals 1..n in the given order (only rows whose number changes are written). */
export async function reorderSkateMetaSkills(userId: string, skills: SkateMetaSkill[]) {
  const client = getClient();
  const results = await Promise.all(
    skills
      .map((skill, index) => ({ skill, sortOrder: index + 1 }))
      .filter(({ skill, sortOrder }) => skill.sort_order !== sortOrder)
      .map(({ skill, sortOrder }) => client.from("skate_meta_skills")
        .update({ sort_order: sortOrder })
        .eq("id", skill.id)
        .eq("user_id", userId)
        .select("id")
        .single()),
  );
  results.forEach((result) => requireSuccess(result, "Could not reorder the fundamentals"));
}

export async function createSkateLevelLabel(userId: string, name: string) {
  const result = await getClient().from("skate_level_labels").insert({ user_id: userId, name });
  requireSuccess(result, "Could not create level label");
}

export async function renameSkateLevelLabel(id: string, userId: string, name: string) {
  const result = await getClient().from("skate_level_labels").update({ name }).eq("id", id).eq("user_id", userId).select("id").single();
  requireSuccess(result, "Could not rename level label");
}

export async function deleteSkateLevelLabel(id: string, userId: string) {
  const result = await getClient().from("skate_level_labels").delete().eq("id", id).eq("user_id", userId).select("id").single();
  requireSuccess(result, "Could not delete level label");
}
