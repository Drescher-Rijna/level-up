"use client";

import { ArrowDown, ArrowUp, Compass, Play, Plus, Repeat2, Trash2, X } from "lucide-react";
import { useState } from "react";
import {
  arrangeSupersets,
  MAX_FOCUS_TRICKS_PER_SESSION,
  rotationQueue,
  variantSetNumbers,
} from "@/lib/rotation";
import type {
  SkateFocusTrick,
  SkateRotationArrangementItem,
  SkateStance,
  SkateTrainingData,
} from "@/lib/skate-training";

type StanceId = SkateStance["id"];
const STANCES: StanceId[] = ["Regular", "Switch", "Nollie", "Fakie"];
const MAX_VARIANTS = 3;

function trickName(data: SkateTrainingData, trickId: string) {
  return data.tricks.find((trick) => trick.id === trickId)?.name ?? "Trick unavailable";
}

export function focusTrickFamily(data: SkateTrainingData, focusTrick: SkateFocusTrick) {
  const trick = data.tricks.find((candidate) => candidate.id === focusTrick.variants[0]?.trick_id);
  return data.families.find((family) => family.id === trick?.family_id)?.name ?? "Other";
}

export function describeVariants(data: SkateTrainingData, focusTrick: SkateFocusTrick) {
  return focusTrick.variants
    .map((variant) => `${trickName(data, variant.trick_id)} · ${variant.stance_id}`)
    .join("  +  ");
}

function rotationFocusQueue(data: SkateTrainingData) {
  const state = data.rotationState;
  return rotationQueue(
    data.focusTricks.filter((focusTrick) => focusTrick.variants.length > 0),
    state?.last_focus_position != null && state.last_focus_id
      ? { position: state.last_focus_position, id: state.last_focus_id }
      : null,
  );
}

export function nextFundamental(data: SkateTrainingData) {
  const state = data.rotationState;
  return rotationQueue(
    data.metaSkills.map((skill) => ({ ...skill, position: skill.sort_order })),
    state?.last_fundamental_sort_order != null && state.last_fundamental_id
      ? { position: state.last_fundamental_sort_order, id: state.last_fundamental_id }
      : null,
  )[0] ?? null;
}

/** The next structured session as the database will create it. */
export function buildRotationPlan(data: SkateTrainingData) {
  const focusTricks = rotationFocusQueue(data).slice(0, MAX_FOCUS_TRICKS_PER_SESSION);
  const supersets = arrangeSupersets(focusTricks, (focusTrick) => focusTrickFamily(data, focusTrick));
  const arrangement: SkateRotationArrangementItem[] = supersets.flatMap((group, groupIndex) =>
    group.map((focusTrick, slotIndex) => ({
      focus_trick_id: focusTrick.id,
      superset: groupIndex === 0 ? "A" as const : "B" as const,
      slot_number: slotIndex + 1,
    })),
  );
  return { focusTricks, supersets, arrangement, fundamental: nextFundamental(data) };
}

export function FundamentalBanner({ name, upcoming = false }: { name: string | null; upcoming?: boolean }) {
  return (
    <section className="skate-fundamental-banner" aria-label="Fundamental for this session">
      <Compass size={20} aria-hidden="true" />
      <div>
        <p className="skate-eyebrow">{upcoming ? "NEXT FUNDAMENTAL" : "FUNDAMENTAL FOR THIS SESSION"}</p>
        <strong>{name ?? "No fundamentals in your list"}</strong>
        {name ? <small>Keep this in mind on every attempt — and in anything else you skate today.</small> : null}
      </div>
    </section>
  );
}

export function RotationSessionPreview({
  data,
  busy,
  onStart,
}: {
  data: SkateTrainingData;
  busy: boolean;
  onStart: (arrangement: SkateRotationArrangementItem[]) => Promise<void>;
}) {
  const plan = buildRotationPlan(data);
  if (plan.focusTricks.length === 0) {
    return (
      <section className="skate-card skate-empty-state">
        <Repeat2 size={24} /><h2>No focus tricks</h2>
        <p>Add focus tricks in the Rotation tab to plan structured sessions.</p>
      </section>
    );
  }
  return (
    <section className="skate-card">
      <div className="skate-section-heading">
        <div><p className="skate-eyebrow">NEXT STRUCTURED SESSION</p><h2>{plan.focusTricks.length} focus trick{plan.focusTricks.length === 1 ? "" : "s"}</h2></div>
      </div>
      <FundamentalBanner name={plan.fundamental?.name ?? null} upcoming />
      <p className="skate-helper-text">3 sets × 5 attempts per focus trick. Two-sided tricks alternate sides set by set.</p>
      <div className="skate-rotation-supersets">
        {plan.supersets.map((group, groupIndex) => (
          <section className="skate-superset-card" key={groupIndex}>
            <div className="skate-superset-heading">
              <span>{groupIndex === 0 ? "A" : "B"}</span>
              <h3>Superset {groupIndex === 0 ? "A" : "B"}</h3>
              <small>{group.length} trick{group.length === 1 ? "" : "s"}</small>
            </div>
            {group.map((focusTrick) => {
              const sets = variantSetNumbers(focusTrick.variants.length, focusTrick.times_practiced);
              return (
                <div className="skate-rotation-trick" key={focusTrick.id}>
                  <div><strong>{focusTrick.name}</strong><small>{focusTrickFamily(data, focusTrick)}</small></div>
                  {focusTrick.variants.length > 1 ? (
                    <ul>
                      {focusTrick.variants.map((variant, index) => (
                        <li key={`${variant.trick_id}-${variant.stance_id}`}>
                          {trickName(data, variant.trick_id)} · {variant.stance_id}: set {sets[index]?.join(" & ")}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <button
        className="skate-button skate-button-primary"
        type="button"
        disabled={busy}
        onClick={() => void onStart(plan.arrangement)}
      >
        <Play size={17} /> Start session
      </button>
      <p className="skate-helper-text">Free session today? Just skate — neither rotation moves until you finish a structured session.</p>
    </section>
  );
}

export function StartRotationCard({
  hasActiveBlock,
  busy,
  onStart,
}: {
  hasActiveBlock: boolean;
  busy: boolean;
  onStart: () => Promise<void>;
}) {
  return (
    <section className="skate-card">
      <div className="skate-section-heading">
        <div><p className="skate-eyebrow">NEW TRAINING FORMAT</p><h2>Rolling rotation</h2></div>
      </div>
      <p className="skate-helper-text">
        Structured sessions work through your focus tricks six at a time, and your fundamentals one per session,
        continuing where you left off. Free sessions don&apos;t move either rotation.
      </p>
      <button
        className="skate-button skate-button-primary"
        type="button"
        disabled={busy}
        onClick={() => {
          const message = hasActiveBlock
            ? "Start the rolling rotation? Your current block is deleted if you never logged a session in it; otherwise it is closed and its history is kept. Draft cycles are deleted. Progression and history are not changed."
            : "Start the rolling rotation? Draft cycles are deleted. Progression and history are not changed.";
          if (window.confirm(message)) void onStart();
        }}
      >
        <Repeat2 size={17} /> Start rolling rotation
      </button>
    </section>
  );
}

function AddFocusTrickForm({
  data,
  busy,
  onAdd,
}: {
  data: SkateTrainingData;
  busy: boolean;
  onAdd: (name: string, variants: { trick_id: string; stance_id: StanceId }[]) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [variants, setVariants] = useState<{ trick_id: string; stance_id: StanceId }[]>([]);
  const [pendingTrick, setPendingTrick] = useState("");
  const [pendingStance, setPendingStance] = useState<StanceId>("Regular");
  const pendingIsDuplicate = variants.some(
    (variant) => variant.trick_id === pendingTrick && variant.stance_id === pendingStance,
  );

  return (
    <form
      className="skate-focus-add"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim() || variants.length === 0) return;
        void onAdd(name.trim(), variants).then((added) => {
          if (!added) return;
          setName("");
          setVariants([]);
        });
      }}
    >
      <h3>Add a focus trick</h3>
      <label>Name<input value={name} maxLength={80} placeholder="e.g. Tailslide" onChange={(event) => setName(event.target.value)} /></label>
      <div className="skate-focus-add-variant">
        <select aria-label="Trick" value={pendingTrick} onChange={(event) => {
          setPendingTrick(event.target.value);
          if (!name.trim()) setName(event.target.selectedOptions[0]?.text ?? "");
        }}>
          <option value="">Choose trick</option>
          {data.families.map((family) => (
            <optgroup key={family.id} label={family.name}>
              {data.tricks.filter((trick) => trick.family_id === family.id).map((trick) => (
                <option key={trick.id} value={trick.id}>{trick.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <select aria-label="Stance" value={pendingStance} onChange={(event) => setPendingStance(event.target.value as StanceId)}>
          {STANCES.map((stance) => <option key={stance} value={stance}>{stance}</option>)}
        </select>
        <button
          className="skate-button skate-button-secondary"
          type="button"
          disabled={!pendingTrick || pendingIsDuplicate || variants.length >= MAX_VARIANTS}
          onClick={() => {
            setVariants([...variants, { trick_id: pendingTrick, stance_id: pendingStance }]);
            setPendingTrick("");
          }}
        >
          <Plus size={16} /> Variant
        </button>
      </div>
      {variants.length ? (
        <ul className="skate-focus-variant-list">
          {variants.map((variant, index) => (
            <li key={`${variant.trick_id}-${variant.stance_id}`}>
              {trickName(data, variant.trick_id)} · {variant.stance_id}
              <button className="skate-icon-button" type="button" aria-label="Remove variant" onClick={() => setVariants(variants.filter((_, candidate) => candidate !== index))}><X size={14} /></button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="skate-helper-text">Add up to three variants. With two or more (e.g. BS and FS), the 3 sets alternate between them.</p>
      <button className="skate-button skate-button-primary" type="submit" disabled={busy || !name.trim() || variants.length === 0}>
        Add to end of rotation
      </button>
    </form>
  );
}

export function RotationManager({
  data,
  busy,
  onAdd,
  onRemove,
  onMove,
}: {
  data: SkateTrainingData;
  busy: boolean;
  onAdd: (name: string, variants: { trick_id: string; stance_id: StanceId }[]) => Promise<boolean>;
  onRemove: (focusTrick: SkateFocusTrick) => Promise<void>;
  onMove: (focusTrickId: string, direction: -1 | 1) => Promise<void>;
}) {
  const ordered = [...data.focusTricks].sort((first, second) => first.position - second.position);
  const upNext = new Set(buildRotationPlan(data).focusTricks.map((focusTrick) => focusTrick.id));
  const fundamental = nextFundamental(data);

  return (
    <div className="skate-page-stack">
      <section className="skate-page-intro">
        <p className="skate-eyebrow">ROLLING ROTATION</p>
        <h2>Focus tricks</h2>
        <p>Each structured session takes the next six tricks in this list, then continues from there. Adding or removing tricks never restarts the rotation.</p>
      </section>
      <FundamentalBanner name={fundamental?.name ?? null} upcoming />
      <section className="skate-card">
        <div className="skate-section-heading">
          <div><p className="skate-eyebrow">ROTATION ORDER</p><h2>{ordered.length} focus trick{ordered.length === 1 ? "" : "s"}</h2></div>
        </div>
        <ol className="skate-focus-list">
          {ordered.map((focusTrick, index) => (
            <li key={focusTrick.id} className={upNext.has(focusTrick.id) ? "is-next" : ""}>
              <span className="skate-focus-index">{index + 1}</span>
              <div>
                <strong>{focusTrick.name}</strong>
                <small>{focusTrickFamily(data, focusTrick)} · {describeVariants(data, focusTrick)}</small>
              </div>
              {upNext.has(focusTrick.id) ? <span className="skate-status-chip is-active">Next</span> : null}
              <div className="skate-focus-actions">
                <button className="skate-icon-button" type="button" aria-label={`Move ${focusTrick.name} up`} disabled={busy || index === 0} onClick={() => void onMove(focusTrick.id, -1)}><ArrowUp size={15} /></button>
                <button className="skate-icon-button" type="button" aria-label={`Move ${focusTrick.name} down`} disabled={busy || index === ordered.length - 1} onClick={() => void onMove(focusTrick.id, 1)}><ArrowDown size={15} /></button>
                <button className="skate-icon-button is-danger" type="button" aria-label={`Remove ${focusTrick.name}`} disabled={busy} onClick={() => void onRemove(focusTrick)}><Trash2 size={15} /></button>
              </div>
            </li>
          ))}
        </ol>
        <AddFocusTrickForm data={data} busy={busy} onAdd={onAdd} />
      </section>
    </div>
  );
}
