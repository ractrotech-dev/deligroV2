"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { deleteFestival, saveFestival, stopFestival, type FestivalWrite } from "@/lib/festival/festival.server";
import { validateFestival } from "@/lib/festival/rules";

/** Developer → Festival themes. Developer only; each database function checks the role again. */

export type FestivalActionResult = { ok: true } | { ok: false; errors: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOO_MANY: FestivalActionResult = { ok: false, errors: ["Too many changes in a minute. Wait and try again."] };
const NO_ENTRY: FestivalActionResult = { ok: false, errors: ["That theme was not found. Refresh the page."] };

async function withinLimit(developerId: string): Promise<boolean> {
  return (await rateLimit(`dev-festival:${developerId}`, 20, 60_000)).ok;
}

function finish(result: FestivalWrite): FestivalActionResult {
  if (!result.ok) return { ok: false, errors: [result.error] };
  revalidatePath("/developer/festivals");
  return { ok: true };
}

/** `id` null adds an entry; otherwise it replaces that one. */
export async function saveFestivalAction(id: unknown, input: unknown): Promise<FestivalActionResult> {
  const developer = await requireRole("developer");
  if (!(await withinLimit(developer.id))) return TOO_MANY;
  if (id !== null && !(typeof id === "string" && UUID.test(id))) return NO_ENTRY;
  const checked = validateFestival(input, new Date());
  if (!checked.ok) return checked;
  return finish(await saveFestival(developer.id, id, checked.value));
}

export async function stopFestivalAction(id: unknown): Promise<FestivalActionResult> {
  const developer = await requireRole("developer");
  if (!(await withinLimit(developer.id))) return TOO_MANY;
  if (typeof id !== "string" || !UUID.test(id)) return NO_ENTRY;
  return finish(await stopFestival(developer.id, id));
}

export async function deleteFestivalAction(id: unknown): Promise<FestivalActionResult> {
  const developer = await requireRole("developer");
  if (!(await withinLimit(developer.id))) return TOO_MANY;
  if (typeof id !== "string" || !UUID.test(id)) return NO_ENTRY;
  return finish(await deleteFestival(developer.id, id));
}
