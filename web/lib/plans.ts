// What each plan allows. Billing will set users.plan; the limits stay here in code.
export interface PlanLimits {
  projects: number; // saved reports kept
}

const PLANS: Record<string, PlanLimits> = {
  free: { projects: 100 },
};

export function limitsFor(plan: string): PlanLimits {
  return PLANS[plan] ?? PLANS.free;
}
