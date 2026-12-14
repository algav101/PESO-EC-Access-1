export type PhotoStage = "BEFORE" | "DURING" | "AFTER";

export function detectPhotoStage(specificActivity?: string | null): PhotoStage {
  const act = (specificActivity || "").toUpperCase();
  if (/^\s*(?:\[BEFORE\]|BEFORE\s*[:\-–])/i.test(act) || act.includes("[BEFORE]")) return "BEFORE";
  if (/^\s*(?:\[AFTER\]|AFTER\s*[:\-–])/i.test(act) || act.includes("[AFTER]")) return "AFTER";
  return "DURING";
}
