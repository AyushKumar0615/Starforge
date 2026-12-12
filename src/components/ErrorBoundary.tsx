import { Component, type ErrorInfo, type ReactNode } from "react";

// M23: contains a crash in one part of the app (the 3D view, a simulation or analysis panel) so the rest of the
// app, and the unsaved layout, keep working. Before this, an exception in any panel or a WebGL failure blanked
// the whole page. "Try again" re-mounts the part; `resetKey` re-mounts it automatically when its input changes
// (for example after the layout is edited).
type Props = { label: string; children: ReactNode; resetKey?: unknown; hidden?: boolean; className?: string; onError?: (label: string, error: Error) => void };
type State = { error: Error | null; key: unknown };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { key: props.resetKey, error: null } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[HABITERRA] ${this.props.label} failed`, error, info.componentStack);
    this.props.onError?.(this.props.label, error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.hidden) return null; // a crashed panel on a hidden tab shows its message when its tab is opened
    return (
      <div className={`error-boundary warn-box${this.props.className ? ` ${this.props.className}` : ""}`} role="alert">
        <strong>{this.props.label} stopped working.</strong>
        <p>The rest of HABITERRA still works and your layout is unchanged. Saved layouts are not affected.</p>
        <p className="hint mono">{error.message.slice(0, 300) || error.name}</p>
        <button className="btn small" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}
