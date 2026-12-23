"use client";

import { useEffect, useState } from "react";
import { Camera, MapPin, X } from "lucide-react";
import { blocked } from "@/lib/reject";
import { blobToDataUrl, compressEvidencePhoto } from "@/lib/photo";
import {
  cleanDetails, fieldProblem, relationships, STAFF_PURPOSE, staffDetailsDone, staffSteps, stepDone, stepProblem, type StaffStep,
} from "@/lib/staff-details";
import type { Place, StaffDetails } from "@/lib/types";
import { SuggestInput } from "./combobox";
import { LocationPicker, MapPreview } from "./places";
import { buzz, errorText, PhotoPicker, Sheet, useProof } from "./ui";

/** Shows a saved ID photo, which needs the signed-in account to load. */
export function useShownPhoto(url: string | undefined) {
  const load = useProof();
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (!url) return setSrc(undefined);
    if (url.startsWith("data:")) return setSrc(url);
    let alive = true;
    let made = "";
    void load(url).then((shown) => {
      if (shown.startsWith("blob:")) made = shown;
      if (alive) setSrc(shown);
    }).catch(() => alive && setSrc(undefined));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url, load]);
  return src;
}

function IdPhoto({ label, hint, required, value, onChange }: {
  label: string;
  hint: string;
  required: boolean;
  value?: string;
  onChange: (url: string | undefined) => void;
}) {
  const src = useShownPhoto(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = label.replace(/\s+/g, "-").toLowerCase();
  return (
    <div className={"proof" + (value ? " has" : "")}>
      <label htmlFor={id} className="proof-slot" aria-busy={busy} aria-label={(value ? "Change " : "Add ") + label}>
        {src ? <img src={src} alt="" /> : <Camera size={20} strokeWidth={1.7} />}
      </label>
      <span className="grow stack">
        <span className="strong">
          {label}
          {!required && <span className="label"> · Optional</span>}
        </span>
        <span className="label" role="status">
          {error || (busy ? "Preparing photo…" : value ? "Tap the photo to change it." : hint)}
        </span>
      </span>
      {value && (
        <button type="button" className="round flat" aria-label={"Remove " + label} disabled={busy} onClick={() => onChange(undefined)}>
          <X size={16} />
        </button>
      )}
      <input
        id={id}
        type="file"
        accept="image/*"
        hidden
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          try {
            onChange(await blobToDataUrl(await compressEvidencePhoto(file)));
            buzz.success();
          } catch (err) {
            setError(errorText(err));
            buzz.error();
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

/**
 * Staff records in three short steps: personal information, an emergency contact and an ID.
 * One step shows at a time, so a new teammate never faces the whole form at once.
 */
export function StaffDetailsSheet({
  name: savedName,
  details: saved,
  self,
  canChangeName = true,
  timeZone,
  onSave,
  onClose,
}: {
  timeZone: string;
  name: string;
  details?: StaffDetails;
  /** Filling in your own details, rather than an owner editing someone's. */
  self: boolean;
  canChangeName?: boolean;
  onSave: (input: { details: StaffDetails; name?: string }) => Promise<boolean>;
  onClose: () => void;
}) {
  const [details, setDetails] = useState<StaffDetails>(saved ?? {});
  const [name, setName] = useState(savedName);
  // Start where they left off.
  const [step, setStep] = useState<StaffStep>(() => staffSteps.find((s) => !stepDone(s.id, saved))?.id ?? "personal");
  const [touched, setTouched] = useState<Set<keyof StaffDetails>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locating, setLocating] = useState(false);
  const index = staffSteps.findIndex((s) => s.id === step);
  const last = index === staffSteps.length - 1;
  const set = (field: keyof StaffDetails) => (value: string | Place | undefined) => setDetails((d) => ({ ...d, [field]: value }));
  const touch = (field: keyof StaffDetails) => () => setTouched((t) => new Set(t).add(field));
  const problem = (field: keyof StaffDetails) => (touched.has(field) ? fieldProblem(field, details[field]) : "");
  const reason = (!name.trim() && step === "personal" ? "Add your name." : "") || stepProblem(step, details);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const done = await onSave({ details: cleanDetails(details), ...(name.trim() !== savedName ? { name: name.trim() } : {}) });
      if (done) onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function text(field: keyof StaffDetails, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) {
    const issue = problem(field);
    return (
      <label className="field">
        <span>{label}</span>
        <input
          className="input"
          value={(details[field] as string | undefined) ?? ""}
          onChange={(e) => set(field)(e.target.value)}
          onBlur={touch(field)}
          aria-invalid={Boolean(issue) || undefined}
          {...props}
        />
        {issue && <span className="label alert" role="alert">{issue}</span>}
      </label>
    );
  }

  return (
    <Sheet
      title="Staff details"
      onClose={onClose}
      busy={busy}
      help={
        <>
          <p>{STAFF_PURPOSE}</p>
          <p>Only {self ? "you" : "this person"} and the business owners can see these details and ID photos.</p>
        </>
      }
      footer={
        <>
          <button
            type="button"
            className="btn block"
            disabled={busy}
            {...blocked(reason)}
            onClick={() => {
              if (last) void save();
              else setStep(staffSteps[index + 1].id);
            }}
          >
            {busy ? "Saving…" : last ? "Save details" : "Next"}
          </button>
          {index > 0 && (
            <button type="button" className="btn ghost block" disabled={busy} onClick={() => setStep(staffSteps[index - 1].id)}>
              Back
            </button>
          )}
        </>
      }
    >
      <div className="steps" role="list" aria-label="Steps">
        {staffSteps.map((s, i) => (
          <span key={s.id} role="listitem" className={i <= index ? "done" : undefined} aria-current={s.id === step ? "step" : undefined}>
            <em>{s.title.split(" ")[0]}</em>
          </span>
        ))}
      </div>
      <h3 className="step-title">
        <span className="sr-only">Step {index + 1} of {staffSteps.length}: </span>
        {staffSteps[index].title}
      </h3>

      {step === "personal" && (
        <div className="card card-pad stack gap-14">
          <label className="field">
            <span>Full name</span>
            <input
              className="input"
              maxLength={80}
              autoComplete={self ? "name" : "off"}
              value={name}
              readOnly={!canChangeName}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {text("birthday", "Birthday", { type: "date", max: new Date().toISOString().slice(0, 10), autoComplete: self ? "bday" : "off" })}
          {text("email", "Email address", { type: "email", inputMode: "email", maxLength: 200, autoComplete: self ? "email" : "off", placeholder: "bea@email.com" })}
          {text("phone", "Contact number", { type: "tel", inputMode: "tel", maxLength: 30, autoComplete: self ? "tel" : "off", placeholder: "0917 123 4567" })}
          <div className="field">
            <span>Address</span>
            <div className="place-card card-flat">
              {details.address?.lat !== undefined && details.address.lon !== undefined && (
                <MapPreview lat={details.address.lat} lon={details.address.lon} height={112} />
              )}
              <div className="row gap-6">
                <button type="button" className="input place-button" aria-haspopup="dialog" onClick={() => setLocating(true)}>
                  <MapPin size={18} strokeWidth={1.8} />
                  <span className={"grow ellipsis" + (details.address ? "" : " g")}>
                    {details.address ? details.address.name : "Search your street or barangay"}
                  </span>
                </button>
                {details.address && (
                  <button type="button" className="round flat" aria-label="Clear address" onClick={() => set("address")(undefined)}>
                    <X size={16} />
                  </button>
                )}
              </div>
            </div>
            {details.address?.address && <p className="label">{details.address.address}</p>}
          </div>
        </div>
      )}

      {step === "emergency" && (
        <div className="card card-pad stack gap-14">
          {text("emergencyName", "Contact person", { maxLength: 120, autoComplete: "off", placeholder: "e.g. Maria Santos" })}
          <div className="field">
            <span className="field-label">Relationship</span>
            <SuggestInput
              label="Relationship"
              value={details.emergencyRelationship ?? ""}
              maxLength={60}
              newText={false}
              placeholder="e.g. Parent"
              suggestions={relationships.map((r) => ({ key: r, name: r }))}
              onChange={(v) => set("emergencyRelationship")(v)}
            />
          </div>
          {text("emergencyPhone", "Contact number", { type: "tel", inputMode: "tel", maxLength: 30, autoComplete: "off", placeholder: "0917 123 4567" })}
        </div>
      )}

      {step === "requirements" && (
        <div className="card card-pad proofs">
          <IdPhoto
            label="Valid ID"
            hint="Any government-issued ID."
            required
            value={details.validId}
            onChange={set("validId")}
          />
          <IdPhoto
            label="Health ID"
            hint={`Recommended for events that ask for health documents.`}
            required={false}
            value={details.healthId}
            onChange={set("healthId")}
          />
        </div>
      )}

      {error && <p className="alert" role="alert">{error}</p>}
      {locating && (
        <LocationPicker
          recent={[]}
          purpose="Your address"
          timeZone={timeZone}
          onClose={() => setLocating(false)}
          onPick={(place) => {
            set("address")(place);
            setLocating(false);
          }}
        />
      )}
    </Sheet>
  );
}

const ASK_AGAIN = 3 * 24 * 60 * 60 * 1000;

/** Where a teammate is in the steps after joining. */
type JoinStep = "details" | "photo" | null;

/**
 * After someone joins a team, by the open team link or their own invite: their staff details,
 * then a profile photo. Anything already filled in is skipped. "Later" on the details waits a
 * few days before asking again; skipping the photo is for good, since it can be added on the profile.
 */
export function JoinSteps({ userId, businessId, timeZone, name, details, photo, onSave, onSaved }: {
  userId: string;
  businessId: string;
  timeZone: string;
  name: string;
  details?: StaffDetails;
  photo?: string;
  onSave: (input: { details?: StaffDetails; name?: string; photo?: string | null }) => Promise<void>;
  onSaved: (text: string) => void;
}) {
  const laterKey = `pos:staff-details-later:${userId}:${businessId}`;
  // One profile per account, so the photo is asked once, not once per team.
  const photoKey = `pos:profile-photo-skipped:${userId}`;
  const [step, setStep] = useState<JoinStep>(null);
  const photoStep = (): JoinStep => (photo || localStorage.getItem(photoKey) ? null : "photo");
  useEffect(() => {
    const later = Number(localStorage.getItem(laterKey) ?? 0);
    setStep(!staffDetailsDone(details) && Date.now() - later > ASK_AGAIN ? "details" : photoStep());
    // Decided once when the steps start; saving moves on explicitly.
  }, [laterKey]);

  if (step === "details") return (
    <StaffDetailsSheet
      self
      timeZone={timeZone}
      name={name}
      details={details}
      onClose={() => {
        localStorage.setItem(laterKey, String(Date.now()));
        setStep(photoStep());
      }}
      onSave={async (input) => {
        await onSave(input);
        localStorage.removeItem(laterKey);
        onSaved("Staff details saved");
        setStep(photoStep());
        return false;
      }}
    />
  );
  if (step === "photo") return (
    <ProfilePhotoStep
      photo={photo}
      // The photo showing in the sheet is the confirmation; no toast over it.
      onChange={(next) => onSave({ photo: next ?? null })}
      onDone={(skipped) => {
        if (skipped) localStorage.setItem(photoKey, String(Date.now()));
        setStep(null);
      }}
    />
  );
  return null;
}

/** The last step after joining: a profile photo, so teammates know who's on the shift. Optional. */
function ProfilePhotoStep({ photo, onChange, onDone }: {
  photo?: string;
  onChange: (photo: string | undefined) => Promise<void>;
  onDone: (skipped: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title="Profile photo"
      busy={busy}
      onClose={() => onDone(!photo)}
      help={<p>Your teammates see it on shifts, the team list and the leaderboard. You can change it any time on your profile.</p>}
      footer={
        photo ? (
          <button type="button" className="btn block" disabled={busy} onClick={() => onDone(false)}>Done</button>
        ) : (
          <button type="button" className="btn ghost block" disabled={busy} onClick={() => onDone(true)}>Skip for now</button>
        )
      }
    >
      <div className="card card-pad">
        <PhotoPicker face value={photo} label="profile photo" onBusyChange={setBusy} onChange={onChange} />
      </div>
    </Sheet>
  );
}
