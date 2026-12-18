import type { StaffDetails } from "./types";

export type StaffStep = "personal" | "emergency" | "requirements";

export const staffSteps: { id: StaffStep; title: string; fields: (keyof StaffDetails)[]; required: (keyof StaffDetails)[] }[] = [
  {
    id: "personal",
    title: "Personal information",
    fields: ["birthday", "email", "phone", "address"],
    required: ["birthday", "email", "phone", "address"],
  },
  {
    id: "emergency",
    title: "Emergency contact",
    fields: ["emergencyName", "emergencyRelationship", "emergencyPhone"],
    required: ["emergencyName", "emergencyRelationship", "emergencyPhone"],
  },
  {
    id: "requirements",
    title: "Requirements",
    fields: ["validId", "healthId"],
    required: ["validId"],
  },
];

export const STAFF_PURPOSE = "These are used for staff records, event coordination and emergency purposes only.";

export const relationships = ["Parent", "Sibling", "Spouse", "Partner", "Relative", "Friend", "Guardian"];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[\d\s()-]{7,20}$/;

/** Why a filled-in field isn't usable yet, or nothing when it's fine. */
export function fieldProblem(field: keyof StaffDetails, value: unknown, today = new Date().toISOString().slice(0, 10)) {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v) return "";
  if (field === "email" && !EMAIL.test(v)) return "Enter a valid email address.";
  if ((field === "phone" || field === "emergencyPhone") && (!PHONE.test(v) || v.replace(/\D/g, "").length < 7))
    return "Enter a valid contact number.";
  if (field === "birthday" && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > today || v < "1900-01-01")) return "Enter a real birthday.";
  return "";
}

export function stepProblem(step: StaffStep, details: StaffDetails, today?: string) {
  const def = staffSteps.find((s) => s.id === step)!;
  for (const field of def.fields) {
    const problem = fieldProblem(field, details[field], today);
    if (problem) return problem;
  }
  const missing = def.required.find((field) => {
    const value = details[field];
    return typeof value === "string" ? !value.trim() : !value;
  });
  return missing ? missingText[missing] ?? "Fill in every field." : "";
}

const missingText: Partial<Record<keyof StaffDetails, string>> = {
  birthday: "Add your birthday.",
  email: "Add your email address.",
  phone: "Add your contact number.",
  address: "Add your address.",
  emergencyName: "Add who to call in an emergency.",
  emergencyRelationship: "Add how they're related to you.",
  emergencyPhone: "Add their contact number.",
  validId: "Add a photo of a valid ID.",
};

export function stepDone(step: StaffStep, details: StaffDetails | undefined) {
  return Boolean(details) && !stepProblem(step, details!);
}

/** How many of the three steps are finished. */
export function stepsDone(details: StaffDetails | undefined) {
  return staffSteps.filter((s) => stepDone(s.id, details)).length;
}

export function staffDetailsDone(details: StaffDetails | undefined) {
  return stepsDone(details) === staffSteps.length;
}

/** Drop empty text, so saved records only hold what was filled in. */
export function cleanDetails(details: StaffDetails): StaffDetails {
  return Object.fromEntries(
    Object.entries(details)
      .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])
      .filter(([, v]) => v),
  ) as StaffDetails;
}

/** Photo addresses in the details, for restricting who can open them. */
export function detailPhotos(details: StaffDetails | undefined) {
  return [details?.validId, details?.healthId].filter((url): url is string => Boolean(url));
}
