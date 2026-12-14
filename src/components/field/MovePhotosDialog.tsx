"use client";

import { useEffect, useRef, useState } from "react";
import { normalizeBarangayName } from "@/lib/utils";

interface SelectedPhoto { id: string; programId: string; barangay?: string | null; isOfflineQueue?: boolean }
interface Program { id: string; programCode: string; programName: string }
interface Activity { id: string; dayNumber: number; specificActivities: string; area: string }
interface WorkPlan { barangay: string; items: Activity[] }

interface Props {
  photos: SelectedPhoto[];
  programs: Program[];
  online: boolean;
  onClose: () => void;
  onMoved: (count: number, program: Program) => void;
}

export function MovePhotosDialog({ photos, programs, online, onClose, onMoved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [programId, setProgramId] = useState("");
  const [itemId, setItemId] = useState("");
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const barangays = new Set(photos.map(p => p.barangay ? normalizeBarangayName(p.barangay) : ""));
  const barangay = barangays.size === 1 ? [...barangays][0] : "";
  const needsSync = photos.some(p => p.isOfflineQueue);
  const needsActivity = photos.every(p => p.programId === programId);
  const destination = programs.find(p => p.id === programId);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    if (!programId || !barangay || !online || needsSync) return;
    const controller = new AbortController();
    setLoading(true);
    fetch(`/api/v1/programs/${encodeURIComponent(programId)}/work-program?barangay=${encodeURIComponent(barangay)}`, { signal: controller.signal, cache: "no-store" })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data: { workPrograms: WorkPlan[] } = await res.json();
        if (!controller.signal.aborted) setActivities(data.workPrograms.filter(w => normalizeBarangayName(w.barangay) === barangay).flatMap(w => w.items));
      })
      .catch(() => { if (!controller.signal.aborted) setActivityError("Could not load activities. Select the program again to retry."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [programId, barangay, online, needsSync]);

  const canSubmit = online && !needsSync && destination && (!needsActivity || itemId) && !saving;
  async function move() {
    if (!canSubmit || !destination) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/v1/photos/move", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: photos.map(p => p.id), programId, workProgramItemId: itemId || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not move the selected photos.");
      onMoved(data.count, destination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move the selected photos.");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="move-photos-title" onCancel={e => { e.preventDefault(); if (!saving) onClose(); }}
      className="w-[calc(100%-2rem)] max-w-md rounded-2xl p-5 shadow-xl backdrop:bg-slate-950/60">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void move(); }}>
        <h2 id="move-photos-title" className="text-lg font-black text-gov-blue">Move {photos.length} selected {photos.length === 1 ? "photo" : "photos"}</h2>
        <label className="block text-sm font-bold">Destination work program
          <select autoFocus value={programId} disabled={saving} onChange={e => {
            setProgramId(e.target.value); setItemId(""); setActivities([]); setActivityError(""); setError("");
          }} className="mt-1 w-full rounded-lg border p-2 text-sm">
            <option value="">Choose a program</option>
            {programs.map(p => <option key={p.id} value={p.id}>{p.programCode} - {p.programName}</option>)}
          </select>
        </label>
        {programId && barangay && <label className="block text-sm font-bold">Scheduled activity · {barangay}
          <select value={itemId} disabled={saving || loading} onChange={e => { setItemId(e.target.value); setError(""); }} className="mt-1 w-full rounded-lg border p-2 text-sm">
            <option value="">{loading ? "Loading activities…" : needsActivity ? "Choose a different activity" : "Keep each photo’s work day and description"}</option>
            {activities.map(a => <option key={a.id} value={a.id}>Day {a.dayNumber} · {a.specificActivities} · {a.area}</option>)}
          </select>
        </label>}
        {programId && !barangay && <p className="text-xs text-slate-600">Each photo keeps its work day and description. Select photos from one barangay to assign a scheduled activity.</p>}
        {programId && barangay && needsActivity && !loading && !activityError && activities.length === 0 && <p className="text-xs text-slate-600">No scheduled activities for this barangay. Choose another program.</p>}
        {activityError && <p role="status" className="text-xs text-amber-800">{activityError}</p>}
        {(!online || needsSync) && <p role="status" className="text-sm text-amber-800">{needsSync ? "Sync the pending photos before moving this selection." : "Connect to the internet to move photos."}</p>}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border px-3 py-2 text-sm font-bold">Cancel</button>
          <button type="submit" disabled={!canSubmit} className="rounded-lg bg-gov-blue px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Moving…" : "Move photos"}</button>
        </div>
      </form>
    </dialog>
  );
}
