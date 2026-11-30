// Small display helpers shared by the Ideas Hub components.
export const domainColor = (domain: string) => ({
  EdTech: "bg-primary/10 text-primary border-primary/20",
  HealthTech: "bg-success/10 text-success border-success/20",
  GreenTech: "bg-success/10 text-success border-success/20",
  FinTech: "bg-warning/10 text-warning border-warning/20",
  "Civic Tech": "bg-primary/10 text-primary border-primary/20",
  "Social Impact": "bg-clay/10 text-clay border-clay/20",
  PropTech: "bg-primary/10 text-primary border-primary/20",
  "AI/ML": "bg-primary/10 text-primary border-primary/20",
  "E-commerce": "bg-clay/10 text-clay border-clay/20",
} as Record<string, string>)[domain] || "bg-muted text-muted-foreground border-border";

export const initials = (name: string | null | undefined) => (name ? name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) : "U");

