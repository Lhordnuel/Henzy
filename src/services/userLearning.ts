import type { ChatMessage, HenzyUserMemory } from "../types/henzy";
import { loadUserMemory, saveUserMemory } from "./storage";

let learningInFlight = false;
let lastLearnAt = 0;

function dedupeList(items: string[], max = 8): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= max) break;
    }
  }
  return out;
}

function countMemoryFacts(mem: HenzyUserMemory): number {
  let total = 0;
  if (mem.preferredName) total += 1;
  if (mem.tradingBackground) total += 1;
  if (mem.communicationStyle) total += 1;
  total += mem.likesAndPreferences.length;
  total += mem.dislikesOrAvoid.length;
  total += mem.memorableExperiences.length;
  total += mem.favoriteAssets.length;
  total += mem.contentAngles.length;
  total += (mem.contentFormats ?? []).length;
  return total;
}

export async function learnFromConversation(
  messages: ChatMessage[]
): Promise<HenzyUserMemory> {
  const current = loadUserMemory();
  const validMsgs = messages.filter((m) => !m.isError && m.text.trim().length > 0);
  const now = Date.now();
  if (validMsgs.length < 2 || learningInFlight || now - lastLearnAt < 60_000) {
    return current;
  }

  learningInFlight = true;
  lastLearnAt = now;
  try {
    const res = await fetch("/api/gemini/learn-user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: validMsgs.slice(-12).map((m) => ({
          role: m.role,
          text: m.text,
        })),
        currentMemory: current,
      }),
    });

    if (!res.ok) return current;
    const parsed = (await res.json()) as Partial<HenzyUserMemory>;

    const merged: HenzyUserMemory = {
      preferredName:
        parsed.preferredName?.trim() || current.preferredName || undefined,
      tradingBackground:
        parsed.tradingBackground?.trim() || current.tradingBackground,
      communicationStyle:
        parsed.communicationStyle?.trim() || current.communicationStyle,
      likesAndPreferences: dedupeList([
        ...(parsed.likesAndPreferences ?? []),
        ...current.likesAndPreferences,
      ]),
      dislikesOrAvoid: dedupeList([
        ...(parsed.dislikesOrAvoid ?? []),
        ...current.dislikesOrAvoid,
      ]),
      memorableExperiences: dedupeList([
        ...(parsed.memorableExperiences ?? []),
        ...current.memorableExperiences,
      ]),
      favoriteAssets: dedupeList([
        ...(parsed.favoriteAssets ?? []),
        ...current.favoriteAssets,
      ]),
      contentAngles: dedupeList([
        ...(parsed.contentAngles ?? []),
        ...current.contentAngles,
      ]),
      contentFormats: dedupeList([
        ...(parsed.contentFormats ?? []),
        ...(current.contentFormats ?? []),
      ]),
      learnedFactsCount: 0,
      updatedAt: new Date().toISOString(),
    };
    merged.learnedFactsCount = countMemoryFacts(merged);

    saveUserMemory(merged);
    return merged;
  } catch {
    return current;
  } finally {
    learningInFlight = false;
  }
}

export function recordExplicitUserFact(
  category:
    | "preferred_name"
    | "trading_background"
    | "communication_style"
    | "like"
    | "dislike"
    | "experience"
    | "asset"
    | "content_angle"
    | "content_format",
  fact: string
): HenzyUserMemory {
  const current = loadUserMemory();
  const clean = fact.trim().slice(0, 240);
  if (!clean) return current;

  const updated: HenzyUserMemory = {
    ...current,
    likesAndPreferences: [...current.likesAndPreferences],
    dislikesOrAvoid: [...current.dislikesOrAvoid],
    memorableExperiences: [...current.memorableExperiences],
    favoriteAssets: [...current.favoriteAssets],
    contentAngles: [...current.contentAngles],
    contentFormats: [...(current.contentFormats ?? [])],
    updatedAt: new Date().toISOString(),
  };

  switch (category) {
    case "preferred_name":
      updated.preferredName = clean.slice(0, 60);
      break;
    case "trading_background":
      updated.tradingBackground = clean;
      break;
    case "communication_style":
      updated.communicationStyle = clean;
      break;
    case "like":
      updated.likesAndPreferences = dedupeList([
        clean,
        ...updated.likesAndPreferences,
      ]);
      break;
    case "dislike":
      updated.dislikesOrAvoid = dedupeList([clean, ...updated.dislikesOrAvoid]);
      break;
    case "experience":
      updated.memorableExperiences = dedupeList([
        clean,
        ...updated.memorableExperiences,
      ]);
      break;
    case "asset":
      updated.favoriteAssets = dedupeList([
        clean.toUpperCase(),
        ...updated.favoriteAssets,
      ]);
      break;
    case "content_angle":
      updated.contentAngles = dedupeList([clean, ...updated.contentAngles]);
      break;
    case "content_format":
      updated.contentFormats = dedupeList([
        clean,
        ...(updated.contentFormats ?? []),
      ]);
      break;
  }

  updated.learnedFactsCount = countMemoryFacts(updated);
  saveUserMemory(updated);
  return updated;
}
