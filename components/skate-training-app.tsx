"use client";

import type { User } from "@supabase/supabase-js";
import type { FormEvent } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Dumbbell,
  LogOut,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  completeSkateRotationSession,
  createSkateLevelLabel,
  createSkateMetaSkill,
  deleteSkateLevelLabel,
  deleteSkateMetaSkill,
  discardSkateRotationSession,
  linkSkateFocusTricks,
  loadSkateTrainingData,
  renameSkateLevelLabel,
  renameSkateMetaSkill,
  reorderSkateMetaSkills,
  saveSkateProgressionStages,
  saveSkateRotationDraft,
  setSkateFocus,
  startSkateRotation,
  startSkateRotationSession,
  unlinkSkateFocusTrick,
} from "@/lib/skate-training";
import type {
  SkateCycleSession,
  SkateCycleSessionDraft,
  SkateCycleSessionTrick,
  SkateFocusTrick,
  SkateLevelLabel,
  SkateProgressionHistory,
  SkateProgressionTier as ProgressionTier,
  SkateRotationArrangementItem,
  SkateSessionDraftResult,
  SkateTrainingData,
  SkateTrick,
  SkateStance,
} from "@/lib/skate-training";
import {
  getProgressionSupabaseClient,
  getProgressionSupabaseConfigurationError,
} from "@/lib/progression-supabase";
import {
  findFocusTrick,
  FocusOverview,
  FundamentalBanner,
  RotationSessionPreview,
} from "@/components/skate-rotation";
import { SETS_PER_FOCUS_TRICK } from "@/lib/rotation";

type Section = "sessions" | "tricks" | "settings";
type StanceId = SkateStance["id"];
type StageDrafts = Record<StanceId, Record<ProgressionTier, string[]>>;
type PendingStageLabels = Record<StanceId, Record<ProgressionTier, string>>;
const PROGRESSION_TIERS: ProgressionTier[] = ["beginner", "intermediate", "advanced"];
const ATTEMPTS_PER_SET = 5;

function emptyStageDrafts(): StageDrafts {
  return {
    Regular: { beginner: [], intermediate: [], advanced: [] },
    Switch: { beginner: [], intermediate: [], advanced: [] },
    Nollie: { beginner: [], intermediate: [], advanced: [] },
    Fakie: { beginner: [], intermediate: [], advanced: [] },
  };
}

function emptyPendingLabels(): PendingStageLabels {
  return {
    Regular: { beginner: "", intermediate: "", advanced: "" },
    Switch: { beginner: "", intermediate: "", advanced: "" },
    Nollie: { beginner: "", intermediate: "", advanced: "" },
    Fakie: { beginner: "", intermediate: "", advanced: "" },
  };
}

type LocalSessionDraft = {
  cycleSessionId: string;
  results: SkateSessionDraftResult[];
  durationMinutes: number;
  notes: string;
};

const STANCES: StanceId[] = ["Regular", "Switch", "Nollie", "Fakie"];
const SECTIONS: { id: Section; label: string; icon: typeof Activity }[] = [
  { id: "sessions", label: "Sessions", icon: Activity },
  { id: "tricks", label: "Tricks", icon: RefreshCw },
  { id: "settings", label: "Settings", icon: Settings2 },
];

function messageFromError(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function getLocalDraftKey(userId: string, sessionId: string) {
  return `skate-training:${userId}:${sessionId}`;
}

function readLocalDraft(userId: string, sessionId: string): LocalSessionDraft | null {
  try {
    const raw = window.localStorage.getItem(getLocalDraftKey(userId, sessionId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const draft = parsed as Partial<LocalSessionDraft>;
    if (
      draft.cycleSessionId !== sessionId ||
      !Array.isArray(draft.results) ||
      typeof draft.durationMinutes !== "number" ||
      typeof draft.notes !== "string"
    ) return null;
    return draft as LocalSessionDraft;
  } catch {
    return null;
  }
}

function writeLocalDraft(userId: string, draft: LocalSessionDraft) {
  window.localStorage.setItem(
    getLocalDraftKey(userId, draft.cycleSessionId),
    JSON.stringify(draft),
  );
}

function removeLocalDraft(userId: string, sessionId: string) {
  try {
    window.localStorage.removeItem(getLocalDraftKey(userId, sessionId));
  } catch {
    // Local backup only; nothing to do if storage is unavailable.
  }
}

function normalizeSessionResults(
  results: SkateSessionDraftResult[] | undefined,
  assignments: SkateCycleSessionTrick[],
): SkateSessionDraftResult[] {
  const saved = new Map(
    (Array.isArray(results) ? results : []).map((result) => [result.assignment_id, result.sets]),
  );
  return assignments
    .filter((assignment) => assignment.trick_id !== null)
    .map((assignment) => {
      const priorSets = saved.get(assignment.id);
      return {
        assignment_id: assignment.id,
        sets: Array.from({ length: assignment.set_numbers?.length ?? SETS_PER_FOCUS_TRICK }, (_, index) => {
          const value = priorSets?.[index];
          return typeof value === "number" ? Math.min(ATTEMPTS_PER_SET, Math.max(0, Math.floor(value))) : 0;
        }),
      };
    });
}

async function loadWithRotation(userId: string) {
  let loaded = await loadSkateTrainingData(userId);
  if (!loaded.rotation) {
    // First use: create the rotation (seeds the default focus tricks, retires old cycles).
    // A parallel load may have created it already; the reload below tells.
    const startError = await startSkateRotation().then(() => null, (error: unknown) => error);
    loaded = await loadSkateTrainingData(userId);
    if (!loaded.rotation) throw startError ?? new Error("Could not start the rotation.");
  }
  return loaded;
}

function getTrick(data: SkateTrainingData, trickId: string | null | undefined) {
  return data.tricks.find((trick) => trick.id === trickId);
}

function getFamilyName(data: SkateTrainingData, trick: SkateTrick | undefined) {
  return data.families.find((family) => family.id === trick?.family_id)?.name ?? "Unknown family";
}

function getStageLabel(
  data: SkateTrainingData,
  trickId: string,
  stanceId: StanceId,
) {
  const progress = data.progress.find((row) => row.trick_id === trickId && row.stance_id === stanceId);
  const stage = data.stages.find((row) => row.id === progress?.current_stage_id);
  if (stage) return data.labels.find((label) => label.id === stage.label_id)?.name ?? "Level 1";
  return progress?.acquired ? "Level 1 · stage not assigned" : "Level 0";
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <article className="skate-stat-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail ? <small>{detail}</small> : null}
    </article>
  );
}

function SessionLogger({
  userId,
  data,
  cycleSession,
  sessionDraft,
  assignments,
  busy,
  onComplete,
  onError,
}: {
  userId: string;
  data: SkateTrainingData;
  cycleSession: SkateCycleSession;
  sessionDraft?: SkateCycleSessionDraft;
  assignments: SkateCycleSessionTrick[];
  busy: boolean;
  onComplete: (input: {
    cycleSessionId: string;
    durationMinutes: number;
    notes: string;
    results: SkateSessionDraftResult[];
  }) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [initialDraft] = useState(() => {
    const localDraft = readLocalDraft(userId, cycleSession.id);
    return localDraft ?? (sessionDraft ? {
      cycleSessionId: sessionDraft.cycle_session_id,
      results: sessionDraft.set_results,
      durationMinutes: sessionDraft.duration_minutes,
      notes: sessionDraft.notes,
    } : null);
  });
  const [results, setResults] = useState(() => normalizeSessionResults(initialDraft?.results, assignments));
  const [durationMinutes, setDurationMinutes] = useState(initialDraft?.durationMinutes ?? 60);
  const [notes, setNotes] = useState(initialDraft?.notes ?? "");
  const [readySessionId] = useState(cycleSession.id);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [finishing, setFinishing] = useState(false);
  const scheduled = assignments
    .filter((assignment) => assignment.trick_id)
    .sort((first, second) => first.superset.localeCompare(second.superset) || first.slot_number - second.slot_number);
  // Linked sides share one slot, so summarise per focus trick.
  const focusSummaryItems = [...new Map(scheduled.map((assignment) => [
    assignment.focus_trick_id ?? assignment.id,
    assignment,
  ])).entries()].map(([key, assignment]) => ({
    key,
    name: data.focusTricks.find((focusTrick) => focusTrick.id === assignment.focus_trick_id)?.name
      ?? getTrick(data, assignment.trick_id)?.name
      ?? "Trick unavailable",
    detail: scheduled
      .filter((candidate) => (candidate.focus_trick_id ?? candidate.id) === key)
      .map((candidate) => `${getTrick(data, candidate.trick_id)?.name ?? "Trick"} · ${candidate.stance_id}`)
      .join(" + "),
  }));
  const assignmentsBySuperset = (["A", "B"] as const).map((superset) =>
    scheduled.filter((assignment) => assignment.superset === superset));

  useEffect(() => {
    if (readySessionId !== cycleSession.id || finishing || results.length === 0) return;
    const save = window.setTimeout(() => {
      setSaveState("saving");
      void saveSkateRotationDraft(cycleSession.id, results, durationMinutes, notes)
        .then(() => setSaveState("saved")).catch((error: unknown) => {
        setSaveState("saved");
        onError(messageFromError(error));
      });
    }, 350);
    return () => window.clearTimeout(save);
  }, [cycleSession.id, durationMinutes, finishing, notes, onError, readySessionId, results]);

  const persistLocal = useCallback((nextResults: SkateSessionDraftResult[], nextDuration: number, nextNotes: string) => {
    try {
      writeLocalDraft(userId, {
        cycleSessionId: cycleSession.id,
        results: nextResults,
        durationMinutes: nextDuration,
        notes: nextNotes,
      });
    } catch (error) {
      onError(`Could not save a local session backup: ${messageFromError(error)}`);
    }
  }, [cycleSession.id, onError, userId]);

  function changeResult(assignmentId: string, setIndex: number, delta: number) {
    const next = results.map((result) => {
      if (result.assignment_id !== assignmentId) return result;
      const sets = [...result.sets];
      sets[setIndex] = Math.min(ATTEMPTS_PER_SET, Math.max(0, sets[setIndex] + delta));
      return { ...result, sets };
    });
    setResults(next);
    persistLocal(next, durationMinutes, notes);
  }

  function updateDuration(value: number) {
    const next = Math.min(600, Math.max(1, value || 1));
    setDurationMinutes(next);
    persistLocal(results, next, notes);
  }

  function updateNotes(value: string) {
    setNotes(value);
    persistLocal(results, durationMinutes, value);
  }

  async function finishSession() {
    if (!window.confirm("Finish this session and save all set results?")) return;
    setFinishing(true);
    try {
      await onComplete({ cycleSessionId: cycleSession.id, durationMinutes, notes, results });
      removeLocalDraft(userId, cycleSession.id);
    } catch (error) {
      onError(messageFromError(error));
      setFinishing(false);
    }
  }

  const renderSetRow = (assignment: SkateCycleSessionTrick, setIndex: number, setNumber: number) => {
    const trick = getTrick(data, assignment.trick_id);
    const landed = results.find((result) => result.assignment_id === assignment.id)?.sets[setIndex] ?? 0;
    return (
      <div className="skate-set-row" key={`${assignment.id}-${setIndex}`}>
        <span className="skate-set-number">Set {setNumber}</span>
        <div className="skate-attempt-cell is-focus">
          <div className="skate-attempt-name">
            <div className="skate-attempt-title">
              <span>{trick?.name ?? "Trick unavailable"} · {assignment.stance_id}</span>
            </div>
            <small>{getStageLabel(data, assignment.trick_id ?? "", assignment.stance_id)}</small>
          </div>
          <div className="skate-count-control">
            <button
              type="button"
              aria-label={`Decrease ${trick?.name ?? "trick"} ${assignment.stance_id} set ${setNumber}`}
              disabled={landed <= 0 || busy || finishing}
              onClick={() => changeResult(assignment.id, setIndex, -1)}
            >
              <Minus size={17} />
            </button>
            <strong>{landed}<span>/{ATTEMPTS_PER_SET}</span></strong>
            <button
              type="button"
              aria-label={`Increase ${trick?.name ?? "trick"} ${assignment.stance_id} set ${setNumber}`}
              disabled={landed >= ATTEMPTS_PER_SET || busy || finishing}
              onClick={() => changeResult(assignment.id, setIndex, 1)}
            >
              <Plus size={17} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section className="skate-card skate-session-logger">
      <div className="skate-session-heading">
        <div>
          <p className="skate-eyebrow">Session {cycleSession.session_number}</p>
          <h2>Structured session</h2>
        </div>
        <span className="skate-save-state">
          <span className={saveState === "saving" ? "is-saving" : ""} />
          {saveState === "saving" ? "Saving" : "Saved"}
        </span>
      </div>
      <FundamentalBanner name={cycleSession.fundamental_name_snapshot} />
      <p className="skate-helper-text">
        3 sets × 5 attempts per focus trick, worked through superset by superset. Linked tricks alternate sides set by set.
        A trick/stance levels up when two of its sets reach 3 landed.
      </p>
      <section className="skate-focus-summary" aria-label="Focus tricks for this session">
        <div className="skate-focus-summary-heading">
          <h3>Focus for this session</h3>
          <small>{focusSummaryItems.length} tricks · 3 × 5</small>
        </div>
        <div className="skate-focus-summary-list">
          {focusSummaryItems.map((item) => (
            <div className="skate-focus-trick" key={item.key}>
              <strong>{item.name}</strong>
              <span>{item.detail}</span>
            </div>
          ))}
        </div>
      </section>
      <div className="skate-interleaved-rounds">
        {assignmentsBySuperset.map((supersetAssignments, supersetIndex) => {
          const superset = supersetIndex === 0 ? "A" : "B";
          if (supersetAssignments.length === 0) return null;
          const trickCount = new Set(supersetAssignments.map((assignment) => assignment.slot_number)).size;
          return (
            <section className="skate-superset-card" key={superset}>
              <div className="skate-superset-heading">
                <span>{superset}</span>
                <h3>Superset {superset}</h3>
                <small>{trickCount} trick{trickCount === 1 ? "" : "s"}</small>
              </div>
              {Array.from({ length: SETS_PER_FOCUS_TRICK }, (_, setIndex) =>
                supersetAssignments
                  .filter((assignment) => assignment.set_numbers?.includes(setIndex + 1))
                  .map((assignment) => renderSetRow(
                    assignment,
                    assignment.set_numbers!.indexOf(setIndex + 1),
                    setIndex + 1,
                  )),
              )}
            </section>
          );
        })}
      </div>
      <div className="skate-session-extra-fields">
        <label>
          Session duration (minutes)
          <input
            type="number"
            min={1}
            max={600}
            value={durationMinutes}
            onChange={(event) => updateDuration(Number(event.target.value))}
          />
        </label>
        <label>
          Notes (optional)
          <textarea value={notes} onChange={(event) => updateNotes(event.target.value)} rows={2} />
        </label>
      </div>
      <button
        className="skate-button skate-button-primary skate-finish-session"
        type="button"
        disabled={busy || finishing || results.length !== scheduled.length}
        onClick={() => void finishSession()}
      >
        <Check size={19} />
        {finishing || busy ? "Saving session..." : "Finish session"}
      </button>
    </section>
  );
}

function EditableNameRow({
  id,
  name,
  deleteLabel,
  onSave,
  onDelete,
  onMove,
}: {
  id: string;
  name: string;
  deleteLabel: string;
  onSave: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onMove?: { up?: () => void; down?: () => void };
}) {
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="skate-editable-name"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!value.trim() || value.trim() === name) return;
        setSaving(true);
        try {
          await onSave(id, value.trim());
        } finally {
          setSaving(false);
        }
      }}
    >
      <input aria-label={name} value={value} onChange={(event) => setValue(event.target.value)} maxLength={80} />
      <button className="skate-button skate-button-secondary" type="submit" disabled={saving || !value.trim() || value.trim() === name}>
        Save
      </button>
      {onMove ? (
        <>
          <button className="skate-icon-button" type="button" aria-label={`Move ${name} up`} disabled={!onMove.up} onClick={onMove.up}><ArrowUp size={15} /></button>
          <button className="skate-icon-button" type="button" aria-label={`Move ${name} down`} disabled={!onMove.down} onClick={onMove.down}><ArrowDown size={15} /></button>
        </>
      ) : null}
      <button className="skate-icon-button is-danger" type="button" aria-label={deleteLabel} onClick={() => void onDelete(id)}>
        <Trash2 size={17} />
      </button>
    </form>
  );
}

export default function SkateTrainingApp({
  initialSection = "sessions",
}: {
  initialSection?: Section;
}) {
  const supabaseClient = getProgressionSupabaseClient();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(() => !supabaseClient);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [createAccount, setCreateAccount] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [data, setData] = useState<SkateTrainingData | null>(null);
  const [dataUserId, setDataUserId] = useState<string | null>(null);
  const [dataLoadFailed, setDataLoadFailed] = useState(false);
  const [section, setSection] = useState<Section>(initialSection);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [trickSearch, setTrickSearch] = useState("");
  const [familyFilter, setFamilyFilter] = useState("all");
  const [editingTrickId, setEditingTrickId] = useState<string | null>(null);
  const [stageDrafts, setStageDrafts] = useState<StageDrafts>(emptyStageDrafts);
  const [pendingLabels, setPendingLabels] = useState<PendingStageLabels>(emptyPendingLabels);
  const [newMetaSkill, setNewMetaSkill] = useState("");
  const [newLabel, setNewLabel] = useState("");

  const configurationError = getProgressionSupabaseConfigurationError();

  useEffect(() => {
    if (!supabaseClient) return;
    let active = true;
    void supabaseClient.auth.getSession().then(({ data: sessionData, error }) => {
      if (!active) return;
      if (error) setAuthMessage(error.message);
      setUser(sessionData.session?.user ?? null);
      setAuthReady(true);
    }).catch((error: unknown) => {
      if (!active) return;
      setAuthMessage(messageFromError(error));
      setAuthReady(true);
    });
    const { data: subscription } = supabaseClient.auth.onAuthStateChange((_event, session) => {
      setData(null);
      setDataUserId(null);
      setDataLoadFailed(false);
      setUser(session?.user ?? null);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [supabaseClient]);

  const refreshData = useCallback(async (userId: string) => {
    const refreshed = await loadWithRotation(userId);
    setData(refreshed);
    setDataUserId(userId);
    return refreshed;
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void loadWithRotation(user.id).then((nextData) => {
      if (!active) return;
      setData(nextData);
      setDataUserId(user.id);
      setDataLoadFailed(false);
    }).catch((error: unknown) => {
      if (active) {
        setErrorMessage(messageFromError(error));
        setDataLoadFailed(true);
      }
    });
    return () => { active = false; };
  }, [user]);

  async function runMutation<T>(
    action: () => Promise<T>,
    successMessage: string | ((result: T) => string),
  ) {
    if (!user) return;
    setBusy(true);
    setErrorMessage("");
    setNotice("");
    try {
      const result = await action();
      await refreshData(user.id);
      setNotice(typeof successMessage === "string" ? successMessage : successMessage(result));
    } catch (error) {
      setErrorMessage(messageFromError(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabaseClient) return;
    setAuthBusy(true);
    setAuthMessage("");
    try {
      const result = createAccount
        ? await supabaseClient.auth.signUp({ email: authEmail.trim(), password: authPassword })
        : await supabaseClient.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword });
      if (result.error) throw new Error(result.error.message);
      if (createAccount && !result.data.session) {
        setAuthMessage("Check your email to confirm your account, then sign in.");
      }
    } catch (error) {
      setAuthMessage(messageFromError(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!supabaseClient) return;
    setAuthBusy(true);
    try {
      const { error } = await supabaseClient.auth.signOut();
      if (error) throw new Error(error.message);
    } catch (error) {
      setErrorMessage(messageFromError(error));
    } finally {
      setAuthBusy(false);
    }
  }

  const plannedSession = data?.cycleSessions.find((session) => session.status === "planned") ?? null;
  const selectedTrick = data?.tricks.find((trick) => trick.id === editingTrickId);
  const trickHistory = data?.progressionHistory.filter((entry) => entry.trick_id === editingTrickId) ?? [];
  const configuredProgressCount = data
    ? data.progress.filter((progress) => progress.current_stage_id !== null).length
    : 0;

  const filteredTricks = useMemo(() => {
    if (!data) return [];
    const search = trickSearch.trim().toLowerCase();
    return data.tricks.filter((trick) => {
      const familyMatches = familyFilter === "all" || trick.family_id === familyFilter;
      const nameMatches = !search || trick.name.toLowerCase().includes(search);
      return familyMatches && nameMatches;
    });
  }, [data, familyFilter, trickSearch]);

  function openTrickEditor(trickId: string) {
    if (!data) return;
    setEditingTrickId(trickId);
    const drafts = emptyStageDrafts();
    for (const stage of data.stages
      .filter((row) => row.trick_id === trickId)
      .sort((first, second) => first.position - second.position)) {
      drafts[stage.stance_id][stage.stage_tier].push(stage.label_id);
    }
    setStageDrafts(drafts);
  }

  async function completeSession(input: {
    cycleSessionId: string;
    durationMinutes: number;
    notes: string;
    results: SkateSessionDraftResult[];
  }) {
    if (!user) return;
    setBusy(true);
    setErrorMessage("");
    setNotice("");
    try {
      const result = await completeSkateRotationSession(input);
      await refreshData(user.id);
      setNotice(`Session saved with ${result.total_landed} landed attempts; ${result.progression_advancements} progression${result.progression_advancements === 1 ? "" : "s"} advanced.`);
    } finally {
      setBusy(false);
    }
  }

  async function startSession(arrangement: SkateRotationArrangementItem[]) {
    await runMutation(() => startSkateRotationSession(arrangement), "Session started. Good luck!");
  }

  async function discardSession(cycleSessionId: string) {
    if (!user || !window.confirm("Discard this unfinished session? Attempts logged in it are lost; the rotation does not move.")) return;
    await runMutation(() => discardSkateRotationSession(cycleSessionId), "Session discarded.");
    removeLocalDraft(user.id, cycleSessionId);
  }

  async function toggleFocus(trick: SkateTrick, stance: StanceId) {
    if (!data) return;
    const focusTrick = findFocusTrick(data, trick.id, stance);
    const linked = focusTrick && focusTrick.variants.length > 1;
    await runMutation(
      () => setSkateFocus(trick.id, stance, !focusTrick),
      focusTrick
        ? `${trick.name} · ${stance} removed from focus${linked ? "; its linked side stays in focus" : ""}. Progression is kept.`
        : `${trick.name} · ${stance} added to the end of the rotation.`,
    );
  }

  async function linkFocusTricks(focusTrickId: string, partnerId: string) {
    await runMutation(() => linkSkateFocusTricks(focusTrickId, partnerId), "Linked: they now share one slot and alternate sets.");
  }

  async function unlinkFocusTrick(focusTrick: SkateFocusTrick) {
    await runMutation(() => unlinkSkateFocusTrick(focusTrick.id), `${focusTrick.name} unlinked; the second side joins the end of the rotation.`);
  }

  async function saveProgressionForStance(stance: StanceId) {
    if (!data || !selectedTrick) return;
    const nextLabels = PROGRESSION_TIERS.flatMap((tier) => stageDrafts[stance][tier]);
    const nextStageTiers = PROGRESSION_TIERS.flatMap((tier) =>
      stageDrafts[stance][tier].map(() => tier),
    );
    const currentLabels = data.stages
      .filter((stage) => stage.trick_id === selectedTrick.id && stage.stance_id === stance)
      .sort((a, b) => a.position - b.position)
      .map((stage) => stage.label_id);
    const currentTiers = data.stages
      .filter((stage) => stage.trick_id === selectedTrick.id && stage.stance_id === stance)
      .sort((a, b) => a.position - b.position)
      .map((stage) => stage.stage_tier);
    const changed = currentLabels.length !== nextLabels.length
      || currentLabels.some((labelId, index) => labelId !== nextLabels[index])
      || currentTiers.some((tier, index) => tier !== nextStageTiers[index]);
    const progress = data.progress.find((row) => row.trick_id === selectedTrick.id && row.stance_id === stance);
    const currentStageLabelId = data.stages.find((stage) => stage.id === progress?.current_stage_id)?.label_id;
    const oldCurrentIndex = currentStageLabelId ? currentLabels.indexOf(currentStageLabelId) : -1;
    const newCurrentIndex = currentStageLabelId ? nextLabels.indexOf(currentStageLabelId) : -1;
    const activeStageAffected = currentStageLabelId !== undefined && (
      newCurrentIndex < 0
      || oldCurrentIndex !== newCurrentIndex
      || currentLabels[oldCurrentIndex + 1] !== nextLabels[newCurrentIndex + 1]
      || currentTiers[oldCurrentIndex] !== nextStageTiers[newCurrentIndex]
    );
    const plannedSessionUses = Boolean(plannedSession && data.cycleSessionTricks.some(
      (assignment) => assignment.cycle_session_id === plannedSession.id
        && assignment.trick_id === selectedTrick.id
        && assignment.stance_id === stance,
    ));
    const requiresConfirmation = changed && (activeStageAffected || plannedSessionUses);
    if (requiresConfirmation && !window.confirm(
      "This change affects the current progression or the session in progress. Save this progression change?",
    )) return;
    await runMutation(() => saveSkateProgressionStages({
      trickId: selectedTrick.id,
      stanceId: stance,
      labelIds: nextLabels,
      stageTiers: nextStageTiers,
      confirmStageChange: requiresConfirmation,
    }), `${stance} progression saved.`);
  }

  function moveStage(stance: StanceId, tier: ProgressionTier, index: number, offset: number) {
    const nextIndex = index + offset;
    if (nextIndex < 0 || nextIndex >= stageDrafts[stance][tier].length) return;
    const labels = [...stageDrafts[stance][tier]];
    [labels[index], labels[nextIndex]] = [labels[nextIndex], labels[index]];
    setStageDrafts({
      ...stageDrafts,
      [stance]: { ...stageDrafts[stance], [tier]: labels },
    });
  }

  function addStage(stance: StanceId, tier: ProgressionTier) {
    const labelId = pendingLabels[stance][tier];
    if (!labelId || PROGRESSION_TIERS.some((stageTier) =>
      stageDrafts[stance][stageTier].includes(labelId))) return;
    setStageDrafts({
      ...stageDrafts,
      [stance]: { ...stageDrafts[stance], [tier]: [...stageDrafts[stance][tier], labelId] },
    });
    setPendingLabels({
      ...pendingLabels,
      [stance]: { ...pendingLabels[stance], [tier]: "" },
    });
  }

  async function saveMetaSkillName(id: string, name: string) {
    if (!user) return;
    await runMutation(() => renameSkateMetaSkill(id, user.id, name), "Fundamental updated.");
  }

  async function removeMetaSkill(id: string) {
    if (!user || !window.confirm("Delete this fundamental? One used by an old training block cannot be deleted.")) return;
    await runMutation(() => deleteSkateMetaSkill(id, user.id), "Fundamental deleted.");
  }

  async function moveMetaSkill(index: number, offset: -1 | 1) {
    if (!user || !data) return;
    const ordered = [...data.metaSkills];
    [ordered[index], ordered[index + offset]] = [ordered[index + offset], ordered[index]];
    await runMutation(() => reorderSkateMetaSkills(user.id, ordered), "Fundamentals reordered.");
  }

  async function saveLevelLabelName(id: string, name: string) {
    if (!user) return;
    await runMutation(() => renameSkateLevelLabel(id, user.id, name), "Level label updated.");
  }

  async function removeLevelLabel(label: SkateLevelLabel) {
    if (!user || !data) return;
    const usageCount = data.stages.filter((stage) => stage.label_id === label.id).length;
    const prompt = usageCount
      ? `This label appears in ${usageCount} progression stage${usageCount === 1 ? "" : "s"}. Deleting it removes it from those sequences; saved history remains. Continue?`
      : `Delete "${label.name}"?`;
    if (!window.confirm(prompt)) return;
    await runMutation(() => deleteSkateLevelLabel(label.id, user.id), "Level label deleted.");
  }

  if (!authReady || (user && dataUserId !== user.id && !dataLoadFailed)) {
    return (
      <main className="progression-app skate-training-app">
        <div className="skate-training-content skate-loading"><span className="skate-spinner" />Loading skate training...</div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="progression-app progression-auth-shell skate-training-app">
        <section className="progression-auth-card">
          <p className="progression-eyebrow">DELIBERATE PRACTICE</p>
          <h1>Skate training</h1>
          <p>Sign in to manage your focus tricks and save every practice session.</p>
          {configurationError ? <p className="skate-error">{configurationError}</p> : null}
          <form className="progression-stack" onSubmit={(event) => void handleAuthSubmit(event)}>
            <label>Email<input type="email" autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} required /></label>
            <label>Password<input type="password" autoComplete={createAccount ? "new-password" : "current-password"} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} minLength={8} required /></label>
            <button className="skate-button skate-button-primary" type="submit" disabled={authBusy || !supabaseClient}>
              {authBusy ? "Please wait..." : createAccount ? "Create account" : "Sign in"}
            </button>
          </form>
          {authMessage ? <p className="skate-auth-message" role="status">{authMessage}</p> : null}
          <button className="skate-text-button" type="button" onClick={() => setCreateAccount(!createAccount)}>
            {createAccount ? "Already have an account? Sign in" : "Create an account"}
          </button>
        </section>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="progression-app skate-training-app">
        <div className="skate-training-content">
          {errorMessage ? <p className="skate-error" role="alert">{errorMessage}</p> : null}
          <button className="skate-button skate-button-secondary" onClick={() => {
            setDataLoadFailed(false);
            void refreshData(user.id).catch((error: unknown) => {
              setErrorMessage(messageFromError(error));
              setDataLoadFailed(true);
            });
          }}>
            Retry loading skate training
          </button>
        </div>
      </main>
    );
  }

  const focusStanceCount = data.focusTricks.reduce((total, focusTrick) => total + focusTrick.variants.length, 0);

  return (
    <main className="progression-app skate-training-app">
      <div className="skate-training-content">
        <header className="skate-training-header">
          <div className="skate-brand">
            <span className="skate-brand-mark"><Activity size={21} /></span>
            <div><p className="skate-eyebrow">DELIBERATE PRACTICE</p><h1>{SECTIONS.find((item) => item.id === section)?.label}</h1></div>
          </div>
          <button className="skate-icon-button" type="button" aria-label="Sign out" disabled={authBusy} onClick={() => void signOut()}>
            <LogOut size={18} />
          </button>
        </header>

        <nav className="skate-section-nav" aria-label="Skate training sections">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={section === id ? "is-active" : ""}
              aria-current={section === id ? "page" : undefined}
              onClick={() => { setSection(id); setErrorMessage(""); setNotice(""); }}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
          <Link href="/workouts" aria-label="Workouts">
            <Dumbbell size={18} />
            <span>Workout</span>
          </Link>
        </nav>

        {errorMessage ? <p className="skate-error" role="alert">{errorMessage}</p> : null}
        {notice ? <p className="skate-notice" role="status">{notice}</p> : null}

        {section === "sessions" ? (
          <div className="skate-page-stack">
            {plannedSession ? (
              <>
                <SessionLogger
                  key={plannedSession.id}
                  userId={user.id}
                  data={data}
                  cycleSession={plannedSession}
                  sessionDraft={data.sessionDrafts.find((draft) => draft.cycle_session_id === plannedSession.id)}
                  assignments={data.cycleSessionTricks.filter((assignment) => assignment.cycle_session_id === plannedSession.id)}
                  busy={busy}
                  onComplete={completeSession}
                  onError={setErrorMessage}
                />
                <button
                  className="skate-text-button is-danger"
                  type="button"
                  disabled={busy}
                  onClick={() => void discardSession(plannedSession.id)}
                >
                  <Trash2 size={16} /> Discard this session
                </button>
              </>
            ) : (
              <RotationSessionPreview data={data} busy={busy} onStart={startSession} />
            )}

            <section className="skate-card">
              <div className="skate-section-heading"><div><p className="skate-eyebrow">TRAINING OVERVIEW</p><h2>Where you stand</h2></div></div>
              <div className="skate-stats-grid">
                <Stat label="Focus tricks" value={`${data.focusTricks.length}`} detail={`${focusStanceCount} trick/stance combinations`} />
                <Stat label="Progressions set" value={`${configuredProgressCount} / ${data.progress.length}`} detail="trick + stance sequences" />
                <Stat label="Fundamentals" value={`${data.metaSkills.length}`} detail="one per structured session" />
              </div>
            </section>

            <section className="skate-card">
              <div className="skate-section-heading"><div><p className="skate-eyebrow">RECENT PRACTICE</p><h2>Completed sessions</h2></div></div>
              {data.practices.length ? (
                <div className="skate-recent-list">
                  {data.practices.slice(0, 5).map((practice) => {
                    const cycleSession = data.cycleSessions.find((session) => session.id === practice.cycle_session_id);
                    return (
                      <article key={practice.id}>
                        <div>
                          <strong>{cycleSession ? `Session ${cycleSession.session_number}` : "Skate session"}</strong>
                          <small>{new Date(practice.completed_at).toLocaleDateString()}{cycleSession?.fundamental_name_snapshot ? ` · ${cycleSession.fundamental_name_snapshot}` : ""}</small>
                        </div>
                        <span>{practice.duration_minutes} min</span>
                      </article>
                    );
                  })}
                </div>
              ) : <p className="skate-helper-text">Completed practice sessions will appear here.</p>}
            </section>
          </div>
        ) : null}

        {section === "tricks" ? (
          <div className="skate-page-stack">
            <section className="skate-page-intro">
              <p className="skate-eyebrow">CATALOGUE & PROGRESSION</p>
              <h2>Tricks</h2>
              <p>Tap a stance to put that trick/stance in focus. Open a trick to edit its progression; every trick and stance progresses separately.</p>
            </section>
            <FocusOverview data={data} busy={busy} onLink={linkFocusTricks} onUnlink={unlinkFocusTrick} />
            <section className="skate-card skate-trick-tools">
              <label className="skate-search-field"><Search size={17} /><input value={trickSearch} onChange={(event) => setTrickSearch(event.target.value)} placeholder="Search tricks" /></label>
              <select aria-label="Filter by family" value={familyFilter} onChange={(event) => setFamilyFilter(event.target.value)}>
                <option value="all">All families</option>
                {data.families.map((family) => <option key={family.id} value={family.id}>{family.name}</option>)}
              </select>
            </section>
            {data.families.filter((family) => familyFilter === "all" || family.id === familyFilter).map((family) => {
              const familyTricks = filteredTricks.filter((trick) => trick.family_id === family.id);
              if (!familyTricks.length) return null;
              return (
                <section className="skate-card skate-family-section" key={family.id}>
                  <div className="skate-section-heading"><div><p className="skate-eyebrow">TRICK FAMILY</p><h2>{family.name}</h2></div><span className="skate-count-chip">{familyTricks.length}</span></div>
                  <div className="skate-trick-list">
                    {familyTricks.map((trick) => {
                      const focusCount = STANCES.filter((stance) => findFocusTrick(data, trick.id, stance)).length;
                      return (
                        <article className="skate-trick-row" key={trick.id}>
                          <button className="skate-trick-open" type="button" onClick={() => openTrickEditor(trick.id)}>
                            <span><strong>{trick.name}</strong><small>{focusCount ? `${focusCount} stance${focusCount === 1 ? "" : "s"} in focus` : "Not in focus"} · Manage progression</small></span>
                            <ArrowRight size={18} />
                          </button>
                          <div className="skate-eligibility-chips" aria-label={`Focus stances for ${trick.name}`}>
                            {STANCES.map((stance) => {
                              const inFocus = Boolean(findFocusTrick(data, trick.id, stance));
                              return (
                                <button
                                  key={stance}
                                  type="button"
                                  className={`skate-stance-chip${inFocus ? " is-eligible" : ""}`}
                                  aria-pressed={inFocus}
                                  aria-label={`${trick.name} ${stance}: ${inFocus ? "in focus" : "not in focus"}`}
                                  disabled={busy}
                                  onClick={() => void toggleFocus(trick, stance)}
                                >
                                  {stance}
                                </button>
                              );
                            })}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            {filteredTricks.length === 0 ? <section className="skate-card skate-empty-state"><Search size={21} /><p>No tricks match this search.</p></section> : null}
          </div>
        ) : null}

        {section === "settings" ? (
          <div className="skate-page-stack">
            <section className="skate-page-intro">
              <p className="skate-eyebrow">PERSONALIZE YOUR PRACTICE</p>
              <h2>Settings</h2>
              <p>Manage your fundamentals and reusable level labels.</p>
            </section>
            <section className="skate-card">
              <div className="skate-section-heading"><div><p className="skate-eyebrow">TECHNICAL FOCUS</p><h2>Fundamentals</h2></div></div>
              <p className="skate-helper-text">Each structured session gets the next fundamental in this list, starting over after the last one. New entries join at the end.</p>
              <div className="skate-editable-list">
                {data.metaSkills.map((skill, index) => (
                  <EditableNameRow
                    key={`${skill.id}-${skill.name}`}
                    id={skill.id}
                    name={skill.name}
                    deleteLabel={`Delete ${skill.name}`}
                    onSave={saveMetaSkillName}
                    onDelete={removeMetaSkill}
                    onMove={{
                      up: index > 0 && !busy ? () => void moveMetaSkill(index, -1) : undefined,
                      down: index < data.metaSkills.length - 1 && !busy ? () => void moveMetaSkill(index, 1) : undefined,
                    }}
                  />
                ))}
              </div>
              <form className="skate-add-form" onSubmit={(event) => {
                event.preventDefault();
                if (!newMetaSkill.trim()) return;
                void runMutation(async () => {
                  await createSkateMetaSkill(user.id, newMetaSkill.trim(), Math.max(0, ...data.metaSkills.map((skill) => skill.sort_order)) + 1);
                  setNewMetaSkill("");
                }, "Fundamental added.");
              }}>
                <input aria-label="New fundamental" placeholder="Add a fundamental" value={newMetaSkill} onChange={(event) => setNewMetaSkill(event.target.value)} maxLength={80} />
                <button className="skate-button skate-button-secondary" type="submit" disabled={busy || !newMetaSkill.trim()}><Plus size={17} /> Add</button>
              </form>
            </section>

            <section className="skate-card">
              <div className="skate-section-heading"><div><p className="skate-eyebrow">REUSABLE LEVEL NAMES</p><h2>Level labels</h2></div></div>
              <p className="skate-helper-text">Labels are reusable names; their stage is assigned separately in each trick and stance progression.</p>
              <div className="skate-editable-list">
                {data.labels.map((label) => (
                  <EditableNameRow key={`${label.id}-${label.name}`} id={label.id} name={label.name} deleteLabel={`Delete ${label.name}`} onSave={saveLevelLabelName} onDelete={async (id) => {
                    const row = data.labels.find((candidate) => candidate.id === id);
                    if (row) await removeLevelLabel(row);
                  }} />
                ))}
              </div>
              <form className="skate-add-form" onSubmit={(event) => {
                event.preventDefault();
                if (!newLabel.trim()) return;
                void runMutation(async () => {
                  await createSkateLevelLabel(user.id, newLabel.trim());
                  setNewLabel("");
                }, "Level label added.");
              }}>
                <input aria-label="New level label" placeholder="Add a label, e.g. Rolling" value={newLabel} onChange={(event) => setNewLabel(event.target.value)} maxLength={80} />
                <button className="skate-button skate-button-secondary" type="submit" disabled={busy || !newLabel.trim()}><Plus size={17} /> Add</button>
              </form>
            </section>
          </div>
        ) : null}

        {selectedTrick && section === "tricks" ? (
          <div className="skate-drawer-backdrop" role="presentation" onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditingTrickId(null);
          }}>
            <section className="skate-trick-drawer" role="dialog" aria-modal="true" aria-labelledby="skate-trick-drawer-title">
              <div className="skate-drawer-heading">
                <div><p className="skate-eyebrow">{getFamilyName(data, selectedTrick)}</p><h2 id="skate-trick-drawer-title">{selectedTrick.name}</h2></div>
                <button className="skate-icon-button" type="button" aria-label="Close trick editor" onClick={() => setEditingTrickId(null)}><X size={20} /></button>
              </div>
              <p className="skate-helper-text">Set focus and a separate progression sequence for each stance.</p>
              <div className="skate-drawer-stances">
                {STANCES.map((stance) => {
                  const inFocus = Boolean(findFocusTrick(data, selectedTrick.id, stance));
                  const progress = data.progress.find((row) => row.trick_id === selectedTrick.id && row.stance_id === stance);
                  const currentStage = data.stages.find((stage) => stage.id === progress?.current_stage_id);
                  const currentLabel = data.labels.find((label) => label.id === currentStage?.label_id)?.name
                    ?? (progress?.acquired ? "Level 1 · stage not assigned" : undefined);
                  const entries = trickHistory.filter((entry) => entry.stance_id === stance).slice(0, 5);
                  return (
                    <section className="skate-drawer-stance" key={stance}>
                      <div className="skate-drawer-stance-heading">
                        <div><span className="skate-assignment-stance">{stance}</span><strong>{currentLabel ?? "Level 0"}</strong></div>
                        <button
                          className={`skate-toggle${inFocus ? " is-on" : ""}`}
                          type="button"
                          aria-pressed={inFocus}
                          onClick={() => void toggleFocus(selectedTrick, stance)}
                          disabled={busy}
                        >
                          {inFocus ? "In focus" : "Not in focus"}
                        </button>
                      </div>
                      {PROGRESSION_TIERS.map((tier) => {
                        const levelOffset = PROGRESSION_TIERS
                          .slice(0, PROGRESSION_TIERS.indexOf(tier))
                          .reduce((total, priorTier) => total + stageDrafts[stance][priorTier].length, 0);
                        return (
                          <section className="skate-stage-group" key={tier}>
                            <h4>{tier[0]?.toUpperCase()}{tier.slice(1)}</h4>
                            <ol className="skate-stage-list">
                              {stageDrafts[stance][tier].map((labelId, index) => {
                                const label = data.labels.find((candidate) => candidate.id === labelId);
                                return (
                                  <li key={`${labelId}-${index}`}>
                                    <span><i>{levelOffset + index + 1}</i>{label?.name ?? "Missing label"}</span>
                                    <div>
                                      <button className="skate-icon-button" type="button" aria-label={`Move ${label?.name} up within ${tier}`} disabled={index === 0} onClick={() => moveStage(stance, tier, index, -1)}><ArrowUp size={15} /></button>
                                      <button className="skate-icon-button" type="button" aria-label={`Move ${label?.name} down within ${tier}`} disabled={index === stageDrafts[stance][tier].length - 1} onClick={() => moveStage(stance, tier, index, 1)}><ArrowDown size={15} /></button>
                                      <button className="skate-icon-button is-danger" type="button" aria-label={`Remove ${label?.name}`} onClick={() => setStageDrafts({
                                        ...stageDrafts,
                                        [stance]: {
                                          ...stageDrafts[stance],
                                          [tier]: stageDrafts[stance][tier].filter((id) => id !== labelId),
                                        },
                                      })}><X size={15} /></button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ol>
                            <div className="skate-stage-add">
                              <select
                                aria-label={`Choose a ${tier} label for ${stance}`}
                                value={pendingLabels[stance][tier]}
                                onChange={(event) => setPendingLabels({
                                  ...pendingLabels,
                                  [stance]: { ...pendingLabels[stance], [tier]: event.target.value },
                                })}
                              >
                                <option value="">Choose level label</option>
                                {data.labels.filter((label) =>
                                  !PROGRESSION_TIERS.some((stageTier) =>
                                    stageDrafts[stance][stageTier].includes(label.id),
                                  ),
                                ).map((label) => <option key={label.id} value={label.id}>{label.name}</option>)}
                              </select>
                              <button className="skate-button skate-button-secondary" type="button" disabled={!pendingLabels[stance][tier]} onClick={() => addStage(stance, tier)}><Plus size={16} /> Add</button>
                            </div>
                          </section>
                        );
                      })}
                      <button className="skate-button skate-button-primary skate-save-stage" type="button" disabled={busy} onClick={() => void saveProgressionForStance(stance)}>Save {stance} progression</button>
                      {entries.length ? (
                        <div className="skate-history-list">
                          <strong>Recent progression history</strong>
                          {entries.map((entry: SkateProgressionHistory) => (
                            <span key={entry.id}>{entry.from_label ?? "Started"} → {entry.to_label} · {new Date(entry.advanced_at).toLocaleDateString()}</span>
                          ))}
                        </div>
                      ) : <p className="skate-muted-small">No progression history yet.</p>}
                    </section>
                  );
                })}
              </div>
            </section>
          </div>
        ) : null}

        <footer className="skate-training-footer">
          <span>{user.email}</span>
          <span>{data.tricks.length} tricks · {data.labels.length} labels</span>
        </footer>
      </div>
    </main>
  );
}
