/** The suggested next steps after a successful handoff into each phase. */
export const HANDOFF_NEXT_STEPS: Readonly<Record<string, string>> = {
  'phase-1': '1. evolith validate\n2. evolith agents install\n3. evolith sdlc handoff --from phase-1 --to phase-2',
  'phase-2': '1. evolith validate\n2. Review rulesets in rulesets/\n3. evolith sdlc handoff --from phase-2 --to phase-3',
  'phase-3': '1. Create ADRs for architectural decisions\n2. Map bounded contexts\n3. evolith sdlc handoff --from phase-3 --to phase-4',
  'phase-4': '1. Review CI/CD pipeline\n2. Configure observability\n3. evolith sdlc handoff --from phase-4 --to phase-5',
  'phase-5': '1. Monitor DORA metrics\n2. Set up alerting\n3. Project is production-ready',
};

/** The next steps for `phase`, or '' when it has none. */
export function handoffNextSteps(phase: string): string {
  return Object.prototype.hasOwnProperty.call(HANDOFF_NEXT_STEPS, phase) ? HANDOFF_NEXT_STEPS[phase] : '';
}
