import type { ReactNode } from "react";
import { statusLabels, type EventStatus } from "../domain";
import "./semanticLabels.css";

export type SemanticTone = "neutral" | "positive" | "attention" | "accent" | "danger";
const viewingTones: Record<EventStatus, SemanticTone> = {
  watched: "positive",
  planned: "accent",
  wish: "neutral",
};

/** Labels remain explicit in both color themes and when color is unavailable. */
export function SemanticLabel({ tone, state, children }: { tone: SemanticTone; state?: string; children: ReactNode }) {
  return <span className="lm-semantic-label" data-lm-tone={tone} data-state={state}>{children}</span>;
}

export function EventStatusLabel({ status }: { status: EventStatus }) {
  return <SemanticLabel tone={viewingTones[status]} state={status}>{statusLabels[status]}</SemanticLabel>;
}
