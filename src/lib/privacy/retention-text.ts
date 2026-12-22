/** How a retention time is said to people. Null days: nobody has decided, and the page says so. */
export function keptFor(p: { days: number | null; enforcedBy: "job" | "code" | "record" }): string {
  if (p.days !== null) return p.days === 1 ? "1 day" : `${p.days} days`;
  return p.enforcedBy === "record" ? "As long as tax and business law asks for" : "While your account is open";
}
