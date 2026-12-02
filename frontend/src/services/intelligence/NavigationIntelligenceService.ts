import { sanitizeRouteScreen } from './piiSanitizer';

export type NavEmitFn = (event: {
  eventType: string;
  feature: string;
  durationMs?: number;
  success?: boolean;
  metadata?: Record<string, string | number | boolean | null>;
}) => void;

/**
 * NavigationIntelligenceService — tracks route transitions, dwell duration per screen,
 * entry points, completed/abandoned workflows, and repeated navigation attempts.
 */
class NavigationIntelligenceManager {
  private currentScreen: string | null = null;
  private screenEnteredAt: number = Date.now();
  private screenHistory: string[] = [];
  private activeWorkflows = new Map<string, number>();
  private emitFn: NavEmitFn | null = null;

  public bindEmitter(emit: NavEmitFn): void {
    this.emitFn = emit;
  }

  public onRouteChange(pathname: string, entryPoint = 'in_app'): void {
    const nextScreen = sanitizeRouteScreen(pathname);
    const now = Date.now();

    if (this.currentScreen && this.currentScreen === nextScreen) {
      // Repeated navigation attempt to same route within short window
      if (now - this.screenEnteredAt < 5000) {
        this.emitFn?.({
          eventType: 'repeated_navigation_attempt',
          feature: nextScreen,
          metadata: { entryPoint },
        });
      }
      return;
    }

    const previousScreen = this.currentScreen;
    if (previousScreen) {
      const durationMs = Math.max(0, now - this.screenEnteredAt);
      this.emitFn?.({
        eventType: 'screen_exit',
        feature: previousScreen,
        durationMs,
        metadata: { nextScreen },
      });
    }

    this.currentScreen = nextScreen;
    this.screenEnteredAt = now;
    this.screenHistory.push(nextScreen);
    if (this.screenHistory.length > 25) this.screenHistory.shift();

    this.emitFn?.({
      eventType: 'screen_enter',
      feature: nextScreen,
      metadata: {
        previousScreen: previousScreen || 'none',
        entryPoint,
      },
    });
  }

  public startWorkflow(workflowName: string): void {
    this.activeWorkflows.set(workflowName, Date.now());
    this.emitFn?.({
      eventType: 'workflow_started',
      feature: workflowName,
    });
  }

  public completeWorkflow(workflowName: string): void {
    const started = this.activeWorkflows.get(workflowName);
    this.activeWorkflows.delete(workflowName);
    this.emitFn?.({
      eventType: 'workflow_completed',
      feature: workflowName,
      durationMs: started ? Date.now() - started : undefined,
      success: true,
    });
  }

  public abandonWorkflow(workflowName: string): void {
    const started = this.activeWorkflows.get(workflowName);
    if (!started) return;
    this.activeWorkflows.delete(workflowName);
    this.emitFn?.({
      eventType: 'workflow_abandoned',
      feature: workflowName,
      durationMs: Date.now() - started,
      success: false,
    });
  }

  public getCurrentScreen(): string {
    return this.currentScreen || 'home';
  }
}

export const navigationIntelligenceService = new NavigationIntelligenceManager();
export default navigationIntelligenceService;
