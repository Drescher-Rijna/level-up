"use client";

import { Compass, Link2, Play, Repeat2, Unlink2 } from "lucide-react";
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

function trickName(data: SkateTrainingData, trickId: string) {
  return data.tricks.find((trick) => trick.id === trickId)?.name ?? "Trick unavailable";
}

export function focusTrickFamily(data: SkateTrainingData, focusTrick: SkateFocusTrick) {
  const trick = data.tricks.find((candidate) => candidate.id === focusTrick.variants[0]?.trick_id);
  return data.families.find((family) => family.id === trick?.family_id)?.name ?? "Other";
}

function describeVariants(data: SkateTrainingData, focusTrick: SkateFocusTrick) {
  return focusTrick.variants
    .map((variant) => `${trickName(data, variant.trick_id)} · ${variant.stance_id}`)
    .join("  +  ");
}

/** The focus trick that a trick/stance belongs to, if it is in focus. */
export function findFocusTrick(data: SkateTrainingData, trickId: string, stanceId: StanceId) {
  return data.focusTricks.find((focusTrick) => focusTrick.variants.some(
    (variant) => variant.trick_id === trickId && variant.stance_id === stanceId,
  ));
}

// "BS 50-50" <-> "FS 50-50" in the same stance.
function suggestedPartner(data: SkateTrainingData, focusTrick: SkateFocusTrick, candidates: SkateFocusTrick[]) {
  const variant = focusTrick.variants[0];
  const name = variant ? trickName(data, variant.trick_id) : "";
  const match = /^(BS|FS) (.+)$/.exec(name);
  if (!variant || !match) return undefined;
  const partnerName = `${match[1] === "BS" ? "FS" : "BS"} ${match[2]}`;
  return candidates.find((candidate) => candidate.variants[0]?.stance_id === variant.stance_id
    && trickName(data, candidate.variants[0].trick_id) === partnerName);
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
        <p>Tap a stance on a trick in the Tricks tab to put it in focus.</p>
      </section>
    );
  }
  return (
    <section className="skate-card">
      <div className="skate-section-heading">
        <div><p className="skate-eyebrow">NEXT STRUCTURED SESSION</p><h2>{plan.focusTricks.length} focus trick{plan.focusTricks.length === 1 ? "" : "s"}</h2></div>
      </div>
      <FundamentalBanner name={plan.fundamental?.name ?? null} upcoming />
      <p className="skate-helper-text">3 sets × 5 attempts per focus trick. Linked tricks alternate sides set by set.</p>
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

function LinkControl({
  data,
  focusTrick,
  candidates,
  busy,
  onLink,
}: {
  data: SkateTrainingData;
  focusTrick: SkateFocusTrick;
  candidates: SkateFocusTrick[];
  busy: boolean;
  onLink: (focusTrickId: string, partnerId: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [partnerId, setPartnerId] = useState("");
  if (candidates.length === 0) return null;
  if (!open) {
    return (
      <button
        className="skate-text-button"
        type="button"
        disabled={busy}
        onClick={() => {
          setPartnerId(suggestedPartner(data, focusTrick, candidates)?.id ?? "");
          setOpen(true);
        }}
      >
        <Link2 size={15} /> Link with…
      </button>
    );
  }
  return (
    <div className="skate-link-control">
      <select aria-label={`Link ${focusTrick.name} with`} value={partnerId} onChange={(event) => setPartnerId(event.target.value)}>
        <option value="">Choose the other side</option>
        {candidates.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>{describeVariants(data, candidate)}</option>
        ))}
      </select>
      <button
        className="skate-button skate-button-secondary"
        type="button"
        disabled={busy || !partnerId}
        onClick={() => void onLink(focusTrick.id, partnerId).then(() => setOpen(false))}
      >
        Link
      </button>
      <button className="skate-text-button" type="button" onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}

/** The focus list in rotation order, with link/unlink for pairing two trick/stances into one slot. */
export function FocusOverview({
  data,
  busy,
  onLink,
  onUnlink,
}: {
  data: SkateTrainingData;
  busy: boolean;
  onLink: (focusTrickId: string, partnerId: string) => Promise<void>;
  onUnlink: (focusTrick: SkateFocusTrick) => Promise<void>;
}) {
  const ordered = [...data.focusTricks].sort((first, second) => first.position - second.position || first.id.localeCompare(second.id));
  const upNext = new Set(buildRotationPlan(data).focusTricks.map((focusTrick) => focusTrick.id));
  const unlinked = ordered.filter((focusTrick) => focusTrick.variants.length === 1);

  return (
    <section className="skate-card">
      <div className="skate-section-heading">
        <div><p className="skate-eyebrow">IN FOCUS · ROTATION ORDER</p><h2>{ordered.length} focus trick{ordered.length === 1 ? "" : "s"}</h2></div>
      </div>
      <p className="skate-helper-text">
        Tap a stance below to add or remove a focus trick; new ones join the end of the rotation.
        Link two sides (e.g. BS + FS) to share one slot and alternate sets.
      </p>
      {ordered.length ? (
        <ol className="skate-focus-list">
          {ordered.map((focusTrick, index) => (
            <li key={focusTrick.id} className={upNext.has(focusTrick.id) ? "is-next" : ""}>
              <span className="skate-focus-index">{index + 1}</span>
              <div>
                <strong>{focusTrick.name}</strong>
                <small>{focusTrickFamily(data, focusTrick)} · {describeVariants(data, focusTrick)}</small>
                {focusTrick.variants.length === 1 ? (
                  <LinkControl
                    data={data}
                    focusTrick={focusTrick}
                    candidates={unlinked.filter((candidate) => candidate.id !== focusTrick.id)}
                    busy={busy}
                    onLink={onLink}
                  />
                ) : (
                  <button className="skate-text-button" type="button" disabled={busy} onClick={() => void onUnlink(focusTrick)}>
                    <Unlink2 size={15} /> Unlink
                  </button>
                )}
              </div>
              {upNext.has(focusTrick.id) ? <span className="skate-status-chip is-active">Next</span> : null}
            </li>
          ))}
        </ol>
      ) : <p className="skate-helper-text">Nothing in focus yet.</p>}
    </section>
  );
}
