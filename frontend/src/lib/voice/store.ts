import { useSyncExternalStore } from "react";
import type { Employee } from "@/lib/workspace/matching";

export type VoiceMode = "staff" | "employee" | null;
export type VoiceView = "match" | "event" | "feedback" | "profile" | null;
export type InterviewKey =
  "career_preferences" | "work_style_and_constraints" | "differentiator_notes";
export type InterviewAnswer = {
  question: string;
  answer: string;
  source: "voice" | "text" | "backend";
  updated_at: string;
};
export type ConversationEntry = {
  id: string;
  source: "ai" | "user";
  text: string;
  employee_id: string | null;
  created_at: string;
};
type Params = Record<string, unknown>;
export type VoiceProfile = {
  employee_id: string;
  name: string;
  status: string;
  official_cv: Employee | null;
  career_preferences: string;
  work_style_and_constraints: string;
  differentiator_notes: string;
  voice_transcript: string;
  interviewed: boolean;
  updated_at: string;
  validated_feedback?: string;
  answers?: Partial<Record<InterviewKey, InterviewAnswer>>;
  additional_details?: Record<string, unknown>;
};
export type VoiceState = {
  creatingProject?: boolean;
  mode: VoiceMode;
  view: VoiceView;
  match: { params: Params; data: any; mock: boolean } | null;
  event: { params: Params; data: any; mock: boolean } | null;
  feedback: { params: Params; approved: boolean; result: any | null } | null;
  profile: { params: Params; data: any; mock: boolean } | null;
  profiles: Record<string, VoiceProfile>;
  activeEmployeeId: string;
  activity: string;
  updatedAt: string | null;
  conversation: ConversationEntry[];
  voiceDraft?: { fields: Record<string, string>; at: string } | null;
  pendingQuestion: { employee_id: string; key: InterviewKey; question: string } | null;
};
let state: VoiceState = {
  mode: "staff",
  view: null,
  match: null,
  event: null,
  feedback: null,
  profile: null,
  profiles: {},
  activeEmployeeId: "lucia",
  activity: "Enrique is ready",
  updatedAt: null,
  conversation: [],
  pendingQuestion: null,
};
const subs = new Set<() => void>();
const initial = state;
export function setVoice(patch: Partial<VoiceState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}
export function getVoice() {
  return state;
}
export function saveVoiceProfile(profile: VoiceProfile) {
  setVoice({ profiles: { ...state.profiles, [profile.employee_id]: profile } });
}
export function useVoice() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => initial,
  );
}
