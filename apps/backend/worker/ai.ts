import {
  inspectDealDeterministic,
  type DealInspectionBrief,
  type EnrichedDeal,
  type Methodology,
} from "@cadence/core";
import type { Env } from "./env.js";

/**
 * Enhances deterministic deal inspection with LLM synthesis when AI_API_KEY is configured.
 * Always falls back cleanly to the deterministic engine so inspection never fails.
 */
export async function runDealInspection(
  deal: EnrichedDeal,
  methodology: Methodology,
  env: Env
): Promise<DealInspectionBrief> {
  const baseline = inspectDealDeterministic(deal, methodology);

  if (!env.AI_API_KEY) {
    return baseline;
  }

  const baseUrl = (env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env.AI_MODEL || "gpt-4o-mini";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${env.AI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are a CRO & RevOps deal inspection analyst. Return JSON with keys: summary (string, max 2 sentences), blindSpots (string[], max 4 items), nextBestAction (string, 1 concrete sentence). Ground every claim strictly in the provided deal metrics and notes.",
          },
          {
            role: "user",
            content: JSON.stringify({
              dealName: deal.dealName,
              stage: deal.stage,
              amount: deal.amount,
              currency: deal.currency,
              methodology,
              meddpiccScore: deal.meddpiccScore,
              riskScore: deal.riskScore,
              signals: deal.signals.map((s) => `${s.title}: ${s.detail}`),
              notesExcerpt: deal.notesExcerpt.slice(0, 1500),
              scorecard: deal.scorecard,
            }),
          },
        ],
      }),
    });

    if (!res.ok) return baseline;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return baseline;
    const parsed = JSON.parse(raw) as {
      summary?: string;
      blindSpots?: string[];
      nextBestAction?: string;
    };

    return {
      ...baseline,
      summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : baseline.summary,
      blindSpots: Array.isArray(parsed.blindSpots) && parsed.blindSpots.length > 0 ? parsed.blindSpots.slice(0, 5) : baseline.blindSpots,
      nextBestAction:
        typeof parsed.nextBestAction === "string" && parsed.nextBestAction.trim()
          ? parsed.nextBestAction.trim()
          : baseline.nextBestAction,
      generatedBy: "ai",
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return baseline;
  } finally {
    clearTimeout(timer);
  }
}
