"use client";

import { useProgramSelection, resolveProgramSelection } from "@/lib/use-program-selection";

import { ScanRequestError, readScanResponse, type DetectedQrIdentity } from "@/lib/program-qr-slot";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Banknote,
  QrCode,
  CheckCircle2,
  AlertCircle,
  Camera,
  ShieldAlert,
  ShieldCheck,
  RefreshCw,
  Clock,
  User,
} from "lucide-react";
import { DetectedQrPanel } from "@/components/scanner/DetectedQrPanel";
import { ScanProgramLabel } from "@/components/scanner/ScanProgramLabel";
import { QrScannerModal } from "@/components/scanner/QrScannerModal";
import { FieldQrPassGeneratorModal } from "@/components/field/FieldQrPassGeneratorCard";
import { useAuth } from "@/context/AuthContext";
import { filterVisibleProgramsForUser } from "@/lib/permissions";
import { useOffline } from "@/context/OfflineContext";
import { offlineDb, queueOfflineTransaction, findBeneficiaryOffline, getOfflineQrIdentity, extractCleanQrToken } from "@/lib/dexie";
import { format } from "date-fns";

export default function PayoutScannerPage() {
  const { user, can } = useAuth();
  const { isOnline } = useOffline();
  const [programs, setPrograms] = useState<any[]>([]);
  const [selectedProgramId, setSelectedProgramId, programRef] = useProgramSelection();
  const visiblePrograms = useMemo(
    () => filterVisibleProgramsForUser(programs, user),
    [programs, user]
  );
  useEffect(() => {
    if (selectedProgramId && visiblePrograms.length > 0 && !visiblePrograms.some((p) => p.id === selectedProgramId)) {
      setSelectedProgramId(resolveProgramSelection(visiblePrograms));
    }
  }, [visiblePrograms, selectedProgramId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [detectedIdentity, setDetectedIdentity] = useState<DetectedQrIdentity | null>(null);
  useEffect(() => { setDetectedIdentity(null); }, [selectedProgramId]);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [qrGeneratorOpen, setQrGeneratorOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scannedBeneficiary, setScannedBeneficiary] = useState<any | null>(null);
  const [payoutStatus, setPayoutStatus] = useState<"PAID" | "PRESENT_NOT_PAID" | "ABSENT">("PAID");
  const [remarks, setRemarks] = useState("");
  const [payoutResult, setPayoutResult] = useState<any | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let list: any[] = [];
      try {
        if (navigator.onLine) {
          const response = await fetch("/api/v1/programs");
          if (response.ok) list = (await response.json()).programs || [];
        }
      } catch {}
      if (!list.length) list = await offlineDb.cachedPrograms.toArray();
      list = filterVisibleProgramsForUser(list, user);
      if (!cancelled) { setPrograms(list); setSelectedProgramId(resolveProgramSelection(list)); }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setLoading(false); setScannedBeneficiary(null); setPayoutResult(null); setError(null); setRemarks(""); setScannerOpen(false);
  }, [selectedProgramId]);

  const handleScan = async (token: string) => {
    setScannedBeneficiary(null);
    setScannerOpen(false);
    setLoading(true);
    setError(null);
    setDetectedIdentity(null);
    setPayoutResult(null);

    try {
      if (isOnline) {
        try {
          // Look up beneficiary details and validate sequence + anti-double payout checks
          const res = await fetch("/api/v1/payout/scan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ qrToken: token, programId: selectedProgramId, autoDetect: true, isLookupOnly: true }),
          });

          if (programRef.current !== selectedProgramId) return;
          const data = await readScanResponse(res, "Scan rejected for the selected program.");

          if (programRef.current !== selectedProgramId) return;
          setDetectedIdentity(data.detected || null);
          setScannedBeneficiary({
            ...data.data,
            qrToken: token,
          });
          return;
        } catch (onlineErr: any) {
          if (programRef.current !== selectedProgramId) return;
          if (onlineErr instanceof ScanRequestError) throw onlineErr;
          if (
            onlineErr.message &&
            (onlineErr.message.includes("ALREADY") ||
              onlineErr.message.includes("CANNOT") ||
              onlineErr.message.includes("SEQUENCE"))
          ) {
            throw onlineErr;
          }
          console.warn("Online payout scan failed, switching to local offline engine:", onlineErr);
        }
      }

      if (programRef.current !== selectedProgramId) return;

      // Offline lookup with universal token resolution
      const bene = await findBeneficiaryOffline(token, selectedProgramId, { autoDetect: true });
      if (programRef.current !== selectedProgramId) return;
      if (!bene) throw new Error(`QR Token or Beneficiary "${token}" not found in offline database cache.`);
      setDetectedIdentity(await getOfflineQrIdentity(bene, token));

      if (bene.originalBeneficiary !== false && (!bene.stubDistributed || bene.orientationStatus !== "PRESENT")) throw new ScanRequestError("SEQUENCE BLOCKED: Complete stub distribution and orientation in the detected program first.");
      if (bene.payoutStatus === "PAID") throw new Error("ALREADY PAID: Payout was already recorded in this program.");

      setScannedBeneficiary({
        programBeneficiaryId: bene.id,
        designatedNumber: bene.designatedNumber,
        fullName: bene.fullName,
        barangay: bene.barangay,
        tableNumber: bene.tableNumber || "Table 1",
        qrToken: token,
        programId: bene.programId,
      });
    } catch (err: any) {
      if (programRef.current === selectedProgramId) {
        if (err.detected) setDetectedIdentity(err.detected);
        setError(err.message);
      }
    } finally {
      if (programRef.current === selectedProgramId) setLoading(false);
    }
  };

  const handleConfirmPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannedBeneficiary) return;

    setLoading(true);
    setError(null);

    try {
      if (isOnline) {
        const res = await fetch("/api/v1/payout/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            qrToken: scannedBeneficiary.qrToken,
            programId: scannedBeneficiary.programId,
            programBeneficiaryId: scannedBeneficiary.programBeneficiaryId,
            autoDetect: false,
            status: payoutStatus,
            remarks,
            payoutDate: format(new Date(), "yyyy-MM-dd"),
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Payout processing failed");

        setPayoutResult({
          message: data.message,
          data: data.data,
          isOffline: false,
        });
      } else {
        // Offline Payout Queue
        await queueOfflineTransaction("PAYOUT", "CREATE", {
          qrToken: scannedBeneficiary.qrToken,
          programId: scannedBeneficiary.programId,
          programBeneficiaryId: scannedBeneficiary.programBeneficiaryId,
          status: payoutStatus,
          payoutDate: format(new Date(), "yyyy-MM-dd"),
          remarks,
        });
        if (payoutStatus === "PAID") await offlineDb.cachedBeneficiaries.update(scannedBeneficiary.programBeneficiaryId, { payoutStatus: "PAID" });

        setPayoutResult({
          message: `Payout (${payoutStatus}) Recorded & Saved Offline (Queued for Sync)`,
          data: scannedBeneficiary,
          isOffline: true,
        });
      }

      setScannedBeneficiary(null);
      setRemarks("");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (user && !can("payout.scan")) {
    return (
      <div className="max-w-md mx-auto my-12 gov-card p-6 text-center space-y-4 border-t-4 border-t-amber-500 shadow-xl bg-white">
        <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
          <Banknote className="w-8 h-8" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-black text-slate-900">Access Restricted</h2>
          <p className="text-xs text-slate-500">
            Ang iyong user role ({(user.role || "").replace(/_/g, " ")}) ay para lamang sa <strong>Daily Accomplishment Photo</strong> at <strong>DTR Attendance Scanning</strong>. Ang Payout Verification ay para sa authorized Disbursing Officers at Admins lamang.
          </p>
        </div>
        <div className="pt-2 flex flex-col gap-2">
          <Link
            href="/field/attendance"
            className="w-full py-2.5 bg-gov-blue hover:bg-gov-light text-white font-bold text-xs rounded-xl shadow transition"
          >
            Pumunta sa Daily Attendance (DTR) Scanner
          </Link>
          <Link
            href="/field/photos"
            className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition"
          >
            Pumunta sa Accomplishment Photos
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto space-y-6">
      {/* Header */}
      <div className="text-center space-y-2">
        <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight flex items-center justify-center space-x-2">
          <Banknote className="w-6 h-6 text-gov-blue" />
          <span>Payout Verification Scanner</span>
        </h1>
        <p className="text-xs text-slate-500">
          Verify wages payout &amp; trigger automatic 365-day program restriction lockout
        </p>

        {/* Quick QR Generator Trigger Button */}
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => setQrGeneratorOpen(true)}
            className="px-3.5 py-1.5 bg-gradient-to-r from-gov-gold/20 to-amber-100 hover:from-gov-gold/30 hover:to-amber-200 text-gov-dark border border-gov-gold/50 rounded-xl text-xs font-black transition flex items-center space-x-1.5 shadow-xs"
            title="Generate and screenshot official QR code of any beneficiary"
          >
            <QrCode className="w-3.5 h-3.5 text-amber-700" />
            <span>Generate / Screenshot Beneficiary QR</span>
          </button>
        </div>
      </div>

      {/* Main Scan Trigger */}
      <div className="gov-card p-4 space-y-2">
        <label htmlFor="payout-program" className="block text-xs font-bold">TUPAD Program</label>
        <select id="payout-program" className="gov-input w-full" value={selectedProgramId} disabled={loading} onChange={(e) => setSelectedProgramId(e.target.value)}>
          <option value="">Auto-detect QR program</option>
          {visiblePrograms.map((p) => <option key={p.id} value={p.id}>{p.programCode} — {p.programName}</option>)}
        </select>
        <p className="text-xs text-slate-500">Automatic ang work program detection mula sa registered QR. Sa detected program lamang ise-save ang payout.</p>
      </div>
      {!scannedBeneficiary && !payoutResult && (
        <div className="gov-card p-8 text-center space-y-6 shadow-xl border-t-4 border-t-emerald-600">
          <div className="w-24 h-24 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto border-4 border-emerald-100 shadow-inner">
            <Banknote className="w-12 h-12" />
          </div>

          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-slate-900">Scan QR for Payout</h3>
            <p className="text-xs text-slate-500 max-w-xs mx-auto">
              Scan the beneficiary's QR code to record wage release and automatically initialize the 365-day eligibility lock.
            </p>
          </div>

          <button
            onClick={() => setScannerOpen(true)}
            className="w-full py-3.5 bg-gov-blue hover:bg-gov-light text-white font-extrabold text-sm rounded-xl shadow-lg flex items-center justify-center space-x-2 transition transform active:scale-95"
          >
            <Camera className="w-5 h-5 text-gov-goldLight" />
            <span>SCAN PAYOUT QR</span>
          </button>
        </div>
      )}

      <p className="text-xs text-slate-500">Automatic QR detection: hindi kailangang pumili muna ng work program. Ang scan ay para lamang sa registered program ng QR.</p>
      <DetectedQrPanel identity={detectedIdentity} displayedProgramId={selectedProgramId} />
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-start space-x-3 text-xs text-red-700 shadow">
          <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-red-600" />
          <div className="space-y-1">
            <strong className="block font-bold">Payout Error</strong>
            <span>{error}</span>
          </div>
        </div>
      )}

      {/* Payout Confirmation Modal */}
      {scannedBeneficiary && (
        <form onSubmit={handleConfirmPayout} className="gov-card p-6 space-y-5 shadow-xl border-t-4 border-t-emerald-600">
          <div className="text-center space-y-1 pb-3 border-b border-slate-100">
            <span className="text-[10px] font-bold font-mono text-gov-blue uppercase bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
              Designated #{scannedBeneficiary.designatedNumber} • {scannedBeneficiary.tableNumber || "Table 1"}
            </span>
            <h2 className="text-lg font-black text-slate-900">{scannedBeneficiary.fullName}</h2>
            <ScanProgramLabel program={programs.find((p) => p.id === (scannedBeneficiary.programId || selectedProgramId)) || detectedIdentity || undefined} />
            <p className="text-xs text-slate-500">Barangay {scannedBeneficiary.barangay}, Dingalan</p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Select Payout Status *
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPayoutStatus("PAID")}
                className={`py-2 px-1 text-xs font-bold rounded-lg border transition ${
                  payoutStatus === "PAID"
                    ? "bg-emerald-700 text-white border-emerald-800 shadow"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                PAID
              </button>
              <button
                type="button"
                onClick={() => setPayoutStatus("PRESENT_NOT_PAID")}
                className={`py-2 px-1 text-xs font-bold rounded-lg border transition ${
                  payoutStatus === "PRESENT_NOT_PAID"
                    ? "bg-amber-600 text-white border-amber-700 shadow"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                Not Paid
              </button>
              <button
                type="button"
                onClick={() => setPayoutStatus("ABSENT")}
                className={`py-2 px-1 text-xs font-bold rounded-lg border transition ${
                  payoutStatus === "ABSENT"
                    ? "bg-rose-700 text-white border-rose-800 shadow"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                ABSENT
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Remarks (Optional)</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. Claimed with Valid Postal ID"
              className="w-full px-3 py-2 text-xs border rounded-lg"
            />
          </div>

          {payoutStatus === "PAID" && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center space-x-2">
              <ShieldAlert className="w-4 h-4 flex-shrink-0" />
              <span>Selecting PAID will automatically lock this beneficiary for 365 days.</span>
            </div>
          )}

          <div className="flex space-x-2">
            <button
              type="button"
              onClick={() => setScannedBeneficiary(null)}
              className="flex-1 py-2.5 text-xs font-bold text-slate-600 border rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-lg shadow transition disabled:opacity-50"
            >
              {loading ? "Recording Payout..." : "Confirm Payout"}
            </button>
          </div>
        </form>
      )}

      {/* Payout Success Feedback */}
      {payoutResult && (
        <div className="gov-card p-6 text-center space-y-4 shadow-xl border-t-4 border-t-emerald-600">
          <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-10 h-10" />
          </div>

          <div className="space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
              {payoutResult.isOffline ? "OFFLINE — SAVED LOCALLY" : "✓ PAYOUT TRANSACTION RECORDED"}
            </span>
            <h2 className="text-base font-black text-slate-900">
              {payoutResult.data.fullName} (#{payoutResult.data.designatedNumber})
            </h2>
            <ScanProgramLabel program={programs.find((p) => p.id === (payoutResult.data.programId || selectedProgramId)) || detectedIdentity || undefined} />
            <p className="text-xs text-slate-500">{payoutResult.message}</p>
          </div>

          <button
            onClick={() => {
              setPayoutResult(null);
              setScannerOpen(true);
            }}
            className="w-full py-3 bg-gov-blue hover:bg-gov-light text-white font-bold text-xs rounded-xl shadow transition"
          >
            Scan Next Payout
          </button>
        </div>
      )}

      {/* Scanner Modal */}
      <QrScannerModal
        isOpen={scannerOpen}
        onScan={handleScan}
        onClose={() => setScannerOpen(false)}
        title="Payout QR Scanner"
        subtitle="Align beneficiary QR code inside viewfinder"
      />

      {/* Beneficiary QR Pass Generator & Screenshot Modal */}
      <FieldQrPassGeneratorModal
        programId={selectedProgramId}
        isOpen={qrGeneratorOpen}
        onClose={() => setQrGeneratorOpen(false)}
      />
    </div>
  );
}
