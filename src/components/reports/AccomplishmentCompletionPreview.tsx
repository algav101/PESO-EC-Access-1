"use client";

import type { PreviewBarangayDoc } from "./AccomplishmentExcelPreviewEditor";

interface Props {
  barangay: string;
  doc: PreviewBarangayDoc;
  onChangeDoc: (updater: (previous: PreviewBarangayDoc) => PreviewBarangayDoc) => void;
  onReset: () => void;
  onApplyHeaderToAll: () => void;
}

export function AccomplishmentCompletionPreview({ barangay, doc, onChangeDoc, onReset, onApplyHeaderToAll }: Props) {
  const field = (key: keyof Omit<PreviewBarangayDoc, "days">, label: string) => (
    <label className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-1 sm:gap-3 items-center text-xs">
      <span className="font-bold text-slate-700">{label}</span>
      <input value={doc[key] || ""} onChange={event => onChangeDoc(previous => ({ ...previous, [key]: event.target.value }))}
        className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white text-slate-900" />
    </label>
  );
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-200">
      <div className="max-w-4xl mx-auto bg-white rounded-xl border border-slate-300 shadow-sm p-4 sm:p-8 space-y-5">
        <div className="flex flex-wrap justify-between items-start gap-3">
          <div>
            <h3 className="font-bold text-lg text-slate-900">TUPAD Completion Report</h3>
            <p className="text-xs text-slate-500 mt-1">Barangay {barangay}. Daily accomplishments follow the selected batch&apos;s TUPAD work program.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onApplyHeaderToAll} className="text-xs font-bold rounded border border-slate-300 px-2.5 py-1.5 hover:bg-slate-50">Apply Common Details to All</button>
            <button type="button" onClick={onReset} className="text-xs font-bold rounded border border-slate-300 px-2.5 py-1.5 hover:bg-slate-50">Reset Completion Report</button>
          </div>
        </div>
        <div className="space-y-2">
          {field("doleOffice", "DOLE-Regional Office")}
          {field("projectLocation", "Project Location")}
          {field("beneficiaryCount", "No. of Beneficiaries")}
          {field("periodOfWork", "Period of Work")}
        </div>
        <section>
          <h4 className="font-bold text-sm text-slate-900 mb-2">A. Accomplishment</h4>
          <table className="w-full border-collapse text-xs">
            <thead><tr className="bg-slate-100">
              <th className="w-1/3 border border-slate-300 p-2 text-left">Period of Work</th>
              <th className="border border-slate-300 p-2 text-left">Actual Accomplishment</th>
            </tr></thead>
            <tbody>{doc.days.map((day, index) => (
              <tr key={day.dayNumber}>
                <td className="border border-slate-300 p-2 align-top">
                  <input aria-label={`Day ${day.dayNumber} period of work`} value={day.label}
                    onChange={event => onChangeDoc(previous => ({ ...previous, days: previous.days.map((item, i) => i === index ? { ...item, label: event.target.value } : item) }))}
                    className="w-full rounded border border-slate-200 p-2 text-slate-900" />
                </td>
                <td className="border border-slate-300 p-2 align-top">
                  <textarea aria-label={`Day ${day.dayNumber} actual accomplishment`} value={day.text} rows={Math.max(3, Math.min(10, day.text.split("\n").length + 1))}
                    onChange={event => onChangeDoc(previous => ({ ...previous, days: previous.days.map((item, i) => i === index ? { ...item, text: event.target.value } : item) }))}
                    className="w-full rounded border border-slate-200 p-2 text-slate-900 leading-relaxed resize-y" />
                </td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        <div className="space-y-2">
          {field("issuedLine", "Issued Date")}
          {field("signatoryName", "Signatory Name")}
          {field("signatoryTitle", "Signatory Title")}
        </div>
        <p className="text-xs text-slate-500">The Excel download includes this completion sheet and a separate landscape photo documentation sheet for each selected barangay.</p>
      </div>
    </div>
  );
}
