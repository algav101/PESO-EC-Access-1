"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarCheck, Loader2, RotateCcw, X } from "lucide-react";
import { ATTENDANCE_SLOT_LABELS } from "@/lib/utils";
import { WHOLE_DAY_RANGES } from "@/lib/masterlist-attendance-time";

type Day = { id: string; dayNumber: number; workDate: string; status: string };
type Slot = keyof typeof WHOLE_DAY_RANGES;
type Row = {
  programBeneficiaryId: string; designatedNumber: string; fullName: string;
  status: "RECORDED" | "COMPLETE" | "SKIPPED"; reason: string;
  attendanceTimes: Partial<Record<Slot, string>>;
};
type DayResult = { day: Day; rows: Row[] };
const timeFormat = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit", second: "2-digit" });

export function BulkAttendanceModal({ programId, programName, selectedIds, onClose, onRecorded, onRestoreSelection }: {
  programId: string; programName: string; selectedIds: string[];
  onClose: () => void; onRecorded: (completedIds: string[]) => void;
  onRestoreSelection?: () => void;
}) {
  const [days, setDays] = useState<Day[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<DayResult[]>([]);
  const [details, setDetails] = useState("");
  const [remarks, setRemarks] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    async function loadSchedule() {
      try {
        const response = await fetch(`/api/v1/programs/${programId}`, { cache: "no-store", signal: abort.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load attendance days.");
        if (data.program.status !== "ACTIVE") throw new Error("Attendance requires an active program.");
        const available = (data.program.workDays as Day[]).filter(day => day.dayNumber >= 1 && day.dayNumber <= 10 && day.status !== "CANCELLED").sort((a, b) => a.dayNumber - b.dayNumber);
        if (!available.length) throw new Error("No scheduled work days are available through Day 10.");
        setDays(available);
      } catch (err) {
        if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Could not load attendance days.");
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }
    void loadSchedule();
    return () => abort.abort();
  }, [programId]);

  const finished = days.length > 0 && results.length === days.length;
  const submit = async () => {
    if (saving || !days.length || finished) return;
    const signal = controller.current?.signal;
    const processed = [...results];
    setError("");
    setSaving(true);
    try {
      for (const day of days.slice(processed.length)) {
        const response = await fetch(`/api/v1/programs/${programId}/attendance/bulk`, {
          method: "POST", signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ programBeneficiaryIds: selectedIds, workDayId: day.id, targetDate: day.workDate, shiftMode: "AUTO_DAY", remarks: remarks.trim() || undefined }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Attendance could not be saved.");
        processed.push({ day, rows: data.results });
        setResults([...processed]);
      }
      const skipped = new Set(processed.flatMap(({ rows }) => rows.filter(row => row.status === "SKIPPED").map(row => row.programBeneficiaryId)));
      onRecorded(selectedIds.filter(id => !skipped.has(id)));
    } catch (err) {
      if (signal?.aborted) return;
      setError(`Day ${days[processed.length]?.dayNumber}: ${err instanceof Error ? err.message : "Could not save attendance."}`);
      if (processed.length) onRecorded([]);
    } finally {
      if (!signal?.aborted) {
        setSaving(false);
        window.dispatchEvent(new CustomEvent("tupad-attendance-updated"));
        window.dispatchEvent(new CustomEvent("tupad-offline-synced"));
      }
    }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/60 p-3 sm:p-5 flex items-center justify-center">
      <section role="dialog" aria-modal="true" aria-labelledby="bulk-attendance-title" className="bg-white rounded-2xl w-full max-w-lg max-h-[90dvh] overflow-y-auto shadow-2xl border-t-4 border-gov-blue p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="bulk-attendance-title" className="font-black text-slate-900 flex items-center gap-2"><CalendarCheck className="w-5 h-5 text-gov-blue" />Automatic Attendance · Day 1–10</h2>
            <p className="text-xs text-slate-600 mt-1">{programName} · {selectedIds.length} selected</p>
          </div>
          <button type="button" aria-label="Close attendance" disabled={saving} onClick={onClose} className="p-1 rounded hover:bg-slate-100 disabled:opacity-40"><X className="w-5 h-5" /></button>
        </div>
        {error && <p role="alert" className="p-3 bg-red-50 rounded-lg text-xs text-red-800">{error}</p>}
        {loading && <p className="text-xs">Loading work schedule…</p>}
        {days.length > 0 && !finished && <>
          <p className="text-sm">Fill missing punches for {selectedIds.length} selected beneficiaries on {days.length} scheduled work days (Day {days.map(day => day.dayNumber).join(", ")}).</p>
          <div className="p-3 rounded-lg bg-blue-50 text-gov-blue text-xs">
            <p className="font-bold">Random IN and OUT times · Philippine time</p>
            <ul className="mt-1">{(Object.keys(WHOLE_DAY_RANGES) as Slot[]).map(slot => <li key={slot}>{ATTENDANCE_SLOT_LABELS[slot]} · {WHOLE_DAY_RANGES[slot].label}</li>)}</ul>
          </div>
          <label className="block text-xs font-bold">Remarks (optional)
            <input value={remarks} onChange={event => setRemarks(event.target.value)} maxLength={1000} disabled={saving || results.length > 0} className="w-full mt-1 border rounded-lg px-3 py-2 font-normal" />
          </label>
        </>}
        {(results.length > 0 || saving) && <div className="space-y-2">
          <p role="status" className="text-sm font-bold">{saving && !finished ? `Recording Day ${days[results.length].dayNumber}…` : `${results.length} of ${days.length} scheduled days processed`}</p>
          {results.map(({ day, rows }) => <div key={day.id} className="border rounded-lg text-xs">
            <button type="button" aria-expanded={details === day.id} onClick={() => setDetails(details === day.id ? "" : day.id)} className="p-2 w-full text-left">
              <strong>Day {day.dayNumber}</strong> · {day.workDate} · {rows.filter(row => row.status === "RECORDED").length} recorded · {rows.filter(row => row.status === "COMPLETE").length} already complete · {rows.filter(row => row.status === "SKIPPED").length} skipped
            </button>
            {details === day.id && <ul className="max-h-48 overflow-y-auto divide-y px-2">{rows.map(row => <li key={row.programBeneficiaryId} className="py-2">
              <strong>#{row.designatedNumber} {row.fullName}</strong>
              {row.status === "RECORDED" ? (Object.keys(row.attendanceTimes) as Slot[]).map(slot => <p key={slot}>{ATTENDANCE_SLOT_LABELS[slot]} · {timeFormat.format(new Date(row.attendanceTimes[slot]!))}</p>) : <p>{row.reason || "Already complete"}</p>}
            </li>)}</ul>}
          </div>)}
        </div>}
        <div className="flex flex-wrap gap-2 justify-end border-t pt-3">
          {finished && onRestoreSelection && <button type="button" onClick={onRestoreSelection} className="flex items-center gap-1 text-xs font-bold text-gov-blue"><RotateCcw className="w-4 h-4" />Previous Selection</button>}
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 text-xs font-bold rounded-lg border">{finished ? "Done" : results.length ? "Close" : "Cancel"}</button>
          {!finished && <button type="button" onClick={submit} disabled={saving || !days.length} className="px-4 py-2 text-xs font-bold rounded-lg bg-gov-blue text-white disabled:opacity-50 flex items-center gap-2">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}{saving ? "Recording…" : results.length ? "Resume attendance" : "Record automatic attendance"}
          </button>}
        </div>
      </section>
    </div>
  );
}
