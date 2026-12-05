import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import ErrorPage from '../pages/ErrorPage';
import { crashReporting } from '../services/crashReporting';
import { logger } from '../utils/logger';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null
  };

  public static getDerivedStateFromError(error: Error): State {
    // Update state so the next render will show the fallback UI.
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error('Uncaught error:', error, errorInfo);
    // React swallows render-phase crashes after this point, so they never
    // reach the global handlers: forward them to the native crash reporter
    // (no-op on web) while the fallback UI is still rendering.
    crashReporting.logError(error, {
      kind: 'error-boundary',
      componentStack: errorInfo?.componentStack?.split('\n')[1]?.trim(),
    });
  }

  public render() {
    if (this.state.hasError) {
      return <ErrorPage error={this.state.error?.message} />;
    }

    return this.props.children;
  }
}
