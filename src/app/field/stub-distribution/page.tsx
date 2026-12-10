"use client";

import { useProgramSelection, resolveProgramSelection } from "@/lib/use-program-selection";

import { getCachedMonitoring, includeLocalPending } from "@/lib/offline-monitoring";
import { useMonitorRefresh } from "@/lib/use-monitor-refresh";
import { ScanRequestError, readScanResponse, type DetectedQrIdentity } from "@/lib/program-qr-slot";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  QrCode,
  ShieldCheck,
  Calendar,
  MapPin,
  CheckCircle2,
  AlertCircle,
  Camera,
  RefreshCw,
  KeyRound,
  Users,
  AlertTriangle,
  UserX,
  FileSpreadsheet,
  Download,
  Search,
  Filter,
  BarChart3,
  Check,
  TrendingUp,
  Clock,
  ArrowRight,
} from "lucide-react";
import { DetectedQrPanel } from "@/components/scanner/DetectedQrPanel";
import { ScanProgramLabel } from "@/components/scanner/ScanProgramLabel";
import { QrScannerModal } from "@/components/scanner/QrScannerModal";
import { FieldQrPassGeneratorModal } from "@/components/field/FieldQrPassGeneratorCard";
import {
  StubReplacementWizardModal,
  type StubReplacementTarget,
} from "@/components/field/StubReplacementWizardModal";
import {
  ReplacementApprovalModal,
  type PendingReplacementAssessmentItem,
} from "@/components/field/ReplacementApprovalModal";
import { useAuth } from "@/context/AuthContext";
import { filterVisibleProgramsForUser } from "@/lib/permissions";
import { useOffline } from "@/context/OfflineContext";
import {
  offlineDb,
  queueOfflineTransaction,
  getOfflineQrIdentity,
  findBeneficiaryOffline,
  extractCleanQrToken,
} from "@/lib/dexie";
import { formatDate, normalizeBarangayName } from "@/lib/utils";

export default function StubDistributionPage() {
  return (
    <React.Suspense
      fallback={
        <div className="p-8 text-center text-xs text-slate-400">
          Loading Stub Distribution & Monitoring...
        </div>
      }
    >
      <StubDistributionContent />
    </React.Suspense>
  );
}

function StubDistributionContent() {
  const searchParams = useSearchParams();
  const initialTab =
    searchParams.get("tab") === "monitoring" ? "monitoring" : "scanner";
  const { user, can } = useAuth();
  const { isOnline } = useOffline();

  const [activeTab, setActiveTab] = useState<"scanner" | "monitoring">(
    initialTab
  );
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
  const monitoringRequest = useRef(0);

  // Scanner States
  const [scannerOpen, setScannerOpen] = useState(false);
  const [qrGeneratorOpen, setQrGeneratorOpen] = useState(false);
  const [scannedData, setScannedData] = useState<any | null>(null);
  const [birthdayPin, setBirthdayPin] = useState("");
  const [replacementTarget, setReplacementTarget] =
    useState<StubReplacementTarget | null>(null);
  const [approvalTarget, setApprovalTarget] =
    useState<PendingReplacementAssessmentItem | null>(null);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successResult, setSuccessResult] = useState<any | null>(null);

  // Monitoring States
  const [monitoringData, setMonitoringData] = useState<any | null>(null);
  const [monitoringLoading, setMonitoringLoading] = useState(false);
  const [rosterSearch, setRosterSearch] = useState("");
  const [rosterFilter, setRosterFilter] = useState("ALL");
  const [selectedBarangayFilter, setSelectedBarangayFilter] = useState("ALL");

  useEffect(() => {
    fetchPrograms();
  }, []);

  useEffect(() => {
    if (selectedProgramId) {
      fetchMonitoringData(selectedProgramId);
    }
  }, [selectedProgramId]);

  const fetchPrograms = async () => {
    try {
      if (typeof navigator === "undefined" || navigator.onLine) {
        const res = await fetch("/api/v1/programs");
        if (res.ok) {
          const data = await res.json();
          const progs = filterVisibleProgramsForUser(data.programs || [], user);
          if (progs.length > 0) {
            setPrograms(progs);
            if (!selectedProgramId) {
              setSelectedProgramId(resolveProgramSelection(progs));
            }
            return;
          }
        }
      }
    } catch (e) {
      console.warn(
        "Failed to load online programs, falling back to offline storage:",
        e
      );
    }

    // Offline fallback from IndexedDB
    try {
      const cachedProgs = filterVisibleProgramsForUser(await offlineDb.cachedPrograms.toArray(), user);
      if (cachedProgs.length > 0) {
        setPrograms(cachedProgs);
        if (!selectedProgramId) {
          setSelectedProgramId(resolveProgramSelection(cachedProgs));
        }
      }
    } catch (err) {
      console.error("Failed to load offline programs:", err);
    }
  };

  const fetchMonitoringData = async (progId: string, silent = false) => {
    const request = ++monitoringRequest.current;
    if (!silent) setMonitoringLoading(true);
    try {
      if (typeof navigator === "undefined" || navigator.onLine) {
        const res = await fetch(
          `/api/v1/stub-distribution/monitoring?programId=${progId}`
        );
        if (res.ok) {
          const data = await res.json();
          if (programRef.current !== progId || request !== monitoringRequest.current) return;
          const snapshot = await includeLocalPending(data, progId);
          if (programRef.current !== progId || request !== monitoringRequest.current) return;
          setMonitoringData(snapshot);
          return;
        }
      }
    } catch (e) {
      console.warn(
        "Online stub monitoring fetch failed, falling back to offline storage:",
        e
      );
    } finally {
      if (!silent && programRef.current === progId && request === monitoringRequest.current) setMonitoringLoading(false);
    }

    // Offline stub monitoring fallback
    try {
      const snapshot = await getCachedMonitoring(progId, "stub");
      if (programRef.current !== progId || request !== monitoringRequest.current) return;
      setMonitoringData(snapshot);
    } catch (err) {
      console.error("Failed to build offline stub monitoring:", err);
    }
  };

  useMonitorRefresh(() => fetchMonitoringData(selectedProgramId, true), Boolean(selectedProgramId));

  // 1. Scan Handler
  useEffect(() => {
    setLoading(false);
    setScannedData(null);
    setSuccessResult(null);
    setError(null);
    setBirthdayPin("");
    setMonitoringData(null);
    setScannerOpen(false);
    setReplacementTarget(null);
  }, [selectedProgramId]);

  const handleScan = async (token: string) => {
    setScannedData(null);
    setBirthdayPin("");
    setScannerOpen(false);
    setLoading(true);
    setError(null);
    setDetectedIdentity(null);
    setSuccessResult(null);

    try {
      if (isOnline) {
        try {
          const res = await fetch("/api/v1/stub-distribution/scan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              qrToken: token,
              programId: selectedProgramId, autoDetect: true,
            }),
          });

          if (programRef.current !== selectedProgramId) return;
          const data = await readScanResponse(
            res,
            "Scan rejected for the selected program."
          );

          if (programRef.current !== selectedProgramId) return;
          setDetectedIdentity(data.detected || null);
          setScannedData({ ...data.data, qrToken: token });
          return;
        } catch (onlineErr: any) {
          if (programRef.current !== selectedProgramId) return;
          if (onlineErr instanceof ScanRequestError) throw onlineErr;
          console.warn(
            "Online stub scan failed, switching to local offline engine:",
            onlineErr
          );
        }
      }

      if (programRef.current !== selectedProgramId) return;

      // Offline mode check with universal token resolution
      const bene = await findBeneficiaryOffline(token, selectedProgramId, { autoDetect: true });
      if (programRef.current !== selectedProgramId) return;
      if (!bene)
        throw new Error(
          `QR Stub or Beneficiary "${token}" not found in offline database cache.`
        );

      setDetectedIdentity(await getOfflineQrIdentity(bene, token));

      if (bene.stubDistributed) {
        throw new Error(
          `ALREADY DISTRIBUTED: Stub for #${bene.designatedNumber} (${bene.fullName}) was already issued and confirmed.`
        );
      }

      setScannedData({
        qrToken: token,
        programId: bene.programId,
        qrId: bene.qrToken || "offline_qr",
        programBeneficiaryId: bene.id,
        designatedNumber: bene.designatedNumber,
        fullName: bene.fullName,
        barangay: normalizeBarangayName(bene.barangay),
        sitio: bene.sitio,
        tableNumber: bene.tableNumber,
        programName: "Cached TUPAD Program",
        isDistributed: false,
        offlineExpectedPin: bene.birthdayPin,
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

  // 2. Birthday Affirmation Handler
  const handleVerifyBirthday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannedData || !birthdayPin) return;

    setLoading(true);
    setError(null);

    try {
      let geoLat = 15.3941;
      let geoLong = 121.3965;
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            geoLat = pos.coords.latitude;
            geoLong = pos.coords.longitude;
          },
          () => {}
        );
      }

      if (isOnline) {
        const res = await fetch("/api/v1/stub-distribution/verify-birthday", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            programId: scannedData.programId,
            qrToken: scannedData.qrToken,
            qrId: scannedData.qrId,
            programBeneficiaryId: scannedData.programBeneficiaryId,
            birthdayPin: birthdayPin.trim(),
            latitude: geoLat,
            longitude: geoLong,
            deviceId:
              localStorage.getItem("tupad_device_id") || "MOBILE_DEVICE",
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Verification failed");

        setSuccessResult({
          message:
            "✓ Beneficiary Birthday Confirmed! Stub verified as officially distributed. Orientation attendance is recorded separately.",
          data: data.data,
          isOffline: false,
        });
      } else {
        const cleanedEntered = birthdayPin.trim().replace(/\//g, "-");
        if (scannedData.offlineExpectedPin !== cleanedEntered) {
          throw new Error("Incorrect Birthday PIN (Offline Check)");
        }

        await queueOfflineTransaction("STUB_DISTRIBUTION", "CREATE", {
          qrToken: scannedData.qrToken,
          programId: scannedData.programId,
          qrId: scannedData.qrId,
          programBeneficiaryId: scannedData.programBeneficiaryId,
          birthdayPin: cleanedEntered,
          latitude: geoLat,
          longitude: geoLong,
        });

        await offlineDb.cachedBeneficiaries.update(
          scannedData.programBeneficiaryId,
          { stubDistributed: true }
        );
        setSuccessResult({
          message: "✓ Verified & Saved Offline (Queued for Sync)",
          data: scannedData,
          isOffline: true,
        });
      }

      // Refresh monitoring data
      if (selectedProgramId) fetchMonitoringData(selectedProgramId);

      setScannedData(null);
      setBirthdayPin("");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // 3. Open Guided Replacement & Consent Wizard
  const openReplacementWizard = (targetData: {
    programId?: string;
    programBeneficiaryId: string;
    designatedNumber: number;
    fullName: string;
    barangay: string;
    sitio?: string | null;
    tableNumber?: string | null;
  }) => {
    setReplacementTarget({
      programId: targetData.programId || selectedProgramId,
      programBeneficiaryId: targetData.programBeneficiaryId,
      designatedNumber: targetData.designatedNumber,
      fullName: targetData.fullName,
      barangay: targetData.barangay,
      sitio: targetData.sitio,
      tableNumber: targetData.tableNumber,
    });
  };

  // CSV Exporter for Distribution Report
  const handleExportCsv = () => {
    if (!monitoringData || !monitoringData.beneficiaries) return;

    const headers = [
      "Designated No.",
      "Beneficiary Name",
      "Barangay",
      "Table Assignment",
      "Contact Number",
      "Distribution Status",
      "Verified At",
      "Verified By",
      "Remarks",
    ];

    const rows = monitoringData.beneficiaries.map((b: any) => [
      `#${b.designatedNumber}`,
      `"${b.fullName}"`,
      `"${b.barangay}"`,
      b.tableNumber,
      `"${b.contactNumber}"`,
      b.status,
      b.distributedAt ? new Date(b.distributedAt).toLocaleString() : "PENDING",
      `"${b.distributedBy || "N/A"}"`,
      `"${b.remarks || ""}"`,
    ]);

    const csvContent = [
      headers.join(","),
      ...rows.map((r: any[]) => r.join(",")),
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `Stub_Distribution_Monitoring_${
        monitoringData.program?.programCode || "Report"
      }.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const filteredRoster = (monitoringData?.beneficiaries || []).filter(
    (b: any) => {
      const matchesSearch =
        b.fullName.toLowerCase().includes(rosterSearch.toLowerCase()) ||
        String(b.designatedNumber).includes(rosterSearch) ||
        (b.originalBeneficiaryName &&
          b.originalBeneficiaryName
            .toLowerCase()
            .includes(rosterSearch.toLowerCase()));

      const matchesStatus =
        rosterFilter === "ALL"
          ? true
          : rosterFilter === "CONFIRMED"
          ? b.status === "CONFIRMED"
          : rosterFilter === "PENDING"
          ? b.status === "PENDING" || b.status === "PENDING_SYNC"
          : b.status === "FLAGGED_REPLACEMENT" || b.isCompletedReplacement;

      const matchesBarangay =
        selectedBarangayFilter === "ALL" ||
        normalizeBarangayName(b.barangay).toLowerCase() ===
          normalizeBarangayName(selectedBarangayFilter).toLowerCase();

      return matchesSearch && matchesStatus && matchesBarangay;
    }
  );

  if (user && !can("stub.distribution.scan")) {
    return (
      <div className="max-w-md mx-auto my-12 gov-card p-6 text-center space-y-4 border-t-4 border-t-amber-500 shadow-xl bg-white">
        <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-8 h-8" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-black text-slate-900">
            Access Restricted
          </h2>
          <p className="text-xs text-slate-500">
            Ang iyong user role ({(user.role || "").replace(/_/g, " ")}) ay para
            lamang sa <strong>Daily Accomplishment Photo</strong> at{" "}
            <strong>DTR Attendance Scanning</strong>. Ang Stub Distribution ay
            para sa authorized TUPAD Coordinators at PESO Officers lamang.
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
    <div className="space-y-6">
      {monitoringData?.isCached && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Cached device snapshot, not a live server report. Queued scans await upload; replacement details may be unavailable offline.</p>}
      {/* Top Header & Tab Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center space-x-2">
            <QrCode className="w-6 h-6 text-gov-blue" />
            <span>
              Stub Distribution & Informed Beneficiary Monitoring
            </span>
          </h1>
          <p className="text-xs text-slate-500">
            Scan Format 1 printed stubs, verify beneficiary Birthday PIN
            affirmation, and monitor coordinator field coverage
          </p>
        </div>

        {/* Tab & Action Switcher */}
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <label className="text-xs font-bold" htmlFor="stub-program">
            TUPAD Program
          </label>
          <select
            id="stub-program"
            value={selectedProgramId}
            disabled={loading}
            onChange={(e) => setSelectedProgramId(e.target.value)}
            className="gov-input max-w-xs text-xs"
          >
            <option value="">Auto-detect QR program</option>
            {visiblePrograms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.programCode} — {p.programName}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setQrGeneratorOpen(true)}
            className="px-3.5 py-2 bg-gradient-to-r from-gov-gold/20 to-amber-100 hover:from-gov-gold/30 hover:to-amber-200 text-gov-dark border border-gov-gold/50 rounded-xl text-xs font-black transition flex items-center space-x-1.5 shadow-xs"
            title="Generate and screenshot official QR code of any beneficiary"
          >
            <QrCode className="w-3.5 h-3.5 text-amber-700" />
            <span>Generate / Screenshot QR</span>
          </button>

          <div className="flex bg-slate-200 p-1 rounded-xl space-x-1">
            <button
              onClick={() => setActiveTab("scanner")}
              className={`px-4 py-2 rounded-lg text-xs font-black transition flex items-center space-x-1.5 ${
                activeTab === "scanner"
                  ? "bg-gov-blue text-white shadow"
                  : "text-slate-700 hover:text-slate-900"
              }`}
            >
              <Camera className="w-4 h-4 text-gov-goldLight" />
              <span>Field Scanner</span>
            </button>
            <button
              onClick={() => setActiveTab("monitoring")}
              className={`px-4 py-2 rounded-lg text-xs font-black transition flex items-center space-x-1.5 ${
                activeTab === "monitoring"
                  ? "bg-gov-blue text-white shadow"
                  : "text-slate-700 hover:text-slate-900"
              }`}
            >
              <BarChart3 className="w-4 h-4 text-gov-goldLight" />
              <span>Coverage Monitoring</span>
            </button>
          </div>
        </div>
      </div>

      {/* =========================================================================
          TAB 1: MOBILE SCANNER & BIRTHDAY PIN AFFIRMATION
          ========================================================================= */}
      {activeTab === "scanner" && (
        <div className="max-w-md mx-auto space-y-6">
          {/* Primary Big Scan Button */}
          {!scannedData && !successResult && (
            <div className="gov-card p-8 text-center space-y-6 shadow-xl border-t-4 border-t-gov-blue">
              <div className="w-24 h-24 rounded-full bg-blue-50 text-gov-blue flex items-center justify-center mx-auto border-4 border-blue-100 shadow-inner">
                <QrCode className="w-12 h-12" />
              </div>

              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-slate-900">
                  Ready for Stub Distribution
                </h3>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  Scan the Format 1 printed verification stub in front of the
                  beneficiary to record affirmation and proof of receipt.
                </p>
              </div>

              <button
                onClick={() => setScannerOpen(true)}
                className="w-full py-3.5 bg-gov-blue hover:bg-gov-light text-white font-extrabold text-sm rounded-xl shadow-lg flex items-center justify-center space-x-2 transition transform active:scale-95"
              >
                <Camera className="w-5 h-5 text-gov-goldLight" />
                <span>SCAN FORMAT 1 STUB QR</span>
              </button>
            </div>
          )}

          <p className="text-xs text-slate-500">Automatic QR detection: hindi kailangang pumili muna ng work program. Ang scan ay para lamang sa registered program ng QR.</p>
          <DetectedQrPanel identity={detectedIdentity} displayedProgramId={selectedProgramId} />
          {error && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-start space-x-3 text-xs text-red-700 shadow">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-red-600" />
              <div className="space-y-1">
                <strong className="block font-bold">Verification Notice</strong>
                <span>{error}</span>
              </div>
            </div>
          )}

          {/* Scanned Beneficiary & Birthday PIN Affirmation Form */}
          {scannedData && (
            <form
              onSubmit={handleVerifyBirthday}
              className="gov-card p-6 space-y-5 shadow-xl border-t-4 border-t-gov-gold"
            >
              <div className="text-center space-y-1 pb-3 border-b border-slate-100">
                <span className="text-[10px] font-black font-mono text-gov-blue uppercase bg-blue-50 px-2.5 py-0.5 rounded border border-blue-200">
                  DESIGNATED #{scannedData.designatedNumber} •{" "}
                  {scannedData.tableNumber || "Table 1"}
                </span>
                <h2 className="text-lg font-black text-slate-900">
                  {scannedData.fullName}
                </h2>
                <ScanProgramLabel program={programs.find((p) => p.id === (scannedData.programId || selectedProgramId)) || detectedIdentity || undefined} />
                <p className="text-xs text-slate-500">
                  Barangay {scannedData.barangay}, Municipality of Dingalan
                </p>
              </div>

              {scannedData.isFlagged && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1.5 shadow-xs">
                  <div className="flex items-center space-x-1.5 font-black text-rose-700">
                    <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                    <span>CURRENTLY FLAGGED FOR ONSITE REPLACEMENT</span>
                  </div>
                  {scannedData.remarks && (
                    <div className="text-[11px] text-rose-800 bg-white/90 p-2 rounded-lg border border-rose-200">
                      <strong className="block text-[10px] font-bold uppercase text-rose-600 mb-0.5">
                        Recorded Flag Reason & Remarks:
                      </strong>
                      <span>{scannedData.remarks}</span>
                    </div>
                  )}
                  {scannedData.flaggedBy && (
                    <p className="text-[10px] text-rose-600 italic">
                      Flagged by {scannedData.flaggedBy}{" "}
                      {scannedData.flaggedAt
                        ? `on ${new Date(
                            scannedData.flaggedAt
                          ).toLocaleDateString()}`
                        : ""}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1 flex items-center justify-between">
                  <span>Enter Beneficiary Birthday PIN *</span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    MM-DD-YYYY
                  </span>
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    value={birthdayPin}
                    onChange={(e) => {
                      let val = e.target.value.replace(/[^0-9]/g, "");
                      if (val.length > 2 && val.length <= 4) {
                        val = `${val.slice(0, 2)}-${val.slice(2)}`;
                      } else if (val.length > 4) {
                        val = `${val.slice(0, 2)}-${val.slice(2, 4)}-${val.slice(
                          4,
                          8
                        )}`;
                      }
                      setBirthdayPin(val);
                    }}
                    placeholder="MM-DD-YYYY (e.g. 08-15-1987)"
                    maxLength={10}
                    className="w-full pl-9 pr-3 py-2.5 text-sm font-mono font-bold border border-slate-300 rounded-lg focus:outline-none focus:border-gov-blue bg-slate-50"
                    autoFocus
                    required
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1 italic">
                  Ask beneficiary for their Month-Day-Year of birth as proof of
                  identity and confirmation of orientation attendance.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-1">
                <button
                  type="submit"
                  disabled={loading || birthdayPin.length < 8}
                  className="w-full py-3 bg-gov-blue hover:bg-gov-light text-white font-black text-xs rounded-xl shadow-lg flex items-center justify-center space-x-1.5 transition disabled:opacity-50"
                >
                  {loading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4 text-gov-goldLight" />
                  )}
                  <span>
                    {loading
                      ? "Verifying PIN..."
                      : "Confirm Stub Receipt & Orientation Attendance"}
                  </span>
                </button>

                <div className="flex space-x-2">
                  <button
                    type="button"
                    onClick={() => setScannedData(null)}
                    className="flex-1 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 border rounded-lg"
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      openReplacementWizard({
                        programId: scannedData.programId || selectedProgramId,
                        programBeneficiaryId: scannedData.programBeneficiaryId,
                        designatedNumber: scannedData.designatedNumber,
                        fullName: scannedData.fullName,
                        barangay: scannedData.barangay,
                        sitio: scannedData.sitio,
                        tableNumber: scannedData.tableNumber,
                      })
                    }
                    className="flex-1 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-lg border border-rose-200 flex items-center justify-center space-x-1"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>Flag Replacement</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Success Feedback View */}
          {successResult && (
            <div
              className={`gov-card p-6 text-center space-y-4 shadow-xl border-t-4 ${
                successResult.isFlagged
                  ? "border-t-rose-600"
                  : successResult.isOffline ? "border-t-amber-500"
                  : "border-t-emerald-600"
              }`}
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
                  successResult.isFlagged
                    ? "bg-rose-100 text-rose-700"
                    : successResult.isOffline ? "bg-amber-100 text-amber-800"
                    : "bg-emerald-100 text-emerald-700"
                }`}
              >
                {successResult.isOffline ? <Clock className="w-9 h-9" /> : <CheckCircle2 className="w-9 h-9" />}
              </div>

              <div className="space-y-1">
                <span
                  className={`text-[10px] font-black uppercase tracking-wider ${
                    successResult.isFlagged
                      ? "text-amber-700"
                      : successResult.isOffline ? "text-amber-800"
                      : "text-emerald-700"
                  }`}
                >
                  {successResult.isFlagged
                    ? "⏳ SUBMITTED FOR ADMIN / PESO APPROVAL"
                    : successResult.isOffline ? "SAVED ON THIS DEVICE — AWAITING SERVER SYNC" : "✓ AFFIRMED & DISTRIBUTED"}
                </span>
                <h2 className="text-base font-black text-slate-900">
                  {successResult.data?.fullName} (#
                  {successResult.data?.designatedNumber})
                </h2>
                <ScanProgramLabel program={programs.find((p) => p.id === (successResult.data?.programId || selectedProgramId)) || detectedIdentity || undefined} />
                {successResult.data?.candidateFullName && (
                  <p className="text-[11px] font-bold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200 inline-block">
                    Candidate: {successResult.data.candidateFullName} •
                    Dependent: {successResult.data.dependentFullName}
                  </p>
                )}
                <p className="text-xs text-slate-600">
                  {successResult.message}
                </p>
              </div>

              <button
                onClick={() => {
                  setSuccessResult(null);
                  setScannerOpen(true);
                }}
                className="w-full py-3 bg-gov-blue hover:bg-gov-light text-white font-bold text-xs rounded-xl shadow transition"
              >
                Scan Next Beneficiary Stub
              </button>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 2: COVERAGE MONITORING DASHBOARD & BARANGAY PROGRESS MATRIX
          ========================================================================= */}
      {activeTab === "monitoring" && (
        <div className="space-y-6">
          {/* Program Filter Bar & Exporter */}
          <div className="gov-card p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center space-x-3 w-full sm:w-auto">
              <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                Program:
              </span>
              <select
                value={selectedProgramId}
                disabled={loading}
                onChange={(e) => setSelectedProgramId(e.target.value)}
                className="px-3 py-2 text-xs font-bold border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-gov-blue w-full sm:w-80"
              >
                {visiblePrograms.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.programCode} — {p.programName}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center space-x-2 w-full sm:w-auto justify-end">
              <button
                onClick={() =>
                  selectedProgramId && fetchMonitoringData(selectedProgramId)
                }
                className="px-3 py-2 text-xs font-bold text-slate-700 hover:text-slate-900 border rounded-lg bg-white flex items-center space-x-1.5"
                title="Refresh Metrics"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    monitoringLoading ? "animate-spin" : ""
                  }`}
                />
                <span>Refresh</span>
              </button>

              <button
                onClick={handleExportCsv}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-lg shadow flex items-center space-x-1.5 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Distribution Report (.CSV)</span>
              </button>
            </div>
          </div>

          {/* 4 KPI Summary Cards */}
          {monitoringData?.summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {/* Card 1: Total Enrolled */}
              <div className="gov-card p-4 border-l-4 border-l-gov-blue space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Target Beneficiaries
                </span>
                <div className="text-2xl font-black text-slate-900">
                  {monitoringData.summary.totalBeneficiaries}
                </div>
                <p className="text-[11px] text-slate-500">
                  100% Enrolled Roster
                </p>
              </div>

              {/* Card 2: Distributed & Confirmed */}
              <div className="gov-card p-4 border-l-4 border-l-emerald-600 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
                  Stubs Confirmed & Distributed
                </span>
                <div className="text-2xl font-black text-emerald-700 flex items-baseline space-x-1.5">
                  <span>{monitoringData.summary.totalConfirmed}</span>
                  <span className="text-xs font-bold text-slate-500">
                    ({monitoringData.summary.confirmationRate}%)
                  </span>
                </div>
                <p className="text-[11px] text-emerald-600 font-semibold">
                  Birthday PIN Verified
                </p>
              </div>

              {/* Card 3: Pending / Uninformed */}
              <div className="gov-card p-4 border-l-4 border-l-amber-500 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600">
                  Pending / Uninformed
                </span>
                <div className="text-2xl font-black text-amber-700">
                  {monitoringData.summary.totalPending}
                </div>
                <p className="text-[11px] text-amber-600">
                  Awaiting field distribution
                </p>
              </div>

              {/* Card 4: Flagged for Replacement */}
              <div className="gov-card p-4 border-l-4 border-l-rose-600 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">
                  Flagged / Replaced
                </span>
                <div className="text-2xl font-black text-rose-700">
                  {monitoringData.summary.totalFlaggedReplacement}
                </div>
                <p className="text-[11px] text-rose-600">
                  Onsite replacements & flags
                </p>
              </div>
            </div>
          )}

          {/* Barangay Distribution Progress Matrix */}
          <div className="gov-card p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight flex items-center space-x-2">
                  <MapPin className="w-4 h-4 text-gov-blue" />
                  <span>Barangay Stub Distribution & Coverage Matrix</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Real-time status of whether TUPAD coordinators have reached
                  and informed beneficiaries per barangay
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-600 font-bold">
                    <th className="py-2.5 px-3">Barangay</th>
                    <th className="py-2.5 px-3 text-center">Target</th>
                    <th className="py-2.5 px-3 text-center">Confirmed</th>
                    <th className="py-2.5 px-3 text-center">
                      Pending (Uninformed)
                    </th>
                    <th className="py-2.5 px-3 text-center">
                      Flagged / Replaced
                    </th>
                    <th className="py-2.5 px-3">Progress</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(monitoringData?.barangays || []).map((brgy: any) => (
                    <tr
                      key={brgy.barangayName}
                      className="hover:bg-slate-50/80 transition"
                    >
                      <td className="py-3 px-3 font-extrabold text-slate-900">
                        {brgy.barangayName}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold">
                        {brgy.total}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-emerald-700">
                        {brgy.confirmed}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-amber-700">
                        {brgy.pending}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-rose-700">
                        {brgy.flaggedReplacement}
                      </td>
                      <td className="py-3 px-3 w-48">
                        <div className="space-y-1">
                          <div className="flex justify-between text-[10px] font-bold text-slate-600">
                            <span>{brgy.completionPercentage}%</span>
                            <span>
                              {brgy.confirmed}/{brgy.total}
                            </span>
                          </div>
                          <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                brgy.completionPercentage === 100
                                  ? "bg-emerald-600"
                                  : brgy.completionPercentage >= 50
                                  ? "bg-gov-blue"
                                  : brgy.completionPercentage > 0
                                  ? "bg-amber-500"
                                  : "bg-slate-300"
                              }`}
                              style={{
                                width: `${brgy.completionPercentage}%`,
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                            brgy.status === "COMPLETED"
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                              : brgy.status === "IN_PROGRESS"
                              ? "bg-blue-100 text-blue-800 border border-blue-300"
                              : brgy.status === "LAGGING"
                              ? "bg-amber-100 text-amber-800 border border-amber-300 animate-pulse"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {brgy.status === "COMPLETED"
                            ? "✓ 100% Completed"
                            : brgy.status === "IN_PROGRESS"
                            ? "Ongoing"
                            : brgy.status === "LAGGING"
                            ? "Lagging Coverage"
                            : "Not Started"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Searchable Beneficiary Roster Tab */}
          <div className="gov-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight flex items-center space-x-2">
                <Users className="w-4 h-4 text-gov-blue" />
                <span>
                  Beneficiary Verification & Informed Status Roster (
                  {filteredRoster.length})
                </span>
              </h3>

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-60">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="Search name or #..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs border rounded-lg bg-slate-50 focus:bg-white"
                  />
                </div>

                <select
                  value={rosterFilter}
                  onChange={(e) => setRosterFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-slate-50"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="CONFIRMED">Confirmed & Distributed</option>
                  <option value="PENDING">Pending (Uninformed)</option>
                  <option value="FLAGGED_REPLACEMENT">
                    Flagged / Replaced
                  </option>
                </select>

                <select
                  value={selectedBarangayFilter}
                  onChange={(e) => setSelectedBarangayFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-slate-50"
                >
                  <option value="ALL">All Barangays</option>
                  {[
                    "Aplaya",
                    "Butas na Bato",
                    "Caragsacan",
                    "Davildavilan",
                    "Dikapanikian",
                    "Ibona",
                    "Matawe",
                    "Paltic",
                    "Poblacion",
                    "Tanawan",
                    "Umiray",
                  ].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-600 font-bold">
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Beneficiary Full Name</th>
                    <th className="py-2 px-3">Barangay</th>
                    <th className="py-2 px-3">Table</th>
                    <th className="py-2 px-3">Contact Number</th>
                    <th className="py-2 px-3">Distribution Status</th>
                    <th className="py-2 px-3">Remarks / Flag Reason</th>
                    <th className="py-2 px-3">Verified By</th>
                    <th className="py-2 px-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredRoster.map((b: any) => (
                    <tr key={b.id} className="hover:bg-slate-50 transition">
                      <td className="py-2.5 px-3 font-mono font-black text-gov-blue">
                        #{b.designatedNumber}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">
                          {b.fullName}
                        </div>
                        {b.isCompletedReplacement && b.originalBeneficiaryName && (
                          <div className="text-[10px] font-bold text-emerald-800">
                            Replaced: {b.originalBeneficiaryName}
                          </div>
                        )}
                        {b.hasPendingReplacementApproval &&
                          b.pendingReplacement?.candidateBeneficiary && (
                            <div className="text-[10px] font-bold text-amber-800">
                              Pending Candidate:{" "}
                              {b.pendingReplacement.candidateBeneficiary.fullName}
                            </div>
                          )}
                        {b.dependentFullName && (
                          <div className="text-[10px] text-slate-500">
                            Dependent: {b.dependentFullName}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {b.barangay}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700">
                        {b.tableNumber}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-500">
                        {b.contactNumber}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`text-[10px] font-black uppercase px-2 py-0.5 rounded ${
                            b.isCompletedReplacement
                              ? "bg-purple-100 text-purple-800 border border-purple-200"
                              : b.hasPendingReplacementApproval
                              ? "bg-amber-100 text-amber-900 border border-amber-300"
                              : b.status === "CONFIRMED"
                              ? "bg-emerald-100 text-emerald-800"
                              : b.status === "FLAGGED_REPLACEMENT"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {b.isCompletedReplacement
                            ? "✓ Replaced & Approved"
                            : b.hasPendingReplacementApproval
                            ? "⏳ Pending PESO Approval"
                            : b.status === "CONFIRMED"
                            ? "✓ Confirmed"
                            : b.status === "FLAGGED_REPLACEMENT"
                            ? "⚠ Flagged Replacement"
                            : b.status === "PENDING_SYNC" ? "Saved locally — Pending sync" : "Pending (Uninformed)"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        {b.isCompletedReplacement ? (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-black text-emerald-900"
                            title={b.remarks || ""}
                          >
                            {b.remarks ||
                              `Replaced - ${b.originalBeneficiaryName || ""}`}
                          </span>
                        ) : b.status === "FLAGGED_REPLACEMENT" ? (
                          <div className="flex items-start space-x-1 max-w-xs">
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 flex-shrink-0 mt-0.5" />
                            <span
                              className="text-[11px] font-bold text-rose-700 line-clamp-2"
                              title={b.remarks || "Flagged for replacement"}
                            >
                              {b.remarks || "Flagged for onsite replacement"}
                            </span>
                          </div>
                        ) : b.remarks ? (
                          <span
                            className="text-[11px] text-slate-600 truncate block max-w-xs"
                            title={b.remarks}
                          >
                            {b.remarks}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 italic">
                            —
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500">
                        {b.distributedBy ? (
                          <span>
                            {b.distributedBy} •{" "}
                            {new Date(b.distributedAt).toLocaleDateString()}
                          </span>
                        ) : (
                          <span className="text-slate-400 italic">
                            {b.status === "CONFIRMED" ? "Confirmed in cached snapshot; verifier details unavailable" : b.status === "PENDING_SYNC" ? "Awaiting server sync" : "Not yet verified"}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {b.hasPendingReplacementApproval &&
                            b.pendingReplacement &&
                            can("replacement.approve") && (
                              <button
                                type="button"
                                onClick={() =>
                                  setApprovalTarget(b.pendingReplacement)
                                }
                                className="inline-flex items-center space-x-1 px-2.5 py-1 bg-gov-blue hover:bg-gov-light text-white font-black text-[10px] rounded-lg shadow-sm transition whitespace-nowrap"
                              >
                                <ShieldCheck className="w-3 h-3 text-gov-goldLight" />
                                <span>Assess & Approve</span>
                              </button>
                            )}
                          {!b.isCompletedReplacement &&
                          b.status !== "CONFIRMED" ? (
                            <button
                              type="button"
                              onClick={() =>
                                openReplacementWizard({
                                  programId: selectedProgramId,
                                  programBeneficiaryId: b.id,
                                  designatedNumber: b.designatedNumber,
                                  fullName: b.fullName,
                                  barangay: b.barangay,
                                  tableNumber: b.tableNumber,
                                })
                              }
                              className="inline-flex items-center space-x-1 px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] rounded-lg shadow-sm transition whitespace-nowrap"
                            >
                              <span>
                                {b.hasPendingReplacementApproval
                                  ? "Update Request"
                                  : "Flag / Replace"}
                              </span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          ) : !b.hasPendingReplacementApproval ? (
                            <span className="text-[10px] text-slate-300 font-mono">
                              —
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Guided 3-Step Replacement, Eligibility Check, Consent & 4-ID Capture Modal */}
      <StubReplacementWizardModal
        isOpen={Boolean(replacementTarget)}
        target={replacementTarget}
        onClose={() => setReplacementTarget(null)}
        onSuccess={(resultData, summaryMessage) => {
          setReplacementTarget(null);
          setSuccessResult({
            message: summaryMessage,
            data: resultData,
            isFlagged: true,
          });
          setScannedData(null);
          setBirthdayPin("");
          if (selectedProgramId) fetchMonitoringData(selectedProgramId);
        }}
      />

      {/* Admin & PESO Personnel Replacement Assessment & Approval Modal */}
      <ReplacementApprovalModal
        isOpen={Boolean(approvalTarget)}
        item={approvalTarget}
        onClose={() => setApprovalTarget(null)}
        onProcessed={(_status, message) => {
          setApprovalTarget(null);
          setApprovalNotice(message);
          if (selectedProgramId) fetchMonitoringData(selectedProgramId);
        }}
      />

      {/* Scanner Modal */}
      <QrScannerModal
        isOpen={scannerOpen}
        onScan={handleScan}
        onClose={() => setScannerOpen(false)}
        title="Scan Format 1 Stub QR Code"
        subtitle="Align printed verification stub QR in camera viewfinder"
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
