import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { Notice, Tooltip } from '../ui';

interface Props {
  featureId: string;
  place: 'toolbar' | 'panel' | 'bottom bar';
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Keeps one failing feature component from taking the whole app down. The failure is logged and shown
 * where the component would be, so it is noticed in development and in tests.
 */
export class FeatureBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`Feature "${this.props.featureId}" failed in the ${this.props.place}:`, error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const message = `Feature "${this.props.featureId}" failed: ${error.message}`;
    if (this.props.place === 'toolbar') {
      return (
        <Tooltip content={message}>
          <span className="pv-feature-error" role="img" aria-label={message} tabIndex={0} data-feature-error={this.props.featureId}>
            <AlertCircle size={18} strokeWidth={1.75} aria-hidden="true" />
          </span>
        </Tooltip>
      );
    }
    return (
      <div className="pv-feature-error-block" data-feature-error={this.props.featureId}>
        <Notice kind="error" title={`The "${this.props.featureId}" feature failed`}>
          {error.message}
        </Notice>
      </div>
    );
  }
}
