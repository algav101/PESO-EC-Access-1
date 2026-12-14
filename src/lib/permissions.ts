export type UserRole = "DOMAIN_MASTER" | "PESO_ADMIN" | "PESO_STAFF" | "TUPAD_COORDINATOR" | "TUPAD_ASSISTING_DOCUMENTOR" | "DOLE_COORDINATOR";

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  email?: string | null;
  role: UserRole | string;
  assignedBarangay?: string | null;
}

export const PERMISSIONS = {
  DOMAIN_MASTER: [
    "dashboard.view",
    "field.scan",
    "program.create", "program.read", "program.update", "program.delete", "program.close",
    "beneficiary.import", "beneficiary.create", "beneficiary.read", "beneficiary.update", "beneficiary.delete", "beneficiary.archive", "beneficiary.profile.edit",
    "dependent.create", "dependent.read", "dependent.update", "dependent.delete",
    "qr.generate", "qr.read", "qr.scan", "qr.print", "qr.reprint", "qr.invalidate",
    "stub.configure", "stub.print", "stub.distribution.scan", "stub.distribution.read", "stub.distribution.monitor", "stub.override",
    "orientation.scan", "orientation.read", "orientation.correct",
    "replacement.create", "replacement.read", "replacement.approve",
    "attendance.scan", "attendance.read", "attendance.correct", "attendance.export",
    "photo.upload", "photo.read", "photo.update", "photo.approve", "photo.reject", "photo.configure",
    "payout.scan", "payout.read", "payout.correct",
    "restriction.read", "restriction.create", "restriction.override",
    "eligibility.check",
    "report.generate", "report.template.create", "report.template.update", "report.export", "report.read",
    "application.create", "application.read", "application.update", "application.download", "application.export", "application.import",
    "inquiry.read", "inquiry.update",
    "migrants.read", "migrants.manage",
    "user.create", "user.read", "user.update", "user.disable", "user.delete",
    "settings.read", "settings.update",
    "audit.read",
    "sync.read", "sync.resolve"
  ],
  PESO_ADMIN: [
    "dashboard.view",
    "field.scan",
    "program.create", "program.read", "program.update", "program.delete", "program.close",
    "beneficiary.import", "beneficiary.create", "beneficiary.read", "beneficiary.update", "beneficiary.delete", "beneficiary.archive", "beneficiary.profile.edit",
    "dependent.create", "dependent.read", "dependent.update", "dependent.delete",
    "qr.generate", "qr.read", "qr.scan", "qr.print", "qr.reprint", "qr.invalidate",
    "stub.configure", "stub.print", "stub.distribution.scan", "stub.distribution.read", "stub.distribution.monitor", "stub.override",
    "orientation.scan", "orientation.read", "orientation.correct",
    "replacement.create", "replacement.read", "replacement.approve",
    "attendance.scan", "attendance.read", "attendance.correct", "attendance.export",
    "photo.upload", "photo.read", "photo.update", "photo.approve", "photo.reject", "photo.configure",
    "payout.scan", "payout.read", "payout.correct",
    "restriction.read", "restriction.create", "restriction.override",
    "eligibility.check",
    "report.generate", "report.template.create", "report.template.update", "report.export", "report.read",
    "application.create", "application.read", "application.update", "application.download", "application.export", "application.import",
    "inquiry.read", "inquiry.update",
    "migrants.read", "migrants.manage",
    "user.create", "user.read", "user.update", "user.disable", "user.delete",
    "settings.read", "settings.update",
    "audit.read",
    "sync.read", "sync.resolve"
  ],
  PESO_STAFF: [
    "application.encode",
    "dashboard.view",
    "field.scan",
    "program.read",
    "beneficiary.read", "beneficiary.update", "beneficiary.profile.edit", "beneficiary.create",
    "dependent.create", "dependent.read", "dependent.update",
    "qr.read", "qr.scan", "qr.print", "qr.reprint",
    "stub.distribution.scan", "stub.distribution.read", "stub.distribution.monitor", "stub.override", "stub.print",
    "orientation.scan", "orientation.read", "orientation.correct",
    "replacement.create", "replacement.read", "replacement.approve",
    "attendance.scan", "attendance.read", "attendance.correct", "attendance.export",
    "photo.upload", "photo.read", "photo.update", "photo.approve",
    "payout.scan", "payout.read", "payout.correct",
    "eligibility.check",
    "report.generate", "report.export", "report.read",
    "application.create", "application.read", "application.update", "application.download", "application.export",
    "inquiry.read", "inquiry.update",
    "migrants.read", "migrants.manage",
    "restriction.read",
    "sync.read"
  ],
  TUPAD_COORDINATOR: [
    "application.encode",
    "dashboard.view",
    "field.scan",
    "program.read",
    "work_program.read",
    "beneficiary.read",
    "qr.read", "qr.scan",
    "stub.distribution.scan",
    "orientation.scan",
    "attendance.scan",
    "photo.upload",
    "photo.read",
    "photo.update",
    "payout.scan",
    "eligibility.check",
    "migrants.read",
    "sync.read"
  ],
  TUPAD_ASSISTING_DOCUMENTOR: [
    "application.encode",
    "field.scan",
    "program.read",
    "work_program.read",
    "qr.read", "qr.scan",
    "attendance.scan",
    "photo.upload",
    "photo.read",
    "photo.update",
    "migrants.read",
    "sync.read"
  ],
  DOLE_COORDINATOR: [
    "application.encode",
    "dashboard.view",
    "field.scan",
    "program.read",
    "work_program.read",
    "beneficiary.read_limited",
    "stub.distribution.read",
    "orientation.read",
    "replacement.read",
    "attendance.read", "attendance.export",
    "photo.read", "photo.read_final", "photo.update", "photo.approve", "photo.reject", "photo.configure",
    "payout.read",
    "restriction.read", "restriction.read_limited",
    "eligibility.check",
    "migrants.read",
    "report.generate", "report.template.create", "report.template.update", "report.export", "report.read",
    "sync.read"
  ]
};

export function isDomainMaster(user?: { role?: string } | null): boolean {
  return user?.role === "DOMAIN_MASTER";
}

export function isAdminUser(user?: { role?: string } | null): boolean {
  return user?.role === "DOMAIN_MASTER" || user?.role === "PESO_ADMIN";
}

/** Direct masterlist attendance is available to administrators and PESO staff. */
export function canRecordMasterlistAttendance(user?: { role?: string } | null): boolean {
  return isAdminUser(user) || user?.role === "PESO_STAFF";
}

export function isPesoPersonnel(user?: { role?: string } | null): boolean {
  if (!user || !user.role) return false;
  return [
    "DOMAIN_MASTER",
    "PESO_ADMIN",
    "PESO_STAFF",
    "DOLE_COORDINATOR",
    "TUPAD_COORDINATOR",
    "TUPAD_ASSISTING_DOCUMENTOR",
  ].includes(user.role);
}

export function isFieldCoordinator(user?: { role?: string } | null): boolean {
  return user?.role === "TUPAD_COORDINATOR" || user?.role === "TUPAD_ASSISTING_DOCUMENTOR";
}

export function isAssistingDocumentor(user?: { role?: string } | null): boolean {
  return user?.role === "TUPAD_ASSISTING_DOCUMENTOR";
}

export function canMoveAccomplishmentPhotos(user?: Pick<AuthUser, "role" | "assignedBarangay"> | null): boolean {
  if (!user) return false;
  return hasPermission(user.role, "photo.approve") ||
    (user.role === "TUPAD_COORDINATOR" && Boolean(user.assignedBarangay?.trim()));
}

/** Closed work programs are hidden from Field Coordinators and Assisting Documentors. */
export function filterVisibleProgramsForUser<T extends any[]>(
  programs: T,
  user?: { role?: string } | null
): T {
  if (!Array.isArray(programs)) return [] as unknown as T;
  if (isFieldCoordinator(user)) {
    return programs.filter((p: any) => String(p?.status || "").toUpperCase() !== "CLOSED") as T;
  }
  return programs;
}

export function hasPermission(role: string, permission: string): boolean {
  if (role === "DOMAIN_MASTER" || role === "PESO_ADMIN") return true;
  const list = PERMISSIONS[role as keyof typeof PERMISSIONS] || [];
  return list.includes(permission);
}
